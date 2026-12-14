import { randomInt, randomUUID } from 'crypto'
import {
    EApiError, EGuessRejection, IApiErrorBody, ICreateRoomRequest, IJoinRoomRequest, IPartyGuessReply, IRoomEntry,
    IRoomView, IWordmasterSettings, WORD_LENGTH
} from '../../common/WordmasterTypes'
import { normalizeWord } from '../../common/Engine'
import { currentSettings } from '../api/Answers'
import { drawPartyWords, getWord, knownWords } from '../db/WordRepository'
import {
    codeInUse, countActiveRooms, deleteClosedBefore, dueRooms, insertRoom, readRoom, tokenOfCode, withRoom
} from '../db/RoomRepository'
import {
    IStoredRoom, RoomError, advance, cancelMatch, closeByHost, drawnRounds, guessWord, joinRoom, launchMatch,
    leaveRoom, matchConfig, newRoom, playerOf, proposeWord, removePlayer, viewFor, wordsPlayed
} from './RoomEngine'

/*
    F6 — the party API's answers (PRD §11), apart from express as Answers.ts: each returns the HTTP status and the
    JSON body. Every change goes through the room's lock (withRoom) and is then pushed to the room's live streams.
*/

export interface IReply<T> {
    status: number
    body: T | IApiErrorBody
}

const fail = <T>(status: number, error: EApiError, message: string): IReply<T> => ({ status, body: { error, message } })

// P4 b: a short code to type on a phone, of letters that are not mistaken for others (no I, no O).
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const CODE_LENGTH = 6
const newCode = (): string => Array.from({ length: CODE_LENGTH }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('')

export const shuffle = <T>(items: T[]): T[] => {
    const out = [...items]
    for (let i = out.length - 1; i > 0; i--) {
        const j = randomInt(i + 1)
        const swap = out[i]
        out[i] = out[j]
        out[j] = swap
    }
    return out
}

/*
    D22: rooms created per client and day, in memory (the client is the rate limit's: the real IP behind the
    proxy). Kept in memory so that no IP is ever stored; a restart forgets, as the rate limit does.
*/
const createdToday = new Map<string, number>()
let createdDay = ''
const countCreation = (client: string, now: Date, limit: number): boolean => {
    const day = now.toISOString().slice(0, 10)
    if (day !== createdDay) {
        createdToday.clear()
        createdDay = day
    }
    const count = createdToday.get(client) ?? 0
    if (count >= limit) return false
    createdToday.set(client, count + 1)
    return true
}

// Tests: a new day for the creation counter.
export const forgetCreations = (): void => {
    createdToday.clear()
    createdDay = ''
}

// ── Live streams (D25) ────────────────────────────────────────────────────────────────────────────

interface ISubscriber {
    playerId: string
    send: (view: IRoomView) => void
}

// One per process, across hot reloads: the streams opened by the old code keep receiving.
const HUB_KEY = Symbol.for('wordmaster.roomHub')
type TGlobalWithHub = typeof globalThis & { [HUB_KEY]?: Map<string, Set<ISubscriber>> }
const hub = (): Map<string, Set<ISubscriber>> => {
    const g = globalThis as TGlobalWithHub
    if (!g[HUB_KEY]) g[HUB_KEY] = new Map()
    return g[HUB_KEY] as Map<string, Set<ISubscriber>>
}

export const subscribe = (token: string, subscriber: ISubscriber): (() => void) => {
    const subscribers = hub().get(token) ?? new Set<ISubscriber>()
    subscribers.add(subscriber)
    hub().set(token, subscribers)
    return () => {
        subscribers.delete(subscriber)
        if (subscribers.size === 0) hub().delete(token)
    }
}

export const publish = (room: IStoredRoom, now: Date): void => {
    for (const subscriber of hub().get(room.token) ?? []) {
        try {
            subscriber.send(viewFor(room, subscriber.playerId, now))
        }
        catch {
            // a player no longer in the room (removed in the lobby): their stream says nothing more
        }
    }
}

// ── Guards ────────────────────────────────────────────────────────────────────────────────────────

/*
    Every answer goes through here: the switches (RF18 and the party's), the database, the engine's refusals. A
    failure of the database is a 503 for the player, its detail goes to the log.
*/
const guarded = async <T>(log: (text: string) => void, answer: (settings: IWordmasterSettings) => Promise<IReply<T>>, now: Date): Promise<IReply<T>> => {
    try {
        const settings = await currentSettings(now)
        if (!settings.publicEnabled || !settings.partyEnabled) return fail(503, EApiError.DISABLED, 'Party rooms are closed for now')
        return await answer(settings)
    }
    catch (err) {
        if (err instanceof RoomError) return fail(err.status, err.error, err.message)
        log(`[wordmaster] party: ${err instanceof Error ? err.message : String(err)}`)
        return fail(503, EApiError.NOT_READY, 'Wordmaster is not ready: try again in a moment')
    }
}

const noRoom = <T>(): IReply<T> => fail(404, EApiError.NOT_FOUND, 'There is no such room')

// A change of a room by one of its players: under its lock, pushed to the streams, answered with their view.
const change = async <R>(token: string, now: Date, apply: (room: IStoredRoom) => void, answer: (room: IStoredRoom) => R): Promise<IReply<R>> => {
    const done = await withRoom(token, room => {
        const before = JSON.stringify(room)
        apply(room)
        return [JSON.stringify(room) !== before, undefined]
    })
    if (!done) return noRoom()
    if (done.changed) publish(done.room, now)
    return { status: 200, body: answer(done.room) }
}

// The usual answer of a change: the room as the player sees it now.
const changeAndView = (token: string, playerId: string, now: Date, apply: (room: IStoredRoom) => void): Promise<IReply<IRoomView>> =>
    change(token, now, apply, room => viewFor(room, playerId, now))

const isPlayerId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value)
const isToken = (value: string): boolean => isPlayerId(value)

// ── Answers ───────────────────────────────────────────────────────────────────────────────────────

// RF20: anybody, within the limits of D22.
export const answerCreate = (log: (text: string) => void, body: unknown, client: string, now: Date = new Date()): Promise<IReply<IRoomEntry>> =>
    guarded(log, async (settings) => {
        const request = (body ?? {}) as ICreateRoomRequest
        if ((await countActiveRooms()) >= settings.partyMaxActiveRooms) return fail(429, EApiError.LIMIT_REACHED, 'There are too many rooms right now: try again later')
        const playerId = randomUUID()
        let code = newCode()
        for (let i = 0; i < 5 && await codeInUse(code); i++) code = newCode()
        // validated before it counts against the client's rooms of the day
        const room = newRoom(randomUUID(), code, playerId, request, now)
        if (!countCreation(client, now, settings.partyRoomsPerClientPerDay)) return fail(429, EApiError.LIMIT_REACHED, `You have created ${settings.partyRoomsPerClientPerDay} rooms today: that is the limit`)
        await insertRoom(room)
        return { status: 201, body: { playerId, room: viewFor(room, playerId, now) } }
    }, now)

// RF21: by the token or by the short code, while the room is open.
export const answerJoin = (log: (text: string) => void, body: unknown, now: Date = new Date()): Promise<IReply<IRoomEntry>> =>
    guarded(log, async (settings) => {
        const request = (body ?? {}) as IJoinRoomRequest
        const key = typeof request.room === 'string' ? request.room.trim() : ''
        const token = isToken(key) ? key.toLowerCase() : await tokenOfCode(key.toUpperCase())
        if (!token) return noRoom()
        const playerId = randomUUID()
        const done = await withRoom(token, room => {
            advance(room, now)
            joinRoom(room, playerId, request.name, settings.partyMaxPlayers, now)
            return [true, undefined]
        })
        if (!done) return noRoom()
        publish(done.room, now)
        return { status: 201, body: { playerId, room: viewFor(done.room, playerId, now) } }
    }, now)

// The player's id, from the header (or the stream's query): a malformed one is nobody.
const withPlayer = <T>(log: (text: string) => void, token: string, playerId: unknown, now: Date, answer: (id: string) => Promise<IReply<T>>): Promise<IReply<T>> =>
    guarded(log, async () => {
        if (!isToken(token)) return noRoom()
        if (!isPlayerId(playerId)) return fail(403, EApiError.FORBIDDEN, 'You are not in this room')
        return answer(playerId)
    }, now)

export const answerRoom = (log: (text: string) => void, token: string, playerId: unknown, now: Date = new Date()): Promise<IReply<IRoomView>> =>
    withPlayer(log, token, playerId, now, async id => {
        const room = await readRoom(token)
        if (!room) return noRoom()
        return { status: 200, body: viewFor(room, id, now) }
    })

/*
    F6b: the host sets up a match and launches it. The platform's words are drawn first (outside the room's lock: a
    slow query never holds the room), leaving out the room's words already played; the engine refuses if they are
    not enough.
*/
export const answerLaunch = (log: (text: string) => void, token: string, playerId: unknown, body: unknown, now: Date = new Date()): Promise<IReply<IRoomView>> =>
    withPlayer(log, token, playerId, now, async id => {
        const config = matchConfig(body)
        const room = await readRoom(token)
        if (!room) return noRoom()
        const words = await drawPartyWords(drawnRounds(config), wordsPlayed(room))
        return changeAndView(token, id, now, r => { launchMatch(r, id, config, words, now, shuffle) })
    })

export const answerCancelMatch = (log: (text: string) => void, token: string, playerId: unknown, now: Date = new Date()): Promise<IReply<IRoomView>> =>
    withPlayer(log, token, playerId, now, id => changeAndView(token, id, now, room => cancelMatch(room, id, now)))

// RF23: a valid guess of 5 letters (D19), kept as the dictionary writes it (the RAE link).
export const answerPropose = (log: (text: string) => void, token: string, playerId: unknown, body: unknown, now: Date = new Date()): Promise<IReply<IRoomView>> =>
    withPlayer(log, token, playerId, now, async id => {
        const raw = (body as { word?: unknown } | undefined)?.word
        const word = typeof raw === 'string' ? normalizeWord(raw) : undefined
        if (!word || word.length !== WORD_LENGTH) return fail(400, EApiError.BAD_REQUEST, `A word of ${WORD_LENGTH} letters`)
        const known = await getWord(word)
        if (!known) return fail(400, EApiError.BAD_REQUEST, `'${raw}' is not in the word list`)
        return changeAndView(token, id, now, room => proposeWord(room, id, { word, display: known.display }, now))
    })

// A guess that is not a word does not use a try (RF4): answered with the room as it was.
export const answerPartyGuess = (log: (text: string) => void, token: string, playerId: unknown, round: number, body: unknown, now: Date = new Date()): Promise<IReply<IPartyGuessReply>> =>
    withPlayer(log, token, playerId, now, async id => {
        const raw = (body as { guess?: unknown } | undefined)?.guess
        const text = typeof raw === 'string' ? raw.trim() : ''
        const word = normalizeWord(text)
        let rejection: EGuessRejection | undefined
        if (!word) rejection = EGuessRejection.ALPHABET
        else if (word.length !== WORD_LENGTH) rejection = EGuessRejection.LENGTH
        else if (!(await knownWords([word])).has(word)) rejection = EGuessRejection.NOT_A_WORD
        if (rejection) {
            const room = await readRoom(token)
            if (!room) return noRoom()
            playerOf(room, id)
            return { status: 200, body: { accepted: false, rejection, room: viewFor(room, id, now) } }
        }
        return change(token, now, room => { guessWord(room, id, round, word as string, now) },
            (room): IPartyGuessReply => ({ accepted: true, room: viewFor(room, id, now) }))
    })

// RF26
export const answerRemove = (log: (text: string) => void, token: string, playerId: unknown, body: unknown, now: Date = new Date()): Promise<IReply<IRoomView>> =>
    withPlayer(log, token, playerId, now, async id => {
        const seat = (body as { seat?: unknown } | undefined)?.seat
        if (typeof seat !== 'number' || !Number.isInteger(seat)) return fail(400, EApiError.BAD_REQUEST, 'Which seat?')
        return changeAndView(token, id, now, room => removePlayer(room, id, seat, now))
    })

// A guest leaves (the host closes instead).
export const answerLeave = (log: (text: string) => void, token: string, playerId: unknown, now: Date = new Date()): Promise<IReply<IRoomView>> =>
    withPlayer(log, token, playerId, now, id => changeAndView(token, id, now, room => leaveRoom(room, id, now)))

export const answerClose =(log: (text: string) => void, token: string, playerId: unknown, now: Date = new Date()): Promise<IReply<IRoomView>> =>
    withPlayer(log, token, playerId, now, id => changeAndView(token, id, now, room => closeByHost(room, id, now)))

// D25: whether the stream may be opened, and the first view it sends.
export const streamStart = async (token: string, playerId: unknown, now: Date = new Date()): Promise<IRoomView | undefined> => {
    if (!isToken(token) || !isPlayerId(playerId)) return undefined
    const room = await readRoom(token)
    if (!room || !room.players.some(p => p.id === playerId)) return undefined
    return viewFor(room, playerId, now)
}

// ── The clock (D19, D20) and the retention (D24) ──────────────────────────────────────────────────

const TICK_MS = 1000
const SWEEP_MS = 3600_000

// One step of the clock: every room with a deadline passed is advanced and pushed. How many changed.
export const tickRooms = async (now: Date = new Date()): Promise<number> => {
    let changed = 0
    for (const token of await dueRooms(now)) {
        const done = await withRoom(token, room => [advance(room, now), undefined])
        if (done?.changed) {
            changed++
            publish(done.room, now)
        }
    }
    return changed
}

export const sweepRooms = async (now: Date = new Date()): Promise<number> => {
    const settings = await currentSettings(now)
    return deleteClosedBefore(new Date(now.getTime() - settings.partyRetentionDays * 86400_000))
}

class RoomTicker {
    private timer: ReturnType<typeof setInterval> | undefined
    private busy = false
    private lastSweep = 0

    start = (log: (text: string) => void): void => {
        if (this.timer) return
        this.timer = setInterval(() => {
            if (this.busy) return
            this.busy = true
            const now = new Date()
            const sweep = now.getTime() - this.lastSweep >= SWEEP_MS
            void (async () => {
                try {
                    await tickRooms(now)
                    if (sweep) {
                        this.lastSweep = now.getTime()
                        const gone = await sweepRooms(now)
                        if (gone) log(`[wordmaster] party: ${gone} closed rooms deleted (retention)`)
                    }
                }
                catch {
                    // no database yet: the next tick tries again
                }
                finally {
                    this.busy = false
                }
            })()
        }, TICK_MS)
    }

    stop = (): void => {
        if (this.timer) clearInterval(this.timer)
        this.timer = undefined
    }
}

// One per process: a hot reload stops the old one and starts the new code's.
const TICKER_KEY = Symbol.for('wordmaster.roomTicker')
type TGlobalWithTicker = typeof globalThis & { [TICKER_KEY]?: RoomTicker }

export const replaceRoomTicker = (log: (text: string) => void): void => {
    const g = globalThis as TGlobalWithTicker
    g[TICKER_KEY]?.stop()
    g[TICKER_KEY] = new RoomTicker()
    g[TICKER_KEY]?.start(log)
}

export const stopRoomTicker = (): void => {
    (globalThis as TGlobalWithTicker)[TICKER_KEY]?.stop()
}
