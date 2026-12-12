import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { EInstanceMessageAction, EInstanceMessageFlow, EInstanceMessageType } from '@kwirthmagnify/kwirth-common'
import { setupPgTest } from './pg-setup'
import { ensureSchemaOnce } from '../src/back/db/Schema'
import { upsertWords } from '../src/back/db/WordRepository'
import { getSettings, saveSettings } from '../src/back/db/SettingsRepository'
import { readRoom, withRoom } from '../src/back/db/RoomRepository'
import { forgetSettings } from '../src/back/api/Answers'
import { runCommand } from '../src/back/Console'
import {
    answerCancel, answerCreate, answerJoin, answerOpen, answerPartyGuess, answerPropose, answerRemove, answerRoom,
    answerStart, forgetCreations, publish, streamStart, subscribe, sweepRooms, tickRooms
} from '../src/back/party/Rooms'
import {
    EApiError, EGuessRejection, EPartyMode, ERoomStatus, ERoundStatus, EWordmasterCommand, IApiErrorBody,
    IPartyGuessReply, IRoomEntry, IRoomView, IWordmasterRequest, WORDMASTER_REQUEST
} from '../src/common/WordmasterTypes'

/*
    F6: the party API's answers against a throwaway Postgres (PRD §11). On Linux: KWIRTH_SQL_PORT=5433 npm test.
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

before(async () => {
    await ensureSchemaOnce()
    await upsertWords(['duque', 'perro', 'gatos', 'árbol'].map(d => ({ word: d.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase(), display: d, isSolution: false })))
})
after(async () => { await pg.cleanup() })

test('a room by its token and by its short code; the host starts it; the code goes', async () => {
    forgetCreations()
    const host = entry(await answerCreate(log, { name: 'Ana', mode: EPartyMode.TOGETHER }, 'ip-1', T0))
    assert.match(host.room.token, /^[0-9a-f-]{36}$/)
    assert.match(host.room.code ?? '', /^[A-HJ-NP-Z]{6}$/)
    const bea = entry(await answerJoin(log, { room: host.room.token, name: 'Bea' }, T0))
    const carlos = entry(await answerJoin(log, { room: (host.room.code ?? '').toLowerCase(), name: 'Carlos' }, T0))
    assert.deepEqual(carlos.room.players.map(p => p.name), ['Ana', 'Bea', 'Carlos'])
    assert.notEqual(bea.playerId, carlos.playerId)
    error(await answerJoin(log, { room: 'ZZZZZZ', name: 'Dani' }, T0), 404, EApiError.NOT_FOUND)
    error(await answerJoin(log, { room: host.room.token, name: 'BEA' }, T0), 409, EApiError.CONFLICT)

    // what each sees is theirs; somebody else's id is nobody
    assert.equal(view(await answerRoom(log, host.room.token, bea.playerId, T0)).me.name, 'Bea')
    error(await answerRoom(log, host.room.token, '00000000-0000-4000-8000-000000000000', T0), 403, EApiError.FORBIDDEN)
    error(await answerStart(log, host.room.token, bea.playerId, T0), 403, EApiError.FORBIDDEN)

    const started = view(await answerStart(log, host.room.token, host.playerId, T0))
    assert.equal(started.status, ERoomStatus.PLAYING)
    assert.equal(started.code, undefined)
    assert.equal(started.rounds.length, 3)
    error(await answerJoin(log, { room: host.room.code, name: 'Dani' }, T0), 404, EApiError.NOT_FOUND)
    error(await answerJoin(log, { room: host.room.token, name: 'Dani' }, T0), 409, EApiError.CONFLICT)

    // the turn: a word of the list, kept as the list writes it
    const proposer = [host, bea, carlos].find(p => p.room.me.seat === started.rounds[0].proposerSeat) as IRoomEntry
    const players = [host, bea, carlos].filter(p => p !== proposer)
    error(await answerPropose(log, host.room.token, players[0].playerId, { word: 'duque' }, T0), 409, EApiError.CONFLICT)
    error(await answerPropose(log, host.room.token, proposer.playerId, { word: 'zzzzz' }, T0), 400, EApiError.BAD_REQUEST)
    error(await answerPropose(log, host.room.token, proposer.playerId, { word: 'casa' }, T0), 400, EApiError.BAD_REQUEST)
    const proposed = view(await answerPropose(log, host.room.token, proposer.playerId, { word: 'ARBOL' }, later(1)))
    assert.equal(proposed.rounds[0].word?.display, 'árbol')

    // a guess that is not a word uses no try, and is answered with the room as it was
    const rejected = await answerPartyGuess(log, host.room.token, players[0].playerId, 1, { guess: 'qxzwj' }, later(2))
    assert.equal((rejected.body as IPartyGuessReply).accepted, false)
    assert.equal((rejected.body as IPartyGuessReply).rejection, EGuessRejection.NOT_A_WORD)
    assert.equal((rejected.body as IPartyGuessReply).room.rounds[0].mine, undefined)
    const wrong = (await answerPartyGuess(log, host.room.token, players[0].playerId, 1, { guess: 'perro' }, later(3))).body as IPartyGuessReply
    assert.equal(wrong.accepted, true)
    assert.equal(wrong.room.rounds[0].mine?.guesses.length, 1)
    assert.ok(!JSON.stringify(wrong).includes('ARBOL'), 'D26: not before they finish')
    const right = (await answerPartyGuess(log, host.room.token, players[0].playerId, 1, { guess: 'Árbol' }, later(4))).body as IPartyGuessReply
    assert.equal(right.room.rounds[0].mine?.won, true)
    assert.equal(right.room.rounds[0].word?.word, 'ARBOL')
    error(await answerOpen(log, host.room.token, proposer.playerId, 1, later(5)), 409, EApiError.CONFLICT)

    // the clock: the other one never plays; the ticker closes the round at its deadline and opens the next turn
    assert.equal(await tickRooms(later(100)), 0)
    assert.equal(await tickRooms(later(182)), 1)
    const ticked = await readRoom(host.room.token)
    assert.equal(ticked?.rounds[0].status, ERoundStatus.CLOSED)
    assert.equal(ticked?.rounds[1].status, ERoundStatus.PROPOSING)
})

test('live streams: each subscriber gets the room as they see it, on every change', async () => {
    forgetCreations()
    const host = entry(await answerCreate(log, { name: 'Ana', mode: EPartyMode.FASTEST }, 'ip-2', T0))
    assert.equal(await streamStart(host.room.token, 'not-an-id', T0), undefined)
    assert.equal((await streamStart(host.room.token, host.playerId, T0))?.me.name, 'Ana')
    const seen: IRoomView[] = []
    const unsubscribe = subscribe(host.room.token, { playerId: host.playerId, send: v => seen.push(v) })
    entry(await answerJoin(log, { room: host.room.token, name: 'Bea' }, T0))
    assert.deepEqual(seen.at(-1)?.players.map(p => p.name), ['Ana', 'Bea'])
    const bea = (seen.at(-1)?.players[1].seat) as number
    view(await answerRemove(log, host.room.token, host.playerId, { seat: bea }, T0))
    assert.deepEqual(seen.at(-1)?.players.map(p => p.name), ['Ana'])
    unsubscribe()
    view(await answerCancel(log, host.room.token, host.playerId, T0))
    assert.equal(seen.length, 2, 'nothing after unsubscribing')
    // a stream of somebody no longer in the room says nothing, and does not break the others
    const room = await readRoom(host.room.token)
    assert.ok(room)
    publish(room, T0)
})

test('limits (D22): rooms per client and day, active rooms, players per room; the switches', async () => {
    forgetCreations()
    const settings = await getSettings()
    try {
        await saveSettings({ ...settings, partyRoomsPerClientPerDay: 2, partyMaxPlayers: 2 }, 'test')
        forgetSettings()
        const first = entry(await answerCreate(log, { name: 'Ana', mode: EPartyMode.FEWEST }, 'ip-3', T0))
        entry(await answerCreate(log, { name: 'Ana', mode: EPartyMode.FEWEST }, 'ip-3', T0))
        error(await answerCreate(log, { name: 'Ana', mode: EPartyMode.FEWEST }, 'ip-3', T0), 429, EApiError.LIMIT_REACHED)
        // a request that is refused for itself does not count
        forgetCreations()
        error(await answerCreate(log, { name: '', mode: EPartyMode.FEWEST }, 'ip-4', T0), 400, EApiError.BAD_REQUEST)
        error(await answerCreate(log, { name: 'Ana', mode: 'chess' }, 'ip-4', T0), 400, EApiError.BAD_REQUEST)
        entry(await answerCreate(log, { name: 'Ana', mode: EPartyMode.FEWEST }, 'ip-4', T0))
        entry(await answerJoin(log, { room: first.room.token, name: 'Bea' }, T0))
        error(await answerJoin(log, { room: first.room.token, name: 'Carlos' }, T0), 429, EApiError.LIMIT_REACHED)

        const active = Number((await runCommand(consoleReq(EWordmasterCommand.LIST_ROOMS), false, 'v')).rooms?.filter(r => r.status === ERoomStatus.LOBBY || r.status === ERoomStatus.PLAYING).length)
        await saveSettings({ ...settings, partyMaxActiveRooms: active }, 'test')
        forgetSettings()
        error(await answerCreate(log, { name: 'Ana', mode: EPartyMode.FEWEST }, 'ip-5', T0), 429, EApiError.LIMIT_REACHED)

        await saveSettings({ ...settings, partyEnabled: false }, 'test')
        forgetSettings()
        error(await answerCreate(log, { name: 'Ana', mode: EPartyMode.FEWEST }, 'ip-6', T0), 503, EApiError.DISABLED)
        await saveSettings({ ...settings, publicEnabled: false }, 'test')
        forgetSettings()
        error(await answerRoom(log, first.room.token, first.playerId, T0), 503, EApiError.DISABLED)
    }
    finally {
        await saveSettings(settings, 'test')
        forgetSettings()
    }
})

test('console (RF27): the list, active first; an admin cancels; the room ends for its players', async () => {
    forgetCreations()
    const host = entry(await answerCreate(log, { name: 'Zoe', mode: EPartyMode.WINDOW }, 'ip-7', T0))
    const listed = await runCommand(consoleReq(EWordmasterCommand.LIST_ROOMS), false, 'viewer')
    const mine = listed.rooms?.find(r => r.token === host.room.token)
    assert.deepEqual({ ...mine, createdAt: undefined }, { token: host.room.token, code: host.room.code, mode: EPartyMode.WINDOW, status: ERoomStatus.LOBBY, hostName: 'Zoe', players: 1, rounds: 0, createdAt: undefined })
    const statuses = (listed.rooms ?? []).map(r => r.status === ERoomStatus.LOBBY || r.status === ERoomStatus.PLAYING)
    assert.deepEqual(statuses, [...statuses].sort((a, b) => Number(b) - Number(a)), 'the active ones first')

    await assert.rejects(runCommand(consoleReq(EWordmasterCommand.CANCEL_ROOM, { token: host.room.token }), false, 'viewer'), /not allowed/)
    await assert.rejects(runCommand(consoleReq(EWordmasterCommand.CANCEL_ROOM, { token: '00000000-0000-4000-8000-000000000000' }), true, 'admin'), /no such room/)
    const cancelled = await runCommand(consoleReq(EWordmasterCommand.CANCEL_ROOM, { token: host.room.token }), true, 'admin')
    assert.equal(cancelled.rooms?.find(r => r.token === host.room.token)?.status, ERoomStatus.CANCELLED)
    assert.equal(view(await answerRoom(log, host.room.token, host.playerId, T0)).status, ERoomStatus.CANCELLED)
    await assert.rejects(runCommand(consoleReq(EWordmasterCommand.CANCEL_ROOM, { token: host.room.token }), true, 'admin'), /over/)
})

test('retention (D24): what ended before the cutoff is deleted, nothing active', async () => {
    forgetCreations()
    const old = entry(await answerCreate(log, { name: 'Old', mode: EPartyMode.TOGETHER }, 'ip-8', T0))
    const live = entry(await answerCreate(log, { name: 'Live', mode: EPartyMode.TOGETHER }, 'ip-8', T0))
    await withRoom(old.room.token, room => {
        room.status = ERoomStatus.FINISHED
        room.endedAt = new Date(T0.getTime() - 31 * 86400_000).toISOString()
        return [true, undefined]
    })
    const settings = await getSettings()
    assert.equal(settings.partyRetentionDays, 30)
    assert.ok(await sweepRooms(T0) >= 1)
    assert.equal(await readRoom(old.room.token), undefined)
    assert.ok(await readRoom(live.room.token))
    assert.deepEqual(logs, [], 'nothing went wrong on the way')
})
