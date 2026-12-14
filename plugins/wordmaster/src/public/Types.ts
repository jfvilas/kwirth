import { EHint, IRevealedWord } from '../common/WordmasterTypes'

/*
    The SPA's own types (validated 2026-12-12, PLAN "Tipos nuevos de F3–F4"). They live only in the browser, in
    localStorage: they never travel.
*/

// The game of a day, saved: reloading leaves it as it was (RF6).
export interface IStoredGame {
    date: string
    number: number
    guesses: string[]               // the accepted ones only, normalized
    hints: EHint[][]                // [i] = the hints of guesses[i]
    over: boolean
    won: boolean
    solution?: IRevealedWord        // once over
}

// The player's statistics (RF7).
export interface IPlayerStats {
    played: number
    won: number
    currentStreak: number
    maxStreak: number
    distribution: number[]          // [i] = won in i+1 attempts
    lastFinishedDate?: string       // so that the same day is never counted twice
    lastWonDate?: string            // the streak goes on when the day before was won
}

// The SPA's screens: a hash router, so that the party mode (F6) adds its own.
export enum ESpaScreen {
    LANDING = 'landing',
    GAME = 'game',
    STATS = 'stats',
    HELP = 'help',
    PARTY = 'party',                // F6: create a room, or join one (#/party)
    ROOM = 'room'                   // F6: the room (#/room)
}

// F6: the rooms this browser is in: token → the player's id (RF22). PENDING VALIDATION (PLAN "Tipos nuevos de F6").
export type TRoomSeats = Record<string, string>
