import {
    EApiError, EHint, EMatchStatus, EPartyMode, EPlayState, ERoomStatus, ERoundStatus, ICreateRoomRequest, IMatchConfig,
    IMatchSummary, IMatchView, IPartyGame, IRoomPlayer, IRoomSummary, IRoomView, IRoundResult, IRoundView, IStanding,
    MAX_ATTEMPTS
} from '../../common/WordmasterTypes'
import { raeUrl, scoreGuess } from '../../common/Engine'

/*
    F6 — the room engine (PRD §11, F6b). Pure: a room is a document (IStoredRoom) and every function changes the one
    it is given, with 'now' passed in. The repository keeps the document in one row, locked while a request changes
    it; the ticker calls advance() when a deadline passes.

    A room stays OPEN: players join whenever, and its host launches matches one after the other. A match is
    played by who was in the room at its launch: its rounds go in blocks, one per mode it was set up with, each round
    is live (it ends when everybody finished or its time is over), and between rounds the standings are shown for a
    pause, after which the next round starts by itself.

    🔴 D26: a round's word leaves this file only in viewFor(), to its proposer, to a player who finished the round,
    or to everybody once it is closed. The words of the rounds to come are drawn at the launch and kept here.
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
    finishedAt?: string
    won: boolean
    over: boolean
}

export interface IStoredRound {
    number: number
    mode: EPartyMode
    maxAttempts: number
    proposerSeat?: number           // PROPOSED
    status: ERoundStatus
    deadline?: string
    word?: string                   // normalized; drawn at the launch, or the proposer's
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

export interface IStoredMatch {
    number: number
    status: EMatchStatus
    config: Required<IMatchConfig>
    seats: number[]
    rounds: IStoredRound[]
    startedAt: string
    endedAt?: string
    nextRoundAt?: string
    missedTurns: number[]           // seats that gave no word in time: they sit out the next round played
}

export interface IStoredRoom {
    token: string
    code?: string
    status: ERoomStatus
    createdAt: string
    closedAt?: string
    lastActivityAt: string          // a day after it with no match playing, the room closes
    players: IStoredPlayer[]
    matches: IStoredMatch[]         // oldest first
    lastConfig?: Required<IMatchConfig>
}

// A word for a round, as the dictionary has it.
export interface IDrawnWord {
    word: string
    display: string
}

// A refusal, with the API's error and status: the service answers it as is.
export class RoomError extends Error {
    constructor(public readonly status: number, public readonly error: EApiError, message: string) {
        super(message)
    }
}

const refuse = (status: number, error: EApiError, message: string): never => { throw new RoomError(status, error, message) }

// ── Limits and defaults ───────────────────────────────────────────────────────────────────────────

export const DEFAULT_PLAY_SECONDS = 180
export const DEFAULT_PROPOSE_SECONDS = 60
export const DEFAULT_PAUSE_SECONDS = 10
export const IDLE_HOURS = 24                // an open room with no match for a day closes
export const MAX_ROUNDS = 50
const PLAY_RANGE: [number, number] = [30, 3600]
const PROPOSE_RANGE: [number, number] = [15, 3600]
const PAUSE_RANGE: [number, number] = [3, 120]
export const MAX_NAME = 20

const iso = (ms: number): string => new Date(ms).toISOString()
const at = (when: string | undefined): number => when ? Date.parse(when) : Number.POSITIVE_INFINITY

const inRange = (value: unknown, fallback: number, [min, max]: [number, number], what: string): number => {
    if (value === undefined) return fallback
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) refuse(400, EApiError.BAD_REQUEST, `${what} must be a whole number between ${min} and ${max}`)
    return value as number
}

// A visible name: trimmed, 1..MAX_NAME characters, no control characters.
export const cleanName = (raw: unknown): string => {
    const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : ''
    if (!name || Array.from(name).length > MAX_NAME || /\p{Cc}/u.test(name)) refuse(400, EApiError.BAD_REQUEST, `A name of 1 to ${MAX_NAME} characters`)
    return name
}

const MODE_ORDER = Object.values(EPartyMode)

// The tries of each SHRINKING round: more to fewer.
const SHRINKING_TRIES = [6, 5, 4, 3, 2]

// The rounds of a mode, checked: a whole number from 0 (missing is 0).
const roundsOfMode = (value: unknown, mode: EPartyMode): number => inRange(value, 0, [0, MAX_ROUNDS], `The rounds of ${mode}`)

/*
    A match's set-up, checked, with its defaults filled in: the rounds of each mode (SHRINKING's, as many as its tries)
    and SHRINKING's tries from more to fewer.
*/
export const matchConfig = (raw: unknown): Required<IMatchConfig> => {
    const config = (raw ?? {}) as Partial<Record<keyof IMatchConfig, unknown>>
    const given = (typeof config.rounds === 'object' && config.rounds !== null ? config.rounds : {}) as Partial<Record<EPartyMode, unknown>>
    const shrinking = config.shrinking === undefined ? [] : config.shrinking
    if (!Array.isArray(shrinking) || shrinking.some(t => !SHRINKING_TRIES.includes(t as number)) || new Set(shrinking).size !== shrinking.length) {
        refuse(400, EApiError.BAD_REQUEST, `The shrinking rounds: their tries, from ${SHRINKING_TRIES.join(', ')}, none twice`)
    }
    const tries = SHRINKING_TRIES.filter(t => (shrinking as number[]).includes(t))
    const rounds = {} as Record<EPartyMode, number>
    for (const mode of MODE_ORDER) rounds[mode] = mode === EPartyMode.SHRINKING ? tries.length : roundsOfMode(given[mode], mode)
    const total = MODE_ORDER.reduce((sum, mode) => sum + rounds[mode], 0)
    if (total < 1 || total > MAX_ROUNDS) refuse(400, EApiError.BAD_REQUEST, `The rounds: from 1 to ${MAX_ROUNDS} in all`)
    return {
        rounds,
        shrinking: tries,
        playSeconds: inRange(config.playSeconds, DEFAULT_PLAY_SECONDS, PLAY_RANGE, 'The time of a round (seconds)'),
        proposeSeconds: inRange(config.proposeSeconds, DEFAULT_PROPOSE_SECONDS, PROPOSE_RANGE, 'The time to propose (seconds)'),
        pauseSeconds: inRange(config.pauseSeconds, DEFAULT_PAUSE_SECONDS, PAUSE_RANGE, 'The pause between rounds (seconds)')
    }
}

// The match's rounds in order (their mode and tries): a block per mode, in the enum's order; SHRINKING's with the tries chosen.
export const roundPlan = (config: Required<IMatchConfig>): Pick<IStoredRound, 'mode' | 'maxAttempts'>[] =>
    MODE_ORDER.flatMap((mode): Pick<IStoredRound, 'mode' | 'maxAttempts'>[] => mode === EPartyMode.SHRINKING
        ? config.shrinking.map(maxAttempts => ({ mode, maxAttempts }))
        : Array.from({ length: config.rounds[mode] }, () => ({ mode, maxAttempts: MAX_ATTEMPTS })))

// The rounds whose word the platform draws (all but PROPOSED): how many words a launch needs.
export const drawnRounds = (config: Required<IMatchConfig>): number => roundPlan(config).filter(r => r.mode !== EPartyMode.PROPOSED).length

// ── Creating and joining (RF20–RF22) ──────────────────────────────────────────────────────────────

export const newRoom = (token: string, code: string, hostId: string, request: ICreateRoomRequest, now: Date): IStoredRoom => {
    const created = now.toISOString()
    return {
        token,
        code,
        status: ERoomStatus.OPEN,
        createdAt: created,
        lastActivityAt: created,
        players: [{ id: hostId, seat: 1, name: cleanName(request?.name), host: true, removed: false, joinedAt: created }],
        matches: []
    }
}

const active = (room: IStoredRoom): IStoredPlayer[] => room.players.filter(p => !p.removed)

export const playerOf = (room: IStoredRoom, playerId: string): IStoredPlayer => {
    const player = room.players.find(p => p.id === playerId)
    if (!player) refuse(403, EApiError.FORBIDDEN, 'You are not in this room')
    return player as IStoredPlayer
}

const requireOpen = (room: IStoredRoom): void => {
    if (room.status !== ERoomStatus.OPEN) refuse(409, EApiError.CONFLICT, 'The room is closed')
}

// Whenever the room is open: who comes in during a match plays from the next one.
export const joinRoom = (room: IStoredRoom, playerId: string, rawName: unknown, maxPlayers: number, now: Date): IStoredPlayer => {
    requireOpen(room)
    const name = cleanName(rawName)
    if (active(room).some(p => p.name.toLocaleLowerCase() === name.toLocaleLowerCase())) refuse(409, EApiError.CONFLICT, `'${name}' is already in the room: choose another name`)
    if (active(room).length >= maxPlayers) refuse(429, EApiError.LIMIT_REACHED, `The room is full (${maxPlayers} players)`)
    const player: IStoredPlayer = { id: playerId, seat: Math.max(...room.players.map(p => p.seat)) + 1, name, host: false, removed: false, joinedAt: now.toISOString() }
    room.players.push(player)
    return player
}

// ── Matches ───────────────────────────────────────────────────────────────────────────────────────

const requireHost = (room: IStoredRoom, playerId: string): IStoredPlayer => {
    const player = playerOf(room, playerId)
    if (!player.host) refuse(403, EApiError.FORBIDDEN, 'Only the host may do that')
    return player
}

// The match playing now, if any.
export const playingMatch = (room: IStoredRoom): IStoredMatch | undefined => {
    const last = room.matches[room.matches.length - 1]
    return last?.status === EMatchStatus.PLAYING ? last : undefined
}

// The words already played in the room: a launch draws others.
export const wordsPlayed = (room: IStoredRoom): string[] =>
    room.matches.flatMap(m => m.rounds.filter(r => r.status === ERoundStatus.CLOSED && r.word).map(r => r.word as string))

/*
    The host sets up a match and launches it (F6b): it is played by the players in the room now. 'words' are the
    platform's words for the rounds that are not PROPOSED (drawnRounds() of them, all different); 'shuffle' draws the
    order in which the players propose, injected so that the tests know it.
*/
export const launchMatch = (room: IStoredRoom, playerId: string, config: Required<IMatchConfig>, words: IDrawnWord[], now: Date, shuffle: <T>(items: T[]) => T[]): IStoredMatch => {
    requireHost(room, playerId)
    requireOpen(room)
    if (playingMatch(room)) refuse(409, EApiError.CONFLICT, 'A match is being played: wait for it to end, or stop it')
    const players = active(room)
    // the host may play alone; Your word needs somebody else to guess the word
    if (config.rounds[EPartyMode.PROPOSED] > 0 && players.length < 2) refuse(409, EApiError.CONFLICT, 'Your word rounds need two players at least')
    if (words.length < drawnRounds(config)) refuse(409, EApiError.CONFLICT, 'The dictionary has not enough solutions for so many rounds')
    const seats = players.map(p => p.seat)
    const proposers = shuffle(seats)
    let drawn = 0
    let proposed = 0
    const rounds: IStoredRound[] = roundPlan(config).map(({ mode, maxAttempts }, i) => {
        const round: IStoredRound = { number: i + 1, mode, maxAttempts, status: ERoundStatus.WAITING, sitOut: [], plays: [], points: [] }
        if (mode === EPartyMode.PROPOSED) round.proposerSeat = proposers[proposed++ % proposers.length]
        else {
            round.word = words[drawn].word
            round.display = words[drawn++].display
        }
        return round
    })
    const match: IStoredMatch = {
        number: room.matches.length + 1,
        status: EMatchStatus.PLAYING,
        config,
        seats,
        rounds,
        startedAt: now.toISOString(),
        missedTurns: []
    }
    room.matches.push(match)
    room.lastConfig = config
    room.lastActivityAt = match.startedAt
    advance(room, now)
    return match
}

const requireMatch = (room: IStoredRoom): IStoredMatch => {
    requireOpen(room)
    const match = playingMatch(room)
    if (!match) refuse(409, EApiError.CONFLICT, 'No match is being played')
    return match as IStoredMatch
}

const proposingRound = (match: IStoredMatch): IStoredRound | undefined => match.rounds.find(r => r.status === ERoundStatus.PROPOSING)

const openRound = (match: IStoredMatch, round: IStoredRound, now: Date): void => {
    round.status = ERoundStatus.PLAYING
    round.openedAt = now.toISOString()
    round.deadline = iso(now.getTime() + match.config.playSeconds * 1000)
    round.sitOut = [...new Set([...(round.proposerSeat === undefined ? [] : [round.proposerSeat]), ...match.missedTurns])]
    match.missedTurns = []
}

// RF23: the proposer's word, already checked against the dictionary by the caller (a valid guess, D19).
export const proposeWord = (room: IStoredRoom, playerId: string, word: IDrawnWord, now: Date): void => {
    requireMatch(room)
    advance(room, now)
    const match = requireMatch(room)
    const player = playerOf(room, playerId)
    const round = proposingRound(match)
    if (!round || round.proposerSeat !== player.seat) refuse(409, EApiError.CONFLICT, 'It is not your turn to propose')
    const r = round as IStoredRound
    r.word = word.word
    r.display = word.display
    openRound(match, r, now)
    advance(room, now)
}

const roundOf = (match: IStoredMatch, number: number): IStoredRound => {
    const round = match.rounds.find(r => r.number === number)
    if (!round) refuse(404, EApiError.NOT_FOUND, `There is no round ${number}`)
    return round as IStoredRound
}

// Who plays a round: the match's players still in the room, but for who sits it out.
const eligible = (room: IStoredRoom, match: IStoredMatch, round: IStoredRound): number[] =>
    match.seats.filter(seat => !round.sitOut.includes(seat) && active(room).some(p => p.seat === seat))

// A guess already normalized and known to be a valid word (the caller checks the dictionary). Hints of it.
export const guessWord = (room: IStoredRoom, playerId: string, number: number, guess: string, now: Date): EHint[] => {
    requireMatch(room)
    advance(room, now)
    const match = requireMatch(room)
    const round = roundOf(match, number)
    const player = playerOf(room, playerId)
    if (round.status !== ERoundStatus.PLAYING) refuse(409, EApiError.CONFLICT, `Round ${round.number} is not open`)
    if (!eligible(room, match, round).includes(player.seat)) refuse(409, EApiError.CONFLICT, `You do not play round ${round.number}`)
    let play = round.plays.find(p => p.seat === player.seat)
    if (!play) {
        play = { seat: player.seat, guesses: [], won: false, over: false }
        round.plays.push(play)
    }
    if (play.over) refuse(409, EApiError.CONFLICT, 'You have finished this round')
    const hints = scoreGuess(guess, round.word as string)
    play.guesses.push(guess)
    play.won = hints.every(h => h === EHint.CORRECT)
    if (play.won || play.guesses.length >= round.maxAttempts) {
        play.over = true
        play.finishedAt = now.toISOString()
    }
    advance(room, now)
    return hints
}

const endMatch = (room: IStoredRoom, match: IStoredMatch, status: EMatchStatus, now: Date): void => {
    match.status = status
    match.endedAt = now.toISOString()
    match.nextRoundAt = undefined
    // a cancelled match: the round being played and those to come are not played (no points)
    for (const round of match.rounds) {
        if (round.status !== ERoundStatus.CLOSED) {
            round.status = ERoundStatus.SKIPPED
            round.deadline = undefined
        }
    }
    room.lastActivityAt = match.endedAt
}

// The host stops the match playing: what was played keeps its points, the rest is not played.
export const cancelMatch = (room: IStoredRoom, playerId: string, now: Date): void => {
    requireHost(room, playerId)
    endMatch(room, requireMatch(room), EMatchStatus.CANCELLED, now)
}

// RF26: the host takes a player out. Out of the match playing too: the rounds no longer wait for them.
export const removePlayer = (room: IStoredRoom, playerId: string, seat: number, now: Date): void => {
    requireHost(room, playerId)
    requireOpen(room)
    const target = room.players.find(p => p.seat === seat && !p.removed)
    if (!target) refuse(404, EApiError.NOT_FOUND, `There is no player in seat ${seat}`)
    if ((target as IStoredPlayer).host) refuse(409, EApiError.CONFLICT, 'The host cannot be removed: close the room instead')
    ;(target as IStoredPlayer).removed = true
    advance(room, now)
}

// A guest leaves the room: as if the host took them out (their name is free again). The host closes it instead.
export const leaveRoom = (room: IStoredRoom, playerId: string, now: Date): void => {
    requireOpen(room)
    const player = playerOf(room, playerId)
    if (player.host) refuse(409, EApiError.CONFLICT, 'The host cannot leave the room: close it instead')
    if (player.removed) refuse(409, EApiError.CONFLICT, 'You are no longer in this room')
    player.removed = true
    advance(room, now)
}

// Closing a room stops its match.
export const closeRoom = (room: IStoredRoom, now: Date): void => {
    requireOpen(room)
    const match = playingMatch(room)
    if (match) endMatch(room, match, EMatchStatus.CANCELLED, now)
    room.status = ERoomStatus.CLOSED
    room.code = undefined
    room.closedAt = now.toISOString()
}

export const closeByHost = (room: IStoredRoom, playerId: string, now: Date): void => {
    requireHost(room, playerId)
    closeRoom(room, now)
}

// ── Points ────────────────────────────────────────────────────────────────────────────────────────

const elapsed = (round: IStoredRound, play: IStoredPlay): number => at(play.finishedAt) - at(round.openedAt)

/*
    1st = N, 2nd = N-1… (N = the players of the round); a failure, 0. Ties share the place (the next one is the
    place after all of them). BASE: N to every winner. FASTEST: by time only. The others: by tries only.
*/
export const roundPoints = (round: IStoredRound, seats: number[]): IRoundPoints[] => {
    const winners = round.plays.filter(p => p.won && seats.includes(p.seat))
    const n = seats.length
    const score = (play: IStoredPlay): number => round.mode === EPartyMode.FASTEST ? elapsed(round, play) : play.guesses.length
    return seats.map(seat => {
        const play = winners.find(p => p.seat === seat)
        if (!play) return { seat, points: 0 }
        // Your word is Base with a player's word: N to every winner
        if (round.mode === EPartyMode.BASE || round.mode === EPartyMode.PROPOSED) return { seat, points: n }
        const place = 1 + winners.filter(other => score(other) < score(play)).length
        return { seat, points: n - place + 1 }
    })
}

export const standingsOf = (match: IStoredMatch, seats: number[] = match.seats): IStanding[] => {
    const sum = new Map<number, number>(seats.map(seat => [seat, 0]))
    for (const round of match.rounds) for (const p of round.points) if (sum.has(p.seat)) sum.set(p.seat, (sum.get(p.seat) ?? 0) + p.points)
    const points = [...sum.entries()]
    return points
        .map(([seat, total]) => ({ seat, points: total, place: 1 + points.filter(([, other]) => other > total).length }))
        .sort((a, b) => a.place - b.place || a.seat - b.seat)
}

// ── Time ──────────────────────────────────────────────────────────────────────────────────────────

// Who had not finished, lost (what was not played at the close counts as a failure).
const closeRound = (room: IStoredRoom, match: IStoredMatch, round: IStoredRound): void => {
    round.status = ERoundStatus.CLOSED
    round.deadline = undefined
    for (const play of round.plays) {
        if (!play.over) {
            play.over = true
            play.finishedAt = undefined
        }
    }
    round.points = roundPoints(round, eligible(room, match, round))
}

const roundDone = (room: IStoredRoom, match: IStoredMatch, round: IStoredRound, now: Date): boolean =>
    now.getTime() >= at(round.deadline) || eligible(room, match, round).every(seat => round.plays.some(p => p.seat === seat && p.over))

/*
    Everything that the clock or a move makes happen, until nothing else does: the round that closes (and the pause
    with the standings that follows it), a proposer out of time (their turn is lost and they sit out the next round
    played), the next round, the end of the match, a room idle for a day. Whether anything changed.
*/
export const advance = (room: IStoredRoom, now: Date): boolean => {
    const before = JSON.stringify(room)
    const t = now.getTime()
    if (room.status !== ERoomStatus.OPEN) return false
    const match = playingMatch(room)
    if (!match) {
        if (t >= at(room.lastActivityAt) + IDLE_HOURS * 3600_000) closeRoom(room, now)
        return JSON.stringify(room) !== before
    }

    for (let guard = 0; guard <= match.rounds.length * 3; guard++) {
        const playing = match.rounds.find(r => r.status === ERoundStatus.PLAYING)
        if (playing) {
            if (!roundDone(room, match, playing, now)) break
            closeRound(room, match, playing)
            if (match.rounds.some(r => r.status === ERoundStatus.WAITING)) match.nextRoundAt = iso(t + match.config.pauseSeconds * 1000)
            continue
        }
        const proposing = proposingRound(match)
        if (proposing) {
            const proposer = room.players.find(p => p.seat === proposing.proposerSeat)
            if (proposer?.removed || t >= at(proposing.deadline)) {
                proposing.status = ERoundStatus.SKIPPED
                proposing.deadline = undefined
                if (proposer && !proposer.removed) match.missedTurns.push(proposer.seat)
                continue
            }
            break
        }
        if (t < at(match.nextRoundAt) && match.nextRoundAt) break
        match.nextRoundAt = undefined
        const next = match.rounds.find(r => r.status === ERoundStatus.WAITING)
        if (!next) {
            endMatch(room, match, EMatchStatus.FINISHED, now)
            break
        }
        if (next.mode === EPartyMode.PROPOSED) {
            next.status = ERoundStatus.PROPOSING
            next.deadline = iso(t + match.config.proposeSeconds * 1000)
        }
        else openRound(match, next, now)
    }
    return JSON.stringify(room) !== before
}

// When the ticker must look at the room again (undefined: never, it is closed).
export const nextDeadline = (room: IStoredRoom): string | undefined => {
    if (room.status !== ERoomStatus.OPEN) return undefined
    const match = playingMatch(room)
    if (!match) return iso(at(room.lastActivityAt) + IDLE_HOURS * 3600_000)
    const times = [match.nextRoundAt, ...match.rounds.map(r => r.deadline)].filter((d): d is string => d !== undefined)
    return times.length ? iso(Math.min(...times.map(at))) : undefined
}

// ── What a player sees (D26) ──────────────────────────────────────────────────────────────────────

const stateOf = (round: IStoredRound, seat: number): EPlayState => {
    if (round.sitOut.includes(seat)) return EPlayState.SITTING_OUT
    const play = round.plays.find(p => p.seat === seat)
    if (!play) return round.status === ERoundStatus.CLOSED ? EPlayState.LOST : EPlayState.NOT_STARTED
    if (play.won) return EPlayState.WON
    return play.over ? EPlayState.LOST : EPlayState.PLAYING
}

const resultsOf = (match: IStoredMatch, round: IStoredRound): IRoundResult[] => match.seats.map(seat => {
    const play = round.plays.find(p => p.seat === seat)
    const state = round.status === ERoundStatus.PLAYING || round.status === ERoundStatus.CLOSED ? stateOf(round, seat) : EPlayState.NOT_STARTED
    const result: IRoundResult = { seat, state }
    if (play?.won) {
        result.attempts = play.guesses.length
        if (round.mode === EPartyMode.FASTEST) result.ms = elapsed(round, play)
    }
    const points = round.points.find(p => p.seat === seat)
    if (round.status === ERoundStatus.CLOSED && points) result.points = points.points
    return result
})

const gameOf = (round: IStoredRound, play: IStoredPlay | undefined): IPartyGame | undefined => {
    if (!play || !round.word) return undefined
    const word = round.word
    return { guesses: [...play.guesses], hints: play.guesses.map(g => scoreGuess(g, word)), over: play.over, won: play.won }
}

const roundView = (match: IStoredMatch, round: IStoredRound, me: IStoredPlayer): IRoundView => {
    const play = round.plays.find(p => p.seat === me.seat)
    const mayKnow = round.status === ERoundStatus.CLOSED || (round.proposerSeat === me.seat && round.status !== ERoundStatus.WAITING) || play?.over === true
    const view: IRoundView = { number: round.number, mode: round.mode, maxAttempts: round.maxAttempts, status: round.status, results: resultsOf(match, round) }
    if (round.proposerSeat !== undefined) view.proposerSeat = round.proposerSeat
    if (round.deadline) view.deadline = round.deadline
    if (mayKnow && round.word && round.display) view.word = { word: round.word, display: round.display, raeUrl: raeUrl(round.display) }
    const mine = gameOf(round, play)
    if (mine) view.mine = mine
    return view
}

const matchView = (room: IStoredRoom, match: IStoredMatch, me: IStoredPlayer): IMatchView => {
    const view: IMatchView = {
        number: match.number,
        status: match.status,
        config: match.config,
        seats: match.seats,
        rounds: match.rounds.map(r => roundView(match, r, me)),
        standings: standingsOf(match, match.seats.filter(seat => active(room).some(p => p.seat === seat)))
    }
    if (match.nextRoundAt) view.nextRoundAt = match.nextRoundAt
    return view
}

export const summaryOfMatch = (room: IStoredRoom, match: IStoredMatch): IMatchSummary => {
    const standings = standingsOf(match, match.seats.filter(seat => active(room).some(p => p.seat === seat)))
    const best = standings[0]?.points ?? 0
    const summary: IMatchSummary = {
        number: match.number,
        status: match.status,
        startedAt: match.startedAt,
        winners: best > 0 ? standings.filter(s => s.points === best).map(s => s.seat) : []
    }
    if (match.endedAt) summary.endedAt = match.endedAt
    return summary
}

export const viewFor = (room: IStoredRoom, playerId: string, now: Date): IRoomView => {
    const me = playerOf(room, playerId)
    const players: IRoomPlayer[] = room.players.map(p => ({ seat: p.seat, name: p.name, host: p.host, removed: p.removed }))
    const last = room.matches[room.matches.length - 1]
    const view: IRoomView = {
        token: room.token,
        status: room.status,
        now: now.toISOString(),
        me: players.find(p => p.seat === me.seat) as IRoomPlayer,
        players,
        history: [...room.matches].reverse().map(m => summaryOfMatch(room, m))
    }
    if (room.code) view.code = room.code
    if (last) view.match = matchView(room, last, me)
    if (room.lastConfig) view.lastConfig = room.lastConfig
    return view
}

export const summaryOf = (room: IStoredRoom): IRoomSummary => {
    const summary: IRoomSummary = {
        token: room.token,
        status: room.status,
        hostName: room.players.find(p => p.host)?.name ?? '',
        players: active(room).length,
        matches: room.matches.length,
        playing: playingMatch(room) !== undefined,
        createdAt: room.createdAt,
        lastActivityAt: room.lastActivityAt
    }
    if (room.code) summary.code = room.code
    return summary
}
