import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    IStoredPlay, IStoredRoom, RoomError, advance, cancelByHost, guessWord, joinRoom, newRoom, nextDeadline, openRound,
    proposeWord, removePlayer, roundPoints, startRoom, summaryOf, viewFor
} from '../src/back/party/RoomEngine'
import { EApiError, EPartyMode, EPlayState, ERoomStatus, ERoundStatus } from '../src/common/WordmasterTypes'

/*
    F6: the room engine, pure (PRD §11, D19–D21, D26). Players: A (host, seat 1), B (seat 2), C (seat 3); the turn
    order is the seats' (the shuffle is the identity).
*/

const T0 = new Date('2030-05-01T10:00:00.000Z')
const after = (seconds: number): Date => new Date(T0.getTime() + seconds * 1000)
const same = <T>(items: T[]): T[] => [...items]
const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const C = '00000000-0000-4000-8000-00000000000c'

const room3 = (mode: EPartyMode, extra: { proposeSeconds?: number, playSeconds?: number, windowMinutes?: number } = {}): IStoredRoom => {
    const room = newRoom('11111111-1111-4111-8111-111111111111', 'ABCDEF', A, { name: 'Ana', mode, ...extra }, T0)
    joinRoom(room, B, 'Bea', 20, T0)
    joinRoom(room, C, 'Carlos', 20, T0)
    return room
}

const refusal = (run: () => unknown, error: EApiError, text: RegExp): void => {
    assert.throws(run, (err: unknown) => err instanceof RoomError && err.error === error && text.test(err.message))
}

const play = (seat: number, guesses: number, won: boolean, startSecond: number, endSecond: number): IStoredPlay => ({
    seat, guesses: new Array(guesses).fill('XXXXX'), won, over: true,
    startedAt: after(startSecond).toISOString(), finishedAt: after(endSecond).toISOString()
})

test('create: defaults per mode, and what is refused', () => {
    const live = newRoom('t', 'C', A, { name: '  Ana  ', mode: EPartyMode.TOGETHER }, T0)
    assert.equal(live.players[0].name, 'Ana')
    assert.equal(live.proposeSeconds, 60)
    assert.equal(live.playSeconds, 180)
    assert.equal(newRoom('t', 'C', A, { name: 'Ana', mode: EPartyMode.WINDOW }, T0).proposeSeconds, 900)
    assert.equal(newRoom('t', 'C', A, { name: 'Ana', mode: EPartyMode.WINDOW }, T0).windowMinutes, 240)
    refusal(() => newRoom('t', 'C', A, { name: 'Ana', mode: 'chess' as EPartyMode }, T0), EApiError.BAD_REQUEST, /mode/)
    refusal(() => newRoom('t', 'C', A, { name: '   ', mode: EPartyMode.TOGETHER }, T0), EApiError.BAD_REQUEST, /name/)
    refusal(() => newRoom('t', 'C', A, { name: 'x'.repeat(21), mode: EPartyMode.TOGETHER }, T0), EApiError.BAD_REQUEST, /name/)
    refusal(() => newRoom('t', 'C', A, { name: 'Ana', mode: EPartyMode.TOGETHER, proposeSeconds: 5 }, T0), EApiError.BAD_REQUEST, /propose/)
    refusal(() => newRoom('t', 'C', A, { name: 'Ana', mode: EPartyMode.WINDOW, windowMinutes: 1.5 }, T0), EApiError.BAD_REQUEST, /window/)
})

test('join: unique names, a full room, not once started', () => {
    const room = room3(EPartyMode.TOGETHER)
    assert.deepEqual(room.players.map(p => p.seat), [1, 2, 3])
    refusal(() => joinRoom(room, 'x', 'bea', 20, T0), EApiError.CONFLICT, /already in the room/)
    refusal(() => joinRoom(room, 'x', 'Dani', 3, T0), EApiError.LIMIT_REACHED, /full/)
    startRoom(room, A, T0, same)
    refusal(() => joinRoom(room, 'x', 'Dani', 20, T0), EApiError.CONFLICT, /already started/)
})

test('start: only the host, two players at least; the code goes, the first turn begins', () => {
    const lonely = newRoom('t', 'C', A, { name: 'Ana', mode: EPartyMode.TOGETHER }, T0)
    refusal(() => startRoom(lonely, A, T0, same), EApiError.CONFLICT, /two players/)
    const room = room3(EPartyMode.TOGETHER)
    refusal(() => startRoom(room, B, T0, same), EApiError.FORBIDDEN, /host/)
    refusal(() => startRoom(room, 'nobody', T0, same), EApiError.FORBIDDEN, /not in this room/)
    startRoom(room, A, T0, items => [...items].reverse())
    assert.equal(room.status, ERoomStatus.PLAYING)
    assert.equal(room.code, undefined)
    assert.deepEqual(room.rounds.map(r => r.proposerSeat), [3, 2, 1])
    assert.equal(room.rounds[0].status, ERoundStatus.PROPOSING)
    assert.equal(room.rounds[0].deadline, after(60).toISOString())
    assert.equal(nextDeadline(room), after(60).toISOString())
})

test('together: a live round, its points, and the word kept from who has not finished (D26)', () => {
    const room = room3(EPartyMode.TOGETHER)
    startRoom(room, A, T0, same)
    refusal(() => proposeWord(room, B, 'DUQUE', 'duque', after(5)), EApiError.CONFLICT, /not your turn/)
    proposeWord(room, A, 'DUQUE', 'duque', after(5))
    const round = room.rounds[0]
    assert.equal(round.status, ERoundStatus.PLAYING)
    assert.equal(round.deadline, after(185).toISOString())
    assert.deepEqual(round.sitOut, [1])
    refusal(() => guessWord(room, A, 1, 'DUQUE', after(6)), EApiError.CONFLICT, /sit out/)

    guessWord(room, B, 1, 'PERRO', after(10))
    // B is playing: nothing of the word in what B is sent; A proposed it, A knows it
    assert.ok(!JSON.stringify(viewFor(room, B, after(10))).includes('DUQUE'))
    assert.equal(viewFor(room, A, after(10)).rounds[0].word?.display, 'duque')
    assert.deepEqual(viewFor(room, C, after(10)).rounds[0].results.map(r => r.state), [EPlayState.SITTING_OUT, EPlayState.PLAYING, EPlayState.NOT_STARTED])

    const hints = guessWord(room, C, 1, 'DUQUE', after(20))       // 1 try, 15 s
    assert.ok(hints.every(h => h === 'correct'))
    assert.equal(viewFor(room, C, after(20)).rounds[0].word?.word, 'DUQUE')
    assert.ok(!JSON.stringify(viewFor(room, B, after(20))).includes('DUQUE'))
    guessWord(room, B, 1, 'DUQUE', after(30))                    // 2 tries
    // everybody finished: closed, points (N = 2), the next turn
    assert.equal(round.status, ERoundStatus.CLOSED)
    assert.deepEqual(round.points, [{ seat: 2, points: 1 }, { seat: 3, points: 2 }])
    assert.equal(room.rounds[1].status, ERoundStatus.PROPOSING)
    assert.equal(room.rounds[1].deadline, after(90).toISOString())
    const view = viewFor(room, B, after(30))
    assert.deepEqual(view.players.map(p => p.points), [0, 1, 2])
    assert.deepEqual(view.rounds[0].results.find(r => r.seat === 3), { seat: 3, state: EPlayState.WON, attempts: 1, ms: 15000, points: 2 })
    assert.ok(!JSON.stringify(view).includes(A) && !JSON.stringify(view).includes(C), 'no other player id in a view')
})

test('turns: a proposer out of time loses the turn and sits out the next round played (D19)', () => {
    const room = room3(EPartyMode.TOGETHER)
    startRoom(room, A, T0, same)
    proposeWord(room, A, 'DUQUE', 'duque', after(1))
    // the round closes at its deadline: who did not finish, lost
    guessWord(room, B, 1, 'PERRO', after(2))
    assert.equal(advance(room, after(181)), true)
    assert.equal(room.rounds[0].status, ERoundStatus.CLOSED)
    assert.deepEqual(room.rounds[0].points, [{ seat: 2, points: 0 }, { seat: 3, points: 0 }])
    assert.equal(viewFor(room, C, after(181)).rounds[0].results[2].state, EPlayState.LOST)
    assert.equal(viewFor(room, B, after(181)).rounds[0].word?.word, 'DUQUE', 'closed: everybody sees it')
    // B, at the turn, says nothing for 60 s
    assert.equal(advance(room, after(181 + 60)), true)
    assert.equal(room.rounds[1].status, ERoundStatus.SKIPPED)
    assert.equal(room.rounds[2].status, ERoundStatus.PROPOSING)
    proposeWord(room, C, 'GATOS', 'gatos', after(250))
    assert.deepEqual(room.rounds[2].sitOut, [3, 2])
    // only A plays; A fails six times: closed, and the room is over
    for (let i = 0; i < 6; i++) guessWord(room, A, 3, 'PERRO', after(251 + i))
    assert.equal(room.rounds[2].status, ERoundStatus.CLOSED)
    assert.deepEqual(room.rounds[2].points, [{ seat: 1, points: 0 }])
    assert.equal(room.status, ERoomStatus.FINISHED)
    assert.equal(nextDeadline(room), undefined)
    refusal(() => guessWord(room, A, 3, 'PERRO', after(300)), EApiError.CONFLICT, /over/)
})

test('fewest: by tries only, ties share the place', () => {
    const plays = [play(2, 3, true, 0, 90), play(3, 3, true, 0, 10), play(4, 5, true, 0, 5), play(5, 6, false, 0, 50)]
    assert.deepEqual(roundPoints(EPartyMode.FEWEST, [2, 3, 4, 5], plays), [
        { seat: 2, points: 4 }, { seat: 3, points: 4 }, { seat: 4, points: 2 }, { seat: 5, points: 0 }
    ])
    // together: time breaks the tie
    assert.deepEqual(roundPoints(EPartyMode.TOGETHER, [2, 3, 4, 5], plays), [
        { seat: 2, points: 3 }, { seat: 3, points: 4 }, { seat: 4, points: 2 }, { seat: 5, points: 0 }
    ])
    // a seat that sits out is not counted, even if it played
    assert.deepEqual(roundPoints(EPartyMode.TOGETHER, [3, 4], plays), [{ seat: 3, points: 2 }, { seat: 4, points: 1 }])
})

test('fastest: the first win closes the round and takes the only point', () => {
    const room = room3(EPartyMode.FASTEST)
    startRoom(room, A, T0, same)
    proposeWord(room, A, 'DUQUE', 'duque', after(1))
    guessWord(room, B, 1, 'PERRO', after(2))
    guessWord(room, C, 1, 'DUQUE', after(3))
    assert.equal(room.rounds[0].status, ERoundStatus.CLOSED)
    assert.deepEqual(room.rounds[0].points, [{ seat: 2, points: 0 }, { seat: 3, points: 1 }])
    refusal(() => guessWord(room, B, 1, 'DUQUE', after(4)), EApiError.CONFLICT, /not open/)
    assert.deepEqual(roundPoints(EPartyMode.FASTEST, [2, 3], []), [{ seat: 2, points: 0 }, { seat: 3, points: 0 }])
})

test('window: rounds open as they are proposed, each player\'s clock is their own, the window closes it all', () => {
    const room = room3(EPartyMode.WINDOW)
    startRoom(room, A, T0, same)
    assert.equal(room.windowEndsAt, after(240 * 60).toISOString())
    proposeWord(room, A, 'DUQUE', 'duque', after(60))
    // the next proposes at once, round 1 stays open until the window closes
    assert.equal(room.rounds[0].status, ERoundStatus.PLAYING)
    assert.equal(room.rounds[0].deadline, room.windowEndsAt)
    assert.equal(room.rounds[1].status, ERoundStatus.PROPOSING)
    assert.equal(room.rounds[1].deadline, after(60 + 900).toISOString())
    // B opens it an hour later: B's clock starts then
    openRound(room, B, 1, after(3600))
    assert.equal(viewFor(room, B, after(3600)).rounds[0].mine?.startedAt, after(3600).toISOString())
    guessWord(room, B, 1, 'DUQUE', after(3630))
    assert.equal(viewFor(room, B, after(3630)).rounds[0].results[1].ms, 30_000)
    // B does not propose in time: skipped; C proposes; then the window closes
    advance(room, after(60 + 900))
    assert.equal(room.rounds[1].status, ERoundStatus.SKIPPED)
    proposeWord(room, C, 'GATOS', 'gatos', after(2000))
    assert.equal(advance(room, after(240 * 60)), true)
    assert.equal(room.status, ERoomStatus.FINISHED)
    assert.deepEqual(room.rounds[0].points, [{ seat: 2, points: 2 }, { seat: 3, points: 0 }])
    // round 3: C proposed, B missed the turn before: only A, who never played it
    assert.deepEqual(room.rounds[2].points, [{ seat: 1, points: 0 }])
})

test('remove: out of the lobby altogether; out of the table once playing; a removed proposer loses the turn', () => {
    const lobby = room3(EPartyMode.TOGETHER)
    removePlayer(lobby, A, 2, T0)
    assert.deepEqual(lobby.players.map(p => p.name), ['Ana', 'Carlos'])
    refusal(() => removePlayer(lobby, C, 1, T0), EApiError.FORBIDDEN, /host/)
    refusal(() => removePlayer(lobby, A, 1, T0), EApiError.CONFLICT, /cannot be removed/)
    refusal(() => removePlayer(lobby, A, 9, T0), EApiError.NOT_FOUND, /seat 9/)

    const room = room3(EPartyMode.TOGETHER)
    startRoom(room, A, T0, same)
    proposeWord(room, A, 'DUQUE', 'duque', after(1))
    guessWord(room, C, 1, 'DUQUE', after(2))
    // B was the last one playing: removed, the round closes; B's turn is next, so it is lost too
    removePlayer(room, A, 2, after(3))
    assert.equal(room.rounds[0].status, ERoundStatus.CLOSED)
    assert.deepEqual(room.rounds[0].points, [{ seat: 3, points: 1 }])
    assert.equal(room.rounds[1].status, ERoundStatus.SKIPPED)
    assert.equal(room.rounds[2].status, ERoundStatus.PROPOSING)
    assert.equal(viewFor(room, B, after(3)).me.removed, true)
    assert.equal(summaryOf(room).players, 2)
})

test('cancel and the lobby that nobody starts', () => {
    const room = room3(EPartyMode.TOGETHER)
    refusal(() => cancelByHost(room, B, T0), EApiError.FORBIDDEN, /host/)
    cancelByHost(room, A, after(1))
    assert.equal(room.status, ERoomStatus.CANCELLED)
    assert.equal(room.endedAt, after(1).toISOString())
    refusal(() => cancelByHost(room, A, after(2)), EApiError.CONFLICT, /over/)

    const idle = room3(EPartyMode.TOGETHER)
    assert.equal(advance(idle, after(3600)), false)
    assert.equal(advance(idle, after(24 * 3600)), true)
    assert.equal(idle.status, ERoomStatus.CANCELLED)
    assert.equal(idle.code, undefined)
})
