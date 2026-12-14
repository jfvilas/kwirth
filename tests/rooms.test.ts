import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { EInstanceMessageAction, EInstanceMessageFlow, EInstanceMessageType } from '@kwirthmagnify/kwirth-common'
import { setupPgTest } from './pg-setup'
import { ensureSchemaOnce } from '../src/back/db/Schema'
import { drawPartyWords, upsertWords } from '../src/back/db/WordRepository'
import { getSettings, saveSettings } from '../src/back/db/SettingsRepository'
import { readRoom, withRoom } from '../src/back/db/RoomRepository'
import { forgetSettings } from '../src/back/api/Answers'
import { runCommand } from '../src/back/Console'
import {
    answerCancelMatch, answerClose, answerCreate, answerJoin, answerLaunch, answerPartyGuess, answerPropose, answerRemove,
    answerRoom, forgetCreations, publish, streamStart, subscribe, sweepRooms, tickRooms
} from '../src/back/party/Rooms'
import {
    EApiError, EGuessRejection, EMatchStatus, EPartyMode, ERoomStatus, ERoundStatus, EWordmasterCommand, IApiErrorBody,
    IPartyGuessReply, IRoomEntry, IRoomView, IWordmasterRequest, WORDMASTER_REQUEST
} from '../src/common/WordmasterTypes'

/*
    F6 (F6b): the party API's answers against a throwaway Postgres (PRD §11). On Linux: KWIRTH_SQL_PORT=5433 npm test.
    The dictionary: two solutions (DUQUE, GATOS) for the platform's rounds, and valid guesses.
*/

const pg = setupPgTest('rooms')
const logs: string[] = []
const log = (text: string): void => { logs.push(text) }
const T0 = new Date()
const later = (seconds: number): Date => new Date(T0.getTime() + seconds * 1000)

const entry = (reply: { status: number, body: IRoomEntry | IApiErrorBody }): IRoomEntry => {
    assert.equal(reply.status, 201, JSON.stringify(reply.body))
    return reply.body as IRoomEntry
}
const view = (reply: { status: number, body: IRoomView | IApiErrorBody }): IRoomView => {
    assert.equal(reply.status, 200, JSON.stringify(reply.body))
    return reply.body as IRoomView
}
const error = (reply: { status: number, body: unknown }, status: number, code: EApiError): void => {
    assert.equal(reply.status, status, JSON.stringify(reply.body))
    assert.equal((reply.body as IApiErrorBody).error, code)
}

const consoleReq = (command: EWordmasterCommand, extra: Partial<IWordmasterRequest> = {}): IWordmasterRequest => ({
    msgtype: WORDMASTER_REQUEST, channel: 'wordmaster', action: EInstanceMessageAction.COMMAND, flow: EInstanceMessageFlow.REQUEST,
    type: EInstanceMessageType.DATA, instance: 'i1', accessKey: 'k', command, ...extra
})

const plain = (display: string): string => display.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase()

before(async () => {
    await ensureSchemaOnce()
    await upsertWords(['duque', 'gatos'].map(d => ({ word: plain(d), display: d, isSolution: true })))
    await upsertWords(['perro', 'árbol'].map(d => ({ word: plain(d), display: d, isSolution: false })))
})
after(async () => { await pg.cleanup() })

test('the draw for a match: solutions only, none excluded, all different', async () => {
    const words = await drawPartyWords(5, [])
    assert.deepEqual(words.map(w => w.word).sort(), ['DUQUE', 'GATOS'])
    assert.deepEqual((await drawPartyWords(5, ['DUQUE'])).map(w => w.word), ['GATOS'])
    assert.deepEqual(await drawPartyWords(0, []), [])
})

test('a room by its token and its short code; the host launches a match; it is played and scored', async () => {
    forgetCreations()
    const host = entry(await answerCreate(log, { name: 'Ana' }, 'ip-1', T0))
    assert.match(host.room.token, /^[0-9a-f-]{36}$/)
    assert.match(host.room.code ?? '', /^[A-HJ-NP-Z]{6}$/)
    assert.equal(host.room.status, ERoomStatus.OPEN)
    const bea = entry(await answerJoin(log, { room: host.room.token, name: 'Bea' }, T0))
    const carlos = entry(await answerJoin(log, { room: (host.room.code ?? '').toLowerCase(), name: 'Carlos' }, T0))
    assert.deepEqual(carlos.room.players.map(p => p.name), ['Ana', 'Bea', 'Carlos'])
    error(await answerJoin(log, { room: 'ZZZZZZ', name: 'Dani' }, T0), 404, EApiError.NOT_FOUND)
    error(await answerJoin(log, { room: host.room.token, name: 'BEA' }, T0), 409, EApiError.CONFLICT)
    assert.equal(view(await answerRoom(log, host.room.token, bea.playerId, T0)).me.name, 'Bea')
    error(await answerRoom(log, host.room.token, '00000000-0000-4000-8000-000000000000', T0), 403, EApiError.FORBIDDEN)

    // the set-up: only the host; checked; more platform rounds than solutions is refused
    const token = host.room.token
    error(await answerLaunch(log, token, bea.playerId, { rounds: { [EPartyMode.BASE]: 1 } }, T0), 403, EApiError.FORBIDDEN)
    error(await answerLaunch(log, token, host.playerId, { rounds: {} }, T0), 400, EApiError.BAD_REQUEST)
    error(await answerLaunch(log, token, host.playerId, { rounds: { [EPartyMode.BASE]: 3 } }, T0), 409, EApiError.CONFLICT)
    const launched = view(await answerLaunch(log, token, host.playerId, { rounds: { [EPartyMode.PROPOSED]: 1, [EPartyMode.BASE]: 1 } }, T0))
    assert.equal(launched.match?.status, EMatchStatus.PLAYING)
    assert.deepEqual(launched.match?.rounds.map(r => r.mode), [EPartyMode.BASE, EPartyMode.PROPOSED])
    assert.equal(launched.match?.rounds[0].status, ERoundStatus.PLAYING)
    assert.equal(launched.code, host.room.code, 'the room stays open: its code too')
    error(await answerLaunch(log, token, host.playerId, { rounds: { [EPartyMode.BASE]: 1 } }, T0), 409, EApiError.CONFLICT)

    // round 1 (BASE): a guess that is not a word uses no try; the word only once finished (D26)
    const rejected = (await answerPartyGuess(log, token, bea.playerId, 1, { guess: 'qxzwj' }, later(1))).body as IPartyGuessReply
    assert.equal(rejected.accepted, false)
    assert.equal(rejected.rejection, EGuessRejection.NOT_A_WORD)
    assert.equal(rejected.room.match?.rounds[0].mine, undefined)
    const wrong = (await answerPartyGuess(log, token, bea.playerId, 1, { guess: 'perro' }, later(2))).body as IPartyGuessReply
    assert.equal(wrong.room.match?.rounds[0].mine?.guesses.length, 1)
    assert.equal(wrong.room.match?.rounds[0].word, undefined)
    // the word of the round, as the back holds it: the tests may look, the players may not
    const secret = (await readRoom(token))?.matches[0].rounds[0].word as string
    for (const p of [host, bea, carlos]) assert.equal(((await answerPartyGuess(log, token, p.playerId, 1, { guess: secret }, later(3))).body as IPartyGuessReply).accepted, true)
    // all won: BASE gives N = 3 each; the pause, then the PROPOSED round by the ticker
    const paused = view(await answerRoom(log, token, carlos.playerId, later(3)))
    assert.deepEqual(paused.match?.rounds[0].results.map(r => r.points), [3, 3, 3])
    assert.ok(paused.match?.nextRoundAt)
    assert.equal(await tickRooms(later(5)), 0)
    assert.equal(await tickRooms(later(14)), 1)
    const turn = view(await answerRoom(log, token, host.playerId, later(14))).match?.rounds[1]
    assert.equal(turn?.status, ERoundStatus.PROPOSING)
    const proposer = [host, bea, carlos].find(p => p.room.me.seat === turn?.proposerSeat) as IRoomEntry
    const players = [host, bea, carlos].filter(p => p !== proposer)
    error(await answerPropose(log, token, players[0].playerId, { word: 'duque' }, later(15)), 409, EApiError.CONFLICT)
    error(await answerPropose(log, token, proposer.playerId, { word: 'zzzzz' }, later(15)), 400, EApiError.BAD_REQUEST)
    error(await answerPropose(log, token, proposer.playerId, { word: 'casa' }, later(15)), 400, EApiError.BAD_REQUEST)
    assert.equal(view(await answerPropose(log, token, proposer.playerId, { word: 'ARBOL' }, later(16))).match?.rounds[1].word?.display, 'árbol')
    assert.equal(((await answerPartyGuess(log, token, players[0].playerId, 2, { guess: 'Árbol' }, later(17))).body as IPartyGuessReply).room.match?.rounds[1].word?.word, 'ARBOL')
    // the other one never plays: the ticker closes the round at its deadline; the match is over, the room open
    assert.equal(await tickRooms(later(16 + 181)), 1)
    const done = view(await answerRoom(log, token, host.playerId, later(200)))
    assert.equal(done.match?.status, EMatchStatus.FINISHED)
    assert.equal(done.status, ERoomStatus.OPEN)
    assert.equal(done.history.length, 1)
    assert.deepEqual(done.lastConfig?.rounds, { [EPartyMode.BASE]: 1, [EPartyMode.FEWEST]: 0, [EPartyMode.FASTEST]: 0, [EPartyMode.SHRINKING]: 0, [EPartyMode.PROPOSED]: 1 })
    // a new player comes in between matches
    entry(await answerJoin(log, { room: host.room.code, name: 'Dani' }, later(201)))
})

test('stop a match and close the room, by the host', async () => {
    forgetCreations()
    const host = entry(await answerCreate(log, { name: 'Ana' }, 'ip-9', T0))
    const bea = entry(await answerJoin(log, { room: host.room.token, name: 'Bea' }, T0))
    view(await answerLaunch(log, host.room.token, host.playerId, { rounds: { [EPartyMode.PROPOSED]: 2 } }, T0))
    error(await answerCancelMatch(log, host.room.token, bea.playerId, T0), 403, EApiError.FORBIDDEN)
    const stopped = view(await answerCancelMatch(log, host.room.token, host.playerId, later(1)))
    assert.equal(stopped.match?.status, EMatchStatus.CANCELLED)
    error(await answerCancelMatch(log, host.room.token, host.playerId, later(2)), 409, EApiError.CONFLICT)
    error(await answerClose(log, host.room.token, bea.playerId, later(2)), 403, EApiError.FORBIDDEN)
    const closed = view(await answerClose(log, host.room.token, host.playerId, later(3)))
    assert.equal(closed.status, ERoomStatus.CLOSED)
    assert.equal(closed.code, undefined)
    error(await answerJoin(log, { room: host.room.token, name: 'Carlos' }, later(4)), 409, EApiError.CONFLICT)
})

test('live streams: each subscriber gets the room as they see it, on every change', async () => {
    forgetCreations()
    const host = entry(await answerCreate(log, { name: 'Ana' }, 'ip-2', T0))
    assert.equal(await streamStart(host.room.token, 'not-an-id', T0), undefined)
    assert.equal((await streamStart(host.room.token, host.playerId, T0))?.me.name, 'Ana')
    const seen: IRoomView[] = []
    const unsubscribe = subscribe(host.room.token, { playerId: host.playerId, send: v => seen.push(v) })
    entry(await answerJoin(log, { room: host.room.token, name: 'Bea' }, T0))
    assert.deepEqual(seen.at(-1)?.players.map(p => p.name), ['Ana', 'Bea'])
    const bea = (seen.at(-1)?.players[1].seat) as number
    view(await answerRemove(log, host.room.token, host.playerId, { seat: bea }, T0))
    assert.deepEqual(seen.at(-1)?.players.filter(p => !p.removed).map(p => p.name), ['Ana'])
    unsubscribe()
    view(await answerClose(log, host.room.token, host.playerId, T0))
    assert.equal(seen.length, 2, 'nothing after unsubscribing')
    const room = await readRoom(host.room.token)
    assert.ok(room)
    publish(room, T0)
})

test('limits (D22): rooms per client and day, open rooms, players per room; the switches', async () => {
    forgetCreations()
    const settings = await getSettings()
    try {
        await saveSettings({ ...settings, partyRoomsPerClientPerDay: 2, partyMaxPlayers: 2 }, 'test')
        forgetSettings()
        const first = entry(await answerCreate(log, { name: 'Ana' }, 'ip-3', T0))
        entry(await answerCreate(log, { name: 'Ana' }, 'ip-3', T0))
        error(await answerCreate(log, { name: 'Ana' }, 'ip-3', T0), 429, EApiError.LIMIT_REACHED)
        // a request that is refused for itself does not count
        forgetCreations()
        error(await answerCreate(log, { name: '' }, 'ip-4', T0), 400, EApiError.BAD_REQUEST)
        entry(await answerCreate(log, { name: 'Ana' }, 'ip-4', T0))
        entry(await answerJoin(log, { room: first.room.token, name: 'Bea' }, T0))
        error(await answerJoin(log, { room: first.room.token, name: 'Carlos' }, T0), 429, EApiError.LIMIT_REACHED)

        const open = Number((await runCommand(consoleReq(EWordmasterCommand.LIST_ROOMS), false, 'v')).rooms?.filter(r => r.status === ERoomStatus.OPEN).length)
        await saveSettings({ ...settings, partyMaxActiveRooms: open }, 'test')
        forgetSettings()
        error(await answerCreate(log, { name: 'Ana' }, 'ip-5', T0), 429, EApiError.LIMIT_REACHED)

        await saveSettings({ ...settings, partyEnabled: false }, 'test')
        forgetSettings()
        error(await answerCreate(log, { name: 'Ana' }, 'ip-6', T0), 503, EApiError.DISABLED)
        await saveSettings({ ...settings, publicEnabled: false }, 'test')
        forgetSettings()
        error(await answerRoom(log, first.room.token, first.playerId, T0), 503, EApiError.DISABLED)
    }
    finally {
        await saveSettings(settings, 'test')
        forgetSettings()
    }
})

test('console (RF27): the list, open first; an admin closes a room and its match stops for its players', async () => {
    forgetCreations()
    const host = entry(await answerCreate(log, { name: 'Zoe' }, 'ip-7', T0))
    entry(await answerJoin(log, { room: host.room.token, name: 'Yago' }, T0))
    view(await answerLaunch(log, host.room.token, host.playerId, { rounds: { [EPartyMode.PROPOSED]: 1 } }, T0))
    const listed = await runCommand(consoleReq(EWordmasterCommand.LIST_ROOMS), false, 'viewer')
    const mine = listed.rooms?.find(r => r.token === host.room.token)
    assert.deepEqual({ ...mine, createdAt: undefined, lastActivityAt: undefined }, {
        token: host.room.token, code: host.room.code, status: ERoomStatus.OPEN, hostName: 'Zoe', players: 2, matches: 1, playing: true,
        createdAt: undefined, lastActivityAt: undefined
    })
    const open = (listed.rooms ?? []).map(r => r.status === ERoomStatus.OPEN)
    assert.deepEqual(open, [...open].sort((a, b) => Number(b) - Number(a)), 'the open ones first')

    await assert.rejects(runCommand(consoleReq(EWordmasterCommand.CLOSE_ROOM, { token: host.room.token }), false, 'viewer'), /not allowed/)
    await assert.rejects(runCommand(consoleReq(EWordmasterCommand.CLOSE_ROOM, { token: '00000000-0000-4000-8000-000000000000' }), true, 'admin'), /no such room/)
    const closed = await runCommand(consoleReq(EWordmasterCommand.CLOSE_ROOM, { token: host.room.token }), true, 'admin')
    assert.equal(closed.rooms?.find(r => r.token === host.room.token)?.status, ERoomStatus.CLOSED)
    const seen = view(await answerRoom(log, host.room.token, host.playerId, T0))
    assert.equal(seen.status, ERoomStatus.CLOSED)
    assert.equal(seen.match?.status, EMatchStatus.CANCELLED)
    await assert.rejects(runCommand(consoleReq(EWordmasterCommand.CLOSE_ROOM, { token: host.room.token }), true, 'admin'), /closed/)
})

test('retention (D24): what closed before the cutoff is deleted, nothing open', async () => {
    forgetCreations()
    const old = entry(await answerCreate(log, { name: 'Old' }, 'ip-8', T0))
    const live = entry(await answerCreate(log, { name: 'Live' }, 'ip-8', T0))
    await withRoom(old.room.token, room => {
        room.status = ERoomStatus.CLOSED
        room.closedAt = new Date(T0.getTime() - 31 * 86400_000).toISOString()
        return [true, undefined]
    })
    const settings = await getSettings()
    assert.equal(settings.partyRetentionDays, 30)
    assert.ok(await sweepRooms(T0) >= 1)
    assert.equal(await readRoom(old.room.token), undefined)
    assert.ok(await readRoom(live.room.token))
    assert.deepEqual(logs, [], 'nothing went wrong on the way')
})
