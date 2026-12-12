import {
    EApiError, EHint, EPartyMode, EPlayState, ERoomStatus, ERoundStatus, ICreateRoomRequest, IPartyGame, IRoomPlayer,
    IRoomSummary, IRoomView, IRoundResult, IRoundView, MAX_ATTEMPTS
} from '../../common/WordmasterTypes'
import { raeUrl, scoreGuess } from '../../common/Engine'

/*
    F6 — the room engine (PRD §11, D19–D21, D26). Pure: a room is a document (IStoredRoom) and every function
    changes the one it is given, with 'now' passed in. The repository keeps the document in one row, locked while a
    request changes it; the ticker calls advance() when a deadline passes.
    🔴 D26: a round's word leaves this file only in viewFor(), to its proposer, to a player who finished the round,
    or to everybody once it is closed.
*/

// ── The stored document (back only) ───────────────────────────────────────────────────────────────

export interface IStoredPlayer {
    id: string                      // the player's secret (RF22): never in a view
    seat: number
    name: string
    host: boolean
    removed: boolean
    joinedAt: string
}

export interface IStoredPlay {
    seat: number
    guesses: string[]               // normalized, accepted only
    startedAt: string               // live: when the round opened; WINDOW: when the player opened it
    finishedAt?: string
    won: boolean
    over: boolean
}

export interface IStoredRound {
    number: number
    proposerSeat: number
    status: ERoundStatus
    deadline?: string
    word?: string                   // normalized
    display?: string                // as in the dictionary (the RAE link)
    openedAt?: string
    sitOut: number[]                // the proposer and who missed the turn just before (D19, D21)
    plays: IStoredPlay[]
    points: IRoundPoints[]          // once closed
}

export interface IRoundPoints {
    seat: number
    points: number
}

export interface IStoredRoom {
    token: string
    code?: string
    mode: EPartyMode
    status: ERoomStatus
    createdAt: string
    startedAt?: string
    endedAt?: string
    lobbyExpiresAt: string
    proposeSeconds: number
    playSeconds: number
    windowMinutes: number
    windowEndsAt?: string
    players: IStoredPlayer[]
    rounds: IStoredRound[]
    missedTurns: number[]           // seats that gave no word in time: they sit out the next round played
}

// A refusal, with the API's error and status: the service answers it as is.
export class RoomError extends Error {
    constructor(public readonly status: number, public readonly error: EApiError, message: string) {
        super(message)
    }
}

const refuse = (status: number, error: EApiError, message: string): never => { throw new RoomError(status, error, message) }

// ── Limits and defaults (D19, D20) ────────────────────────────────────────────────────────────────

export const LIVE_PROPOSE_SECONDS = 60
export const WINDOW_PROPOSE_SECONDS = 15 * 60
export const LIVE_PLAY_SECONDS = 180
export const WINDOW_MINUTES = 240
export const LOBBY_HOURS = 24               // a room never started is cancelled after a day
const PROPOSE_RANGE: [number, number] = [15, 24 * 3600]
const PLAY_RANGE: [number, number] = [30, 3600]
const WINDOW_RANGE: [number, number] = [10, 7 * 24 * 60]
export const MAX_NAME = 20

const iso = (ms: number): string => new Date(ms).toISOString()
const at = (when: string | undefined): number => when ? Date.parse(when) : Number.POSITIVE_INFINITY
const isLive = (mode: EPartyMode): boolean => mode !== EPartyMode.WINDOW

const inRange = (value: number | undefined, fallback: number, [min, max]: [number, number], what: string): number => {
    if (value === undefined) return fallback
    if (!Number.isInteger(value) || value < min || value > max) refuse(400, EApiError.BAD_REQUEST, `${what} must be a whole number between ${min} and ${max}`)
    return value
}

// A visible name: trimmed, 1..MAX_NAME characters, no control characters.
export const cleanName = (raw: unknown): string => {
    const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : ''
    if (!name || Array.from(name).length > MAX_NAME || /\p{Cc}/u.test(name)) refuse(400, EApiError.BAD_REQUEST, `A name of 1 to ${MAX_NAME} characters`)
    return name
}

// ── Creating and joining (RF20–RF22) ──────────────────────────────────────────────────────────────

export const newRoom = (token: string, code: string, hostId: string, request: ICreateRoomRequest, now: Date): IStoredRoom => {
    if (!Object.values(EPartyMode).includes(request.mode)) refuse(400, EApiError.BAD_REQUEST, `The mode must be one of ${Object.values(EPartyMode).join(', ')}`)
    const live = isLive(request.mode)
    const created = now.toISOString()
    return {
        token,
        code,
        mode: request.mode,
        status: ERoomStatus.LOBBY,
        createdAt: created,
        lobbyExpiresAt: iso(now.getTime() + LOBBY_HOURS * 3600_000),
        proposeSeconds: inRange(request.proposeSeconds, live ? LIVE_PROPOSE_SECONDS : WINDOW_PROPOSE_SECONDS, PROPOSE_RANGE, 'The time to propose (seconds)'),
        playSeconds: inRange(request.playSeconds, LIVE_PLAY_SECONDS, PLAY_RANGE, 'The time to play a round (seconds)'),
        windowMinutes: inRange(request.windowMinutes, WINDOW_MINUTES, WINDOW_RANGE, 'The window (minutes)'),
        players: [{ id: hostId, seat: 1, name: cleanName(request.name), host: true, removed: false, joinedAt: created }],
        rounds: [],
        missedTurns: []
    }
}

const active = (room: IStoredRoom): IStoredPlayer[] => room.players.filter(p => !p.removed)

export const playerOf = (room: IStoredRoom, playerId: string): IStoredPlayer => {
    const player = room.players.find(p => p.id === playerId)
    if (!player) refuse(403, EApiError.FORBIDDEN, 'You are not in this room')
    return player as IStoredPlayer
}

export const joinRoom = (room: IStoredRoom, playerId: string, rawName: unknown, maxPlayers: number, now: Date): IStoredPlayer => {
    if (room.status !== ERoomStatus.LOBBY) refuse(409, EApiError.CONFLICT, 'The room has already started: nobody joins any more')
    const name = cleanName(rawName)
    if (active(room).some(p => p.name.toLocaleLowerCase() === name.toLocaleLowerCase())) refuse(409, EApiError.CONFLICT, `'${name}' is already in the room: choose another name`)
    if (active(room).length >= maxPlayers) refuse(429, EApiError.LIMIT_REACHED, `The room is full (${maxPlayers} players)`)
    const player: IStoredPlayer = { id: playerId, seat: Math.max(...room.players.map(p => p.seat)) + 1, name, host: false, removed: false, joinedAt: now.toISOString() }
    room.players.push(player)
    return player
}

// ── Starting, proposing, playing ──────────────────────────────────────────────────────────────────

const requireHost = (room: IStoredRoom, playerId: string): IStoredPlayer => {
    const player = playerOf(room, playerId)
    if (!player.host) refuse(403, EApiError.FORBIDDEN, 'Only the host may do that')
    return player
}

const requirePlaying = (room: IStoredRoom): void => {
    if (room.status !== ERoomStatus.PLAYING) refuse(409, EApiError.CONFLICT, room.status === ERoomStatus.LOBBY ? 'The room has not started yet' : 'The room is over')
}

// D19: the turn order is drawn at the start; 'shuffle' is injected so that the tests know it.
export const startRoom = (room: IStoredRoom, playerId: string, now: Date, shuffle: <T>(items: T[]) => T[]): void => {
    requireHost(room, playerId)
    if (room.status !== ERoomStatus.LOBBY) refuse(409, EApiError.CONFLICT, 'The room has already started')
    const players = active(room)
    if (players.length < 2) refuse(409, EApiError.CONFLICT, 'A room needs two players at least')
    room.status = ERoomStatus.PLAYING
    room.code = undefined
    room.startedAt = now.toISOString()
    if (room.mode === EPartyMode.WINDOW) room.windowEndsAt = iso(now.getTime() + room.windowMinutes * 60_000)
    room.rounds = shuffle(players.map(p => p.seat)).map((seat, i) => ({
        number: i + 1, proposerSeat: seat, status: ERoundStatus.WAITING, sitOut: [], plays: [], points: []
    }))
    advance(room, now)
}

const proposingRound = (room: IStoredRoom): IStoredRound | undefined => room.rounds.find(r => r.status === ERoundStatus.PROPOSING)

// RF23: the proposer's word, already checked against the dictionary by the caller (a valid guess, D19).
export const proposeWord = (room: IStoredRoom, playerId: string, word: string, display: string, now: Date): void => {
    requirePlaying(room)
    advance(room, now)
    const player = playerOf(room, playerId)
    const round = proposingRound(room)
    if (!round || round.proposerSeat !== player.seat) refuse(409, EApiError.CONFLICT, 'It is not your turn to propose')
    const r = round as IStoredRound
    r.word = word
    r.display = display
    r.status = ERoundStatus.PLAYING
    r.openedAt = now.toISOString()
    r.deadline = room.mode === EPartyMode.WINDOW ? room.windowEndsAt : iso(now.getTime() + room.playSeconds * 1000)
    r.sitOut = [...new Set([r.proposerSeat, ...room.missedTurns])]
    room.missedTurns = []
    advance(room, now)
}

const roundOf = (room: IStoredRoom, number: number): IStoredRound => {
    const round = room.rounds.find(r => r.number === number)
    if (!round) refuse(404, EApiError.NOT_FOUND, `There is no round ${number}`)
    return round as IStoredRound
}

const eligible = (room: IStoredRoom, round: IStoredRound): IStoredPlayer[] => active(room).filter(p => !round.sitOut.includes(p.seat))

// The player's game of a round they may play: made on their first move (WINDOW: their clock starts then).
const playFor = (room: IStoredRoom, round: IStoredRound, player: IStoredPlayer, now: Date): IStoredPlay => {
    if (round.status !== ERoundStatus.PLAYING) refuse(409, EApiError.CONFLICT, `Round ${round.number} is not open`)
    if (!eligible(room, round).some(p => p.seat === player.seat)) refuse(409, EApiError.CONFLICT, `You sit out round ${round.number}`)
    let play = round.plays.find(p => p.seat === player.seat)
    if (!play) {
        play = { seat: player.seat, guesses: [], startedAt: room.mode === EPartyMode.WINDOW ? now.toISOString() : (round.openedAt as string), won: false, over: false }
        round.plays.push(play)
    }
    return play
}

// WINDOW: opening a round starts the player's clock (D20). In a live round the clock is the round's.
export const openRound = (room: IStoredRoom, playerId: string, number: number, now: Date): void => {
    requirePlaying(room)
    advance(room, now)
    playFor(room, roundOf(room, number), playerOf(room, playerId), now)
}

// A guess already normalized and known to be a valid word (the caller checks the dictionary). Hints of it.
export const guessWord = (room: IStoredRoom, playerId: string, number: number, guess: string, now: Date): EHint[] => {
    requirePlaying(room)
    advance(room, now)
    const round = roundOf(room, number)
    const play = playFor(room, round, playerOf(room, playerId), now)
    if (play.over) refuse(409, EApiError.CONFLICT, 'You have finished this round')
    const hints = scoreGuess(guess, round.word as string)
    play.guesses.push(guess)
    play.won = hints.every(h => h === EHint.CORRECT)
    if (play.won || play.guesses.length >= MAX_ATTEMPTS) {
        play.over = true
        play.finishedAt = now.toISOString()
    }
    advance(room, now)
    return hints
}

// RF26: the host takes a player out, before or during the room. Their points stay out of the table.
export const removePlayer = (room: IStoredRoom, playerId: string, seat: number, now: Date): void => {
    requireHost(room, playerId)
    if (room.status === ERoomStatus.FINISHED || room.status === ERoomStatus.CANCELLED) refuse(409, EApiError.CONFLICT, 'The room is over')
    const target = room.players.find(p => p.seat === seat && !p.removed)
    if (!target) refuse(404, EApiError.NOT_FOUND, `There is no player in seat ${seat}`)
    if ((target as IStoredPlayer).host) refuse(409, EApiError.CONFLICT, 'The host cannot be removed: cancel the room instead')
    if (room.status === ERoomStatus.LOBBY) room.players = room.players.filter(p => p.seat !== seat)
    else (target as IStoredPlayer).removed = true
    advance(room, now)
}

export const cancelRoom = (room: IStoredRoom, now: Date): void => {
    if (room.status === ERoomStatus.FINISHED || room.status === ERoomStatus.CANCELLED) refuse(409, EApiError.CONFLICT, 'The room is over')
    room.status = ERoomStatus.CANCELLED
    room.code = undefined
    room.endedAt = now.toISOString()
}

export const cancelByHost = (room: IStoredRoom, playerId: string, now: Date): void => {
    requireHost(room, playerId)
    cancelRoom(room, now)
}

// ── Points (D20) ──────────────────────────────────────────────────────────────────────────────────

const elapsed = (play: IStoredPlay): number => at(play.finishedAt) - at(play.startedAt)

/*
    1st = N, 2nd = N-1… (N = the players of the round); a failure, 0. Ties share the place (the next one is the
    place after all of them). TOGETHER and WINDOW: won → fewer tries → less time. FEWEST: tries only. FASTEST: 1 to
    the first win, 0 to the rest.
*/
export const roundPoints = (mode: EPartyMode, seats: number[], plays: IStoredPlay[]): IRoundPoints[] => {
    const winners = plays.filter(p => p.won && seats.includes(p.seat))
    const n = seats.length
    if (mode === EPartyMode.FASTEST) {
        const first = Math.min(...winners.map(p => at(p.finishedAt)))
        return seats.map(seat => ({ seat, points: winners.some(p => p.seat === seat && at(p.finishedAt) === first) ? 1 : 0 }))
    }
    const better = (a: IStoredPlay, b: IStoredPlay): boolean => {
        if (a.guesses.length !== b.guesses.length) return a.guesses.length < b.guesses.length
        return mode !== EPartyMode.FEWEST && elapsed(a) < elapsed(b)
    }
    return seats.map(seat => {
        const play = winners.find(p => p.seat === seat)
        if (!play) return { seat, points: 0 }
        const place = 1 + winners.filter(other => better(other, play)).length
        return { seat, points: n - place + 1 }
    })
}

// ── Time (D19, D20) ───────────────────────────────────────────────────────────────────────────────

// Who had not finished, lost (D20: what was not played at the close counts as a failure).
const closeRound = (room: IStoredRoom, round: IStoredRound): void => {
    round.status = ERoundStatus.CLOSED
    round.deadline = undefined
    for (const play of round.plays) {
        if (!play.over) {
            play.over = true
            play.finishedAt = undefined
        }
    }
    round.points = roundPoints(room.mode, eligible(room, round).map(p => p.seat), round.plays)
}

const roundDone = (room: IStoredRoom, round: IStoredRound, now: Date): boolean => {
    if (now.getTime() >= at(round.deadline)) return true
    if (room.mode === EPartyMode.FASTEST && round.plays.some(p => p.won)) return true
    const players = eligible(room, round)
    return players.every(p => round.plays.some(play => play.seat === p.seat && play.over))
}

const finish = (room: IStoredRoom, now: Date): void => {
    room.status = ERoomStatus.FINISHED
    room.endedAt = now.toISOString()
}

/*
    Everything that the clock or a move makes happen, until nothing else does: rounds that close, a proposer out of
    time (their turn is lost: they sit out the next round played, and the next in the order proposes), the next
    turn, the window that closes, the end. Whether anything changed.
*/
export const advance = (room: IStoredRoom, now: Date): boolean => {
    const before = JSON.stringify(room)
    const t = now.getTime()
    if (room.status === ERoomStatus.LOBBY && t >= at(room.lobbyExpiresAt)) {
        room.status = ERoomStatus.CANCELLED
        room.code = undefined
        room.endedAt = now.toISOString()
    }
    if (room.status !== ERoomStatus.PLAYING) return JSON.stringify(room) !== before

    if (room.mode === EPartyMode.WINDOW && t >= at(room.windowEndsAt)) {
        for (const round of room.rounds) {
            if (round.status === ERoundStatus.PLAYING) closeRound(room, round)
            else if (round.status === ERoundStatus.WAITING || round.status === ERoundStatus.PROPOSING) {
                round.status = ERoundStatus.SKIPPED
                round.deadline = undefined
            }
        }
        finish(room, now)
        return true
    }

    for (let guard = 0; guard <= room.rounds.length * 2; guard++) {
        for (const round of room.rounds) if (round.status === ERoundStatus.PLAYING && roundDone(room, round, now)) closeRound(room, round)

        const proposing = proposingRound(room)
        if (proposing) {
            const proposer = room.players.find(p => p.seat === proposing.proposerSeat)
            if (proposer?.removed || t >= at(proposing.deadline)) {
                proposing.status = ERoundStatus.SKIPPED
                proposing.deadline = undefined
                if (proposer && !proposer.removed) room.missedTurns.push(proposer.seat)
                continue
            }
            break
        }
        // live: one round at a time; WINDOW: the next proposes as soon as the last one did
        if (isLive(room.mode) && room.rounds.some(r => r.status === ERoundStatus.PLAYING)) break
        const next = room.rounds.find(r => r.status === ERoundStatus.WAITING)
        if (next) {
            next.status = ERoundStatus.PROPOSING
            next.deadline = iso(t + room.proposeSeconds * 1000)
            continue
        }
        if (!room.rounds.some(r => r.status === ERoundStatus.PLAYING)) finish(room, now)
        break
    }
    return JSON.stringify(room) !== before
}

// When the ticker must look at the room again (undefined: never, it is over).
export const nextDeadline = (room: IStoredRoom): string | undefined => {
    if (room.status === ERoomStatus.LOBBY) return room.lobbyExpiresAt
    if (room.status !== ERoomStatus.PLAYING) return undefined
    const times = [room.windowEndsAt, ...room.rounds.map(r => r.deadline)].filter((d): d is string => d !== undefined)
    return times.length ? iso(Math.min(...times.map(at))) : undefined
}

// ── What a player sees (D26) ──────────────────────────────────────────────────────────────────────

const stateOf = (room: IStoredRoom, round: IStoredRound, seat: number): EPlayState => {
    if (round.sitOut.includes(seat)) return EPlayState.SITTING_OUT
    const play = round.plays.find(p => p.seat === seat)
    if (!play) return round.status === ERoundStatus.CLOSED ? EPlayState.LOST : EPlayState.NOT_STARTED
    if (play.won) return EPlayState.WON
    return play.over ? EPlayState.LOST : EPlayState.PLAYING
}

const resultsOf = (room: IStoredRoom, round: IStoredRound): IRoundResult[] => room.players.map(player => {
    const play = round.plays.find(p => p.seat === player.seat)
    const state = round.status === ERoundStatus.PLAYING || round.status === ERoundStatus.CLOSED ? stateOf(room, round, player.seat) : EPlayState.NOT_STARTED
    const result: IRoundResult = { seat: player.seat, state }
    if (play?.won) {
        result.attempts = play.guesses.length
        if (room.mode !== EPartyMode.FEWEST) result.ms = elapsed(play)
    }
    const points = round.points.find(p => p.seat === player.seat)
    if (round.status === ERoundStatus.CLOSED && points) result.points = points.points
    return result
})

const gameOf = (round: IStoredRound, play: IStoredPlay | undefined): IPartyGame | undefined => {
    if (!play || !round.word) return undefined
    const word = round.word
    return {
        guesses: [...play.guesses],
        hints: play.guesses.map(g => scoreGuess(g, word)),
        over: play.over,
        won: play.won,
        startedAt: play.startedAt
    }
}

const roundView = (room: IStoredRoom, round: IStoredRound, me: IStoredPlayer): IRoundView => {
    const play = round.plays.find(p => p.seat === me.seat)
    const mayKnow = round.status === ERoundStatus.CLOSED || round.proposerSeat === me.seat || play?.over === true
    const view: IRoundView = { number: round.number, proposerSeat: round.proposerSeat, status: round.status, results: resultsOf(room, round) }
    if (round.deadline) view.deadline = round.deadline
    if (mayKnow && round.word && round.display) view.word = { word: round.word, display: round.display, raeUrl: raeUrl(round.display) }
    const mine = gameOf(round, play)
    if (mine) view.mine = mine
    return view
}

const totals = (room: IStoredRoom): Map<number, number> => {
    const sum = new Map<number, number>()
    for (const round of room.rounds) for (const p of round.points) sum.set(p.seat, (sum.get(p.seat) ?? 0) + p.points)
    return sum
}

export const viewFor = (room: IStoredRoom, playerId: string, now: Date): IRoomView => {
    const me = playerOf(room, playerId)
    const sum = totals(room)
    const players: IRoomPlayer[] = room.players.map(p => ({ seat: p.seat, name: p.name, host: p.host, removed: p.removed, points: p.removed ? 0 : sum.get(p.seat) ?? 0 }))
    const view: IRoomView = {
        token: room.token,
        mode: room.mode,
        status: room.status,
        now: now.toISOString(),
        proposeSeconds: room.proposeSeconds,
        playSeconds: room.playSeconds,
        windowMinutes: room.windowMinutes,
        me: players.find(p => p.seat === me.seat) as IRoomPlayer,
        players,
        rounds: room.rounds.map(r => roundView(room, r, me))
    }
    if (room.code) view.code = room.code
    if (room.windowEndsAt) view.windowEndsAt = room.windowEndsAt
    return view
}

export const summaryOf = (room: IStoredRoom): IRoomSummary => {
    const summary: IRoomSummary = {
        token: room.token,
        mode: room.mode,
        status: room.status,
        hostName: room.players.find(p => p.host)?.name ?? '',
        players: active(room).length,
        rounds: room.rounds.length,
        createdAt: room.createdAt
    }
    if (room.code) summary.code = room.code
    if (room.startedAt) summary.startedAt = room.startedAt
    if (room.endedAt) summary.endedAt = room.endedAt
    return summary
}
