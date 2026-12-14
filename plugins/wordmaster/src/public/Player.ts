import { EHint, MAX_ATTEMPTS } from '../common/WordmasterTypes'
import { addDays } from '../common/Days'
import { IPlayerStats, IStoredGame, TRoomSeats } from './Types'

/*
    What the SPA keeps of the player, in their own browser (D6): today's game and their statistics. The rules are
    pure functions (tested); only load/save touch localStorage.
*/

const GAME_KEY = 'wordmaster.game'
const STATS_KEY = 'wordmaster.stats'

export const emptyStats = (): IPlayerStats => ({
    played: 0,
    won: 0,
    currentStreak: 0,
    maxStreak: 0,
    distribution: new Array(MAX_ATTEMPTS).fill(0)
})

export const newGame = (date: string, number: number): IStoredGame =>
    ({ date, number, guesses: [], hints: [], over: false, won: false })

/*
    A finished game into the statistics. The same day never counts twice (a reload, two tabs). The streak goes on
    only when the day before was won; a day skipped breaks it as a loss does.
*/
export const withFinishedGame = (stats: IPlayerStats, game: IStoredGame): IPlayerStats => {
    if (!game.over || stats.lastFinishedDate === game.date) return stats
    const next: IPlayerStats = { ...stats, distribution: [...stats.distribution], played: stats.played + 1, lastFinishedDate: game.date }
    if (game.won) {
        next.won = stats.won + 1
        next.distribution[game.guesses.length - 1] = (next.distribution[game.guesses.length - 1] ?? 0) + 1
        next.currentStreak = stats.lastWonDate === addDays(game.date, -1) ? stats.currentStreak + 1 : 1
        next.maxStreak = Math.max(stats.maxStreak, next.currentStreak)
        next.lastWonDate = game.date
    }
    else {
        next.currentStreak = 0
    }
    return next
}

const EMOJI: Record<EHint, string> = { [EHint.CORRECT]: '🟩', [EHint.PRESENT]: '🟨', [EHint.ABSENT]: '⬛' }

// RF8: the result without a single letter, to paste anywhere.
export const shareText = (game: IStoredGame, url: string): string => {
    const score = game.won ? String(game.guesses.length) : 'X'
    const grid = game.hints.map(row => row.map(h => EMOJI[h]).join('')).join('\n')
    return `Wordmaster #${game.number} ${score}/${MAX_ATTEMPTS}\n\n${grid}\n\n${url}`
}

// ── localStorage ──────────────────────────────────────────────────────────────────────────────────
// A browser that refuses storage (private mode in some, quota) still plays: the game is just not remembered.

const read = <T>(key: string): T | undefined => {
    try {
        const text = window.localStorage.getItem(key)
        return text ? JSON.parse(text) as T : undefined
    }
    catch {
        return undefined
    }
}

const write = (key: string, value: unknown): void => {
    try {
        window.localStorage.setItem(key, JSON.stringify(value))
    }
    catch {
        // nothing to do: see above
    }
}

// Today's game if it is the one saved; a game of another day is gone.
export const loadGame = (date: string, number: number): IStoredGame => {
    const saved = read<IStoredGame>(GAME_KEY)
    return saved && saved.date === date && Array.isArray(saved.guesses) ? saved : newGame(date, number)
}

export const saveGame = (game: IStoredGame): void => write(GAME_KEY, game)

export const loadStats = (): IPlayerStats => ({ ...emptyStats(), ...(read<IPlayerStats>(STATS_KEY) ?? {}) })

export const saveStats = (stats: IPlayerStats): void => write(STATS_KEY, stats)

// ── F6: the rooms of this browser (RF22) ──────────────────────────────────────────────────────────

const SEATS_KEY = 'wordmaster.rooms'
const ROOM_KEY = 'wordmaster.room'
const NAME_KEY = 'wordmaster.name'

export const loadSeats = (): TRoomSeats => read<TRoomSeats>(SEATS_KEY) ?? {}

// The room shown in #/room, and the player's id in it.
export const currentSeat = (): { token: string, playerId: string } | undefined => {
    const token = read<string>(ROOM_KEY)
    const playerId = token ? loadSeats()[token] : undefined
    return token && playerId ? { token, playerId } : undefined
}

export const enterRoom = (token: string, playerId: string): void => {
    write(SEATS_KEY, { ...loadSeats(), [token]: playerId })
    write(ROOM_KEY, token)
}

// Another of this browser's rooms becomes the one shown in #/room.
export const selectRoom = (token: string): void => {
    if (loadSeats()[token]) write(ROOM_KEY, token)
}

export const forgetRoom = (token: string): void => {
    const seats = loadSeats()
    delete seats[token]
    write(SEATS_KEY, seats)
    if (read<string>(ROOM_KEY) === token) write(ROOM_KEY, '')
}

export const loadName = (): string => read<string>(NAME_KEY) ?? ''

export const saveName = (name: string): void => write(NAME_KEY, name)
