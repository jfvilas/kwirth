import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    IDrawnWord, IStoredRoom, IStoredRound, RoomError, advance, cancelMatch, closeByHost, drawnRounds, guessWord, joinRoom, leaveRoom,
    launchMatch, matchConfig, newRoom, nextDeadline, proposeWord, removePlayer, roundPoints, standingsOf, summaryOf,
    viewFor, wordsPlayed
} from '../src/back/party/RoomEngine'
import { EApiError, EMatchStatus, EPartyMode, EPlayState, ERoomStatus, ERoundStatus } from '../src/common/WordmasterTypes'

/*
    F6 (F6b): the room engine, pure (PRD §11, D19, D21, D26). Players: A (host, seat 1), B (seat 2), C (seat 3); the
    order in which they propose is the seats' (the shuffle is the identity). The platform's words: W1, W2…
*/

const T0 = new Date('2030-05-01T10:00:00.000Z')
const after = (seconds: number): Date => new Date(T0.getTime() + seconds * 1000)
const same = <T>(items: T[]): T[] => [...items]
const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const C = '00000000-0000-4000-8000-00000000000c'
const WORDS: IDrawnWord[] = ['DUQUE', 'GATOS', 'PERRO', 'ARBOL', 'LIMON', 'MANGO', 'NUBES'].map(w => ({ word: w, display: w.toLowerCase() }))

const room3 = (): IStoredRoom => {
    const room = newRoom('11111111-1111-4111-8111-111111111111', 'ABCDEF', A, { name: 'Ana' }, T0)
    joinRoom(room, B, 'Bea', 20, T0)
    joinRoom(room, C, 'Carlos', 20, T0)
    return room
}

// A match with 'rounds' rounds of each of 'modes' (none SHRINKING: see its own test).
const launch = (room: IStoredRoom, modes: EPartyMode[], rounds: number, at = T0): void => {
    launchMatch(room, A, matchConfig({ rounds: Object.fromEntries(modes.map(m => [m, rounds])) }), WORDS, at, same)
}

const refusal = (run: () => unknown, error: EApiError, text: RegExp): void => {
    assert.throws(run, (err: unknown) => err instanceof RoomError && err.error === error && text.test(err.message))
}

const roundsOf = (room: IStoredRoom): IStoredRound[] => room.matches[room.matches.length - 1].rounds

// A round played: who won in how many tries, at which second from its opening.
const played = (mode: EPartyMode, plays: [number, number, boolean, number][]): IStoredRound => ({
    number: 1, mode, maxAttempts: 6, status: ERoundStatus.CLOSED, openedAt: T0.toISOString(), sitOut: [], points: [],
    plays: plays.map(([seat, tries, won, second]) => ({ seat, guesses: new Array(tries).fill('XXXXX'), won, over: true, finishedAt: after(second).toISOString() }))
})

test('create and join: only a name; whenever the room is open; unique names; a full room', () => {
    const room = newRoom('t', 'C', A, { name: '  Ana  ' }, T0)
    assert.equal(room.players[0].name, 'Ana')
    assert.equal(room.status, ERoomStatus.OPEN)
    refusal(() => newRoom('t', 'C', A, { name: '   ' }, T0), EApiError.BAD_REQUEST, /name/)
    refusal(() => newRoom('t', 'C', A, { name: 'x'.repeat(21) }, T0), EApiError.BAD_REQUEST, /name/)
    const three = room3()
    assert.deepEqual(three.players.map(p => p.seat), [1, 2, 3])
    refusal(() => joinRoom(three, 'x', 'bea', 20, T0), EApiError.CONFLICT, /already in the room/)
    refusal(() => joinRoom(three, 'x', 'Dani', 3, T0), EApiError.LIMIT_REACHED, /full/)
    // during a match too: they play from the next one
    launch(three, [EPartyMode.BASE], 1)
    joinRoom(three, 'd', 'Dani', 20, after(1))
    assert.deepEqual(three.matches[0].seats, [1, 2, 3])
    assert.equal(viewFor(three, 'd', after(1)).match?.rounds[0].results.some(r => r.seat === 4), false)
})

test('the set-up: rounds per mode, shrinking\'s tries from more to fewer, defaults, and what is refused', () => {
    assert.deepEqual(matchConfig({ rounds: { [EPartyMode.PROPOSED]: 2, [EPartyMode.BASE]: 3, [EPartyMode.SHRINKING]: 9 }, shrinking: [2, 6, 4] }), {
        rounds: { [EPartyMode.BASE]: 3, [EPartyMode.FEWEST]: 0, [EPartyMode.FASTEST]: 0, [EPartyMode.SHRINKING]: 3, [EPartyMode.PROPOSED]: 2 },
        shrinking: [6, 4, 2], playSeconds: 180, proposeSeconds: 60, pauseSeconds: 10
    })
    // shrinking alone is a match too
    assert.equal(matchConfig({ rounds: {}, shrinking: [3] }).rounds[EPartyMode.SHRINKING], 1)
    const bad = (raw: unknown, text: RegExp): void => refusal(() => matchConfig(raw), EApiError.BAD_REQUEST, text)
    bad({ rounds: {} }, /1 to 50 in all/)
    bad({ rounds: { [EPartyMode.BASE]: 0 }, shrinking: [] }, /1 to 50 in all/)
    bad({ rounds: { [EPartyMode.BASE]: 30, [EPartyMode.FEWEST]: 21 } }, /1 to 50 in all/)
    bad({ rounds: { [EPartyMode.BASE]: 49 }, shrinking: [6, 5] }, /1 to 50 in all/)
    bad({ rounds: { [EPartyMode.BASE]: -1 } }, /rounds of base/)
    bad({ rounds: { [EPartyMode.FEWEST]: 2.5 } }, /rounds of fewest/)
    bad({ rounds: { [EPartyMode.FASTEST]: '2' } }, /rounds of fastest/)
    bad({ rounds: { [EPartyMode.BASE]: 1 }, shrinking: [7] }, /shrinking/)
    bad({ rounds: { [EPartyMode.BASE]: 1 }, shrinking: [1] }, /shrinking/)
    bad({ rounds: { [EPartyMode.BASE]: 1 }, shrinking: [4, 4] }, /none twice/)
    bad({ rounds: { [EPartyMode.BASE]: 1 }, shrinking: 4 }, /shrinking/)
    bad({ rounds: { [EPartyMode.BASE]: 2 }, playSeconds: 10 }, /time of a round/)
    bad({ rounds: { [EPartyMode.BASE]: 2 }, pauseSeconds: 500 }, /pause/)
    bad(undefined, /1 to 50 in all/)
    // the platform's words: every round but the PROPOSED ones
    assert.equal(drawnRounds(matchConfig({ rounds: { [EPartyMode.BASE]: 3, [EPartyMode.PROPOSED]: 2 }, shrinking: [5, 3] })), 5)
})

test('launch: only the host, alone too (Your word: two players), enough words, one match at a time; the rounds in blocks, in the modes\' order', () => {
    const lonely = newRoom('t', 'C', A, { name: 'Ana' }, T0)
    refusal(() => launch(lonely, [EPartyMode.BASE, EPartyMode.PROPOSED], 1), EApiError.CONFLICT, /two players/)
    // alone: the host plays, and the round ends when they finish
    launch(lonely, [EPartyMode.BASE], 1)
    assert.deepEqual(lonely.matches[0].seats, [1])
    guessWord(lonely, A, 1, 'DUQUE', after(5))
    assert.equal(roundsOf(lonely)[0].status, ERoundStatus.CLOSED)
    assert.deepEqual(roundsOf(lonely)[0].points, [{ seat: 1, points: 1 }])
    assert.equal(lonely.matches[0].status, EMatchStatus.FINISHED)
    const room = room3()
    refusal(() => launchMatch(room, B, matchConfig({ rounds: { [EPartyMode.BASE]: 1 } }), WORDS, T0, same), EApiError.FORBIDDEN, /host/)
    refusal(() => launchMatch(room, A, matchConfig({ rounds: { [EPartyMode.BASE]: 8 } }), WORDS, T0, same), EApiError.CONFLICT, /enough solutions/)
    const config = matchConfig({
        rounds: { [EPartyMode.PROPOSED]: 3, [EPartyMode.FASTEST]: 1, [EPartyMode.BASE]: 2, [EPartyMode.FEWEST]: 1 },
        shrinking: [3, 5]
    })
    launchMatch(room, A, config, WORDS, T0, same)
    const rounds = roundsOf(room)
    assert.deepEqual(rounds.map(r => r.mode), [
        EPartyMode.BASE, EPartyMode.BASE, EPartyMode.FEWEST, EPartyMode.FASTEST, EPartyMode.SHRINKING, EPartyMode.SHRINKING,
        EPartyMode.PROPOSED, EPartyMode.PROPOSED, EPartyMode.PROPOSED
    ])
    assert.deepEqual(rounds.map(r => r.number), [1, 2, 3, 4, 5, 6, 7, 8, 9])
    assert.deepEqual(rounds.map(r => r.maxAttempts), [6, 6, 6, 6, 5, 3, 6, 6, 6])
    assert.deepEqual(rounds.map(r => r.proposerSeat), [undefined, undefined, undefined, undefined, undefined, undefined, 1, 2, 3])
    assert.deepEqual(rounds.filter(r => r.mode !== EPartyMode.PROPOSED).map(r => r.word), ['DUQUE', 'GATOS', 'PERRO', 'ARBOL', 'LIMON', 'MANGO'])
    // the first round opens at once
    assert.equal(rounds[0].status, ERoundStatus.PLAYING)
    assert.equal(rounds[0].deadline, after(180).toISOString())
    assert.equal(nextDeadline(room), after(180).toISOString())
    assert.deepEqual(room.lastConfig, config)
    refusal(() => launch(room, [EPartyMode.BASE], 1), EApiError.CONFLICT, /being played/)
    // D26: nobody sees a word that is not theirs to see, nor any id
    const seen = JSON.stringify(viewFor(room, B, T0))
    for (const w of WORDS) assert.ok(!seen.includes(w.word), w.word)
    assert.ok(!seen.includes(A) && !seen.includes(C))
})

test('shrinking: a round per tries chosen, 6 to 2; a player is over at the last one', () => {
    const room = room3()
    launchMatch(room, A, matchConfig({ rounds: {}, shrinking: [2, 3, 4, 5, 6] }), WORDS, T0, same)
    assert.deepEqual(roundsOf(room).map(r => r.maxAttempts), [6, 5, 4, 3, 2])
    const short = roundsOf(room)[4]
    // straight to round 5: rounds 1-4 closed by their deadlines and pauses
    let t = 0
    for (let i = 0; i < 4; i++) {
        t += 181
        advance(room, after(t))
        t += 10
        advance(room, after(t))
    }
    assert.equal(short.status, ERoundStatus.PLAYING)
    guessWord(room, B, 5, 'XXXXX', after(t + 1))
    guessWord(room, B, 5, 'XXXXX', after(t + 2))
    assert.equal(viewFor(room, B, after(t + 2)).match?.rounds[4].mine?.over, true)
    refusal(() => guessWord(room, B, 5, 'XXXXX', after(t + 3)), EApiError.CONFLICT, /finished/)
})

test('a round: the word only to who finished it (D26); the pause with the standings; the next opens by itself', () => {
    const room = room3()
    launch(room, [EPartyMode.FEWEST], 2)
    guessWord(room, B, 1, 'PERRO', after(10))
    assert.ok(!JSON.stringify(viewFor(room, B, after(10))).includes('DUQUE'))
    assert.deepEqual(viewFor(room, A, after(10)).match?.rounds[0].results.map(r => r.state), [EPlayState.NOT_STARTED, EPlayState.PLAYING, EPlayState.NOT_STARTED])
    guessWord(room, C, 1, 'DUQUE', after(20))
    assert.equal(viewFor(room, C, after(20)).match?.rounds[0].word?.word, 'DUQUE')
    assert.ok(!JSON.stringify(viewFor(room, B, after(20))).includes('DUQUE'))
    guessWord(room, B, 1, 'DUQUE', after(30))
    guessWord(room, A, 1, 'DUQUE', after(40))
    // everybody finished: closed, points by tries (N = 3; A and C tie with 1), then the pause
    const match = room.matches[0]
    assert.equal(match.rounds[0].status, ERoundStatus.CLOSED)
    assert.deepEqual(match.rounds[0].points, [{ seat: 1, points: 3 }, { seat: 2, points: 1 }, { seat: 3, points: 3 }])
    assert.equal(match.nextRoundAt, after(50).toISOString())
    assert.equal(match.rounds[1].status, ERoundStatus.WAITING)
    assert.equal(nextDeadline(room), after(50).toISOString())
    const paused = viewFor(room, B, after(45)).match
    assert.equal(paused?.nextRoundAt, after(50).toISOString())
    assert.deepEqual(paused?.standings, [{ seat: 1, points: 3, place: 1 }, { seat: 3, points: 3, place: 1 }, { seat: 2, points: 1, place: 3 }])
    assert.equal(paused?.rounds[0].word?.word, 'DUQUE', 'closed: everybody sees it')
    assert.equal(advance(room, after(49)), false)
    assert.equal(advance(room, after(50)), true)
    assert.equal(match.rounds[1].status, ERoundStatus.PLAYING)
    assert.equal(match.nextRoundAt, undefined)
    // the last round closes at its deadline: no pause, the match is over and the room waits for another
    advance(room, after(50 + 180))
    assert.equal(match.status, EMatchStatus.FINISHED)
    assert.deepEqual(match.rounds[1].points, [{ seat: 1, points: 0 }, { seat: 2, points: 0 }, { seat: 3, points: 0 }])
    assert.equal(room.status, ERoomStatus.OPEN)
    assert.equal(room.lastActivityAt, after(230).toISOString())
    assert.deepEqual(wordsPlayed(room), ['DUQUE', 'GATOS'])
    const view = viewFor(room, A, after(230))
    assert.deepEqual(view.history, [{ number: 1, status: EMatchStatus.FINISHED, startedAt: T0.toISOString(), endedAt: after(230).toISOString(), winners: [1, 3] }])
    // another match: number 2, the same set-up remembered
    launch(room, [EPartyMode.BASE], 1, after(300))
    assert.equal(room.matches[1].number, 2)
    assert.equal(viewFor(room, A, after(300)).match?.number, 2)
})

test('points: base and your word fixed, fewest and shrinking by tries, fastest by time only; ties share the place', () => {
    const seats = [1, 2, 3, 4]
    const plays: [number, number, boolean, number][] = [[1, 3, true, 90], [2, 3, true, 10], [3, 5, true, 5], [4, 6, false, 50]]
    assert.deepEqual(roundPoints(played(EPartyMode.BASE, plays), seats).map(p => p.points), [4, 4, 4, 0])
    assert.deepEqual(roundPoints(played(EPartyMode.FEWEST, plays), seats).map(p => p.points), [4, 4, 2, 0])
    assert.deepEqual(roundPoints(played(EPartyMode.SHRINKING, plays), seats).map(p => p.points), [4, 4, 2, 0])
    // Your word is Base with a player's word (usuario, 2026-12-14)
    assert.deepEqual(roundPoints(played(EPartyMode.PROPOSED, plays), seats).map(p => p.points), [4, 4, 4, 0])
    assert.deepEqual(roundPoints(played(EPartyMode.FASTEST, plays), seats).map(p => p.points), [2, 3, 4, 0])
    assert.deepEqual(roundPoints(played(EPartyMode.FASTEST, [[1, 2, true, 7], [2, 4, true, 7]]), [1, 2]).map(p => p.points), [2, 2])
    // a seat that sits out is not counted, even if it played
    assert.deepEqual(roundPoints(played(EPartyMode.FEWEST, plays), [2, 3]), [{ seat: 2, points: 2 }, { seat: 3, points: 1 }])
})

test('fastest: the round waits for everybody; the time goes in the results', () => {
    const room = room3()
    launch(room, [EPartyMode.FASTEST], 1)
    guessWord(room, C, 1, 'DUQUE', after(3))
    assert.equal(roundsOf(room)[0].status, ERoundStatus.PLAYING, 'not at the first win')
    guessWord(room, A, 1, 'DUQUE', after(8))
    guessWord(room, B, 1, 'PERRO', after(9))
    advance(room, after(180))
    assert.deepEqual(roundsOf(room)[0].points.map(p => p.points), [2, 0, 3])
    assert.deepEqual(viewFor(room, B, after(180)).match?.rounds[0].results.find(r => r.seat === 3), { seat: 3, state: EPlayState.WON, attempts: 1, ms: 3000, points: 3 })
})

test('proposed: the proposer writes it and sits it out; out of time, the turn is lost and the next round is sat out', () => {
    const room = room3()
    launch(room, [EPartyMode.PROPOSED], 3)
    const rounds = roundsOf(room)
    assert.equal(rounds[0].status, ERoundStatus.PROPOSING)
    assert.equal(rounds[0].deadline, after(60).toISOString())
    refusal(() => proposeWord(room, B, { word: 'DUQUE', display: 'duque' }, after(5)), EApiError.CONFLICT, /not your turn/)
    proposeWord(room, A, { word: 'DUQUE', display: 'duque' }, after(5))
    assert.equal(rounds[0].status, ERoundStatus.PLAYING)
    assert.deepEqual(rounds[0].sitOut, [1])
    assert.equal(viewFor(room, A, after(5)).match?.rounds[0].word?.display, 'duque', 'its proposer knows it')
    refusal(() => guessWord(room, A, 1, 'DUQUE', after(6)), EApiError.CONFLICT, /do not play/)
    guessWord(room, B, 1, 'DUQUE', after(10))
    guessWord(room, C, 1, 'PERRO', after(11))
    guessWord(room, C, 1, 'DUQUE', after(12))
    // both got it: N = 2 each, the tries do not count
    assert.deepEqual(rounds[0].points, [{ seat: 2, points: 2 }, { seat: 3, points: 2 }])
    // the pause, then B's turn; B says nothing for 60 s: skipped at once, C's turn, B sits it out
    advance(room, after(22))
    assert.equal(rounds[1].status, ERoundStatus.PROPOSING)
    advance(room, after(82))
    assert.equal(rounds[1].status, ERoundStatus.SKIPPED)
    assert.equal(rounds[2].status, ERoundStatus.PROPOSING)
    proposeWord(room, C, { word: 'GATOS', display: 'gatos' }, after(90))
    assert.deepEqual(rounds[2].sitOut, [3, 2])
    for (let i = 0; i < 6; i++) guessWord(room, A, 3, 'PERRO', after(91 + i))
    assert.equal(room.matches[0].status, EMatchStatus.FINISHED)
    assert.deepEqual(standingsOf(room.matches[0]), [{ seat: 2, points: 2, place: 1 }, { seat: 3, points: 2, place: 1 }, { seat: 1, points: 0, place: 3 }])
    assert.equal(viewFor(room, A, after(100)).match?.rounds[1].proposerSeat, 2)
})

test('remove: out of the match playing (the round no longer waits for them), and of the standings', () => {
    const room = room3()
    launch(room, [EPartyMode.BASE], 2)
    refusal(() => removePlayer(room, C, 1, T0), EApiError.FORBIDDEN, /host/)
    refusal(() => removePlayer(room, A, 1, T0), EApiError.CONFLICT, /cannot be removed/)
    refusal(() => removePlayer(room, A, 9, T0), EApiError.NOT_FOUND, /seat 9/)
    guessWord(room, A, 1, 'DUQUE', after(1))
    guessWord(room, C, 1, 'DUQUE', after(2))
    removePlayer(room, A, 2, after(3))
    assert.equal(roundsOf(room)[0].status, ERoundStatus.CLOSED)
    assert.deepEqual(roundsOf(room)[0].points, [{ seat: 1, points: 2 }, { seat: 3, points: 2 }])
    assert.equal(viewFor(room, B, after(3)).me.removed, true)
    assert.deepEqual(viewFor(room, A, after(3)).match?.standings.map(s => s.seat), [1, 3])
    assert.equal(summaryOf(room).players, 2)
})

test('leave: a guest goes out by themselves (as if removed; their name free again); the host may not', () => {
    const room = room3()
    launch(room, [EPartyMode.BASE], 2)
    refusal(() => leaveRoom(room, A, T0), EApiError.CONFLICT, /close it instead/)
    refusal(() => leaveRoom(room, 'nobody', T0), EApiError.FORBIDDEN, /not in this room/)
    guessWord(room, A, 1, 'DUQUE', after(1))
    guessWord(room, C, 1, 'DUQUE', after(2))
    // the round waited for Bea only: she leaves and it closes
    leaveRoom(room, B, after(3))
    assert.equal(roundsOf(room)[0].status, ERoundStatus.CLOSED)
    assert.equal(viewFor(room, B, after(3)).me.removed, true)
    assert.equal(summaryOf(room).players, 2)
    refusal(() => leaveRoom(room, B, after(4)), EApiError.CONFLICT, /no longer in this room/)
    // her name is free again
    joinRoom(room, 'b2', 'Bea', 20, after(5))
    // a closed room is left by nobody
    closeByHost(room, A, after(6))
    refusal(() => leaveRoom(room, C, after(7)), EApiError.CONFLICT, /closed/)
})

test('stop a match, close a room, and the room nobody plays in for a day', () => {
    const room = room3()
    launch(room, [EPartyMode.BASE], 3)
    refusal(() => cancelMatch(room, B, T0), EApiError.FORBIDDEN, /host/)
    guessWord(room, B, 1, 'DUQUE', after(1))
    cancelMatch(room, A, after(2))
    const match = room.matches[0]
    assert.equal(match.status, EMatchStatus.CANCELLED)
    assert.deepEqual(match.rounds.map(r => r.status), [ERoundStatus.SKIPPED, ERoundStatus.SKIPPED, ERoundStatus.SKIPPED])
    refusal(() => cancelMatch(room, A, after(3)), EApiError.CONFLICT, /No match/)
    assert.equal(summaryOf(room).playing, false)
    assert.equal(viewFor(room, A, after(3)).history[0].status, EMatchStatus.CANCELLED)

    // a day without a match: closed
    assert.equal(advance(room, after(3600)), false)
    assert.equal(nextDeadline(room), new Date(after(2).getTime() + 24 * 3600_000).toISOString())
    assert.equal(advance(room, new Date(after(2).getTime() + 24 * 3600_000)), true)
    assert.equal(room.status, ERoomStatus.CLOSED)
    assert.equal(room.code, undefined)
    assert.equal(nextDeadline(room), undefined)
    refusal(() => joinRoom(room, 'x', 'Dani', 20, after(1)), EApiError.CONFLICT, /closed/)

    // closing stops the match being played
    const other = room3()
    launch(other, [EPartyMode.BASE], 2)
    refusal(() => closeByHost(other, B, T0), EApiError.FORBIDDEN, /host/)
    closeByHost(other, A, after(5))
    assert.equal(other.status, ERoomStatus.CLOSED)
    assert.equal(other.closedAt, after(5).toISOString())
    assert.equal(other.matches[0].status, EMatchStatus.CANCELLED)
    refusal(() => closeByHost(other, A, after(6)), EApiError.CONFLICT, /closed/)
    refusal(() => launch(other, [EPartyMode.BASE], 1), EApiError.CONFLICT, /closed/)
})
