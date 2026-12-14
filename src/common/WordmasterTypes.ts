import { IExtensionScope, IInstanceMessage, scopeAllows } from '@kwirthmagnify/kwirth-common'

/*
    Wordmaster's shared contract: the back, the public mobile SPA (src/public), the Kwirth console (src/front) and the
    tests all read it from here. Types validated on 2026-12-12 (docs/plan/PLAN.md, "Tipos nuevos de F0–F2").
*/

export const WORD_LENGTH = 5
export const MAX_ATTEMPTS = 6

// The channel's own router, mounted by the core with no authentication at <root>/channel/wordmaster (PRD D7).
export const WORDMASTER_ROUTER_ALIAS = 'wordmaster'
export const API_V1 = '/api/v1'
export const API_DOCS = '/docs'                 // under API_V1: Swagger UI, from the core's DCE
export const SWAGGER_UI_DCE = 'swagger-ui'      // the DCE's id (dces/swagger-ui): optional, the API works without it

// What one letter of a guess is worth (PRD §5).
export enum EHint {
    CORRECT = 'correct',
    PRESENT = 'present',
    ABSENT = 'absent'
}

// Why a guess is not taken. A rejected guess does not use an attempt (RF4).
export enum EGuessRejection {
    LENGTH = 'length',
    ALPHABET = 'alphabet',
    NOT_A_WORD = 'not-a-word'
}

// The public API's errors: the body of every 4xx/5xx it answers.
export enum EApiError {
    BAD_REQUEST = 'bad-request',        // 400
    FORBIDDEN = 'forbidden',            // 403: the solution of today or of the future (RF12)
    NOT_FOUND = 'not-found',            // 404
    DAY_OVER = 'day-over',              // 409: a guess for a day that is no longer today
    RATE_LIMITED = 'rate-limited',      // 429
    DISABLED = 'disabled',              // 503: the public game is switched off (RF18)
    NOT_READY = 'not-ready',            // 503: no word can be given to the day (no solutions, or no database)
    CONFLICT = 'conflict',              // 409 (F6): not now, in this state of the room (already started, not your turn…)
    LIMIT_REACHED = 'limit-reached'     // 429 (F6): a party limit of D22 (players per room, rooms per day, active rooms)
}

export interface IApiErrorBody {
    error: EApiError
    message: string
}

// GET /api/v1/today (RF10). Never the word.
export interface IToday {
    date: string                    // YYYY-MM-DD, in the configured time zone
    number: number                  // game #, counted from the start date
    length: number
    maxAttempts: number
}

/*
    POST /api/v1/guess (RF11). The back keeps no games (D6): the browser sends EVERY guess of its game, the new one
    last, and the back replays them. That is how it knows whether this is the 6th or the game was already won,
    without a session. 'date' ties the game to its day: once it is no longer today, 409 DAY_OVER.
*/
export interface IGuessRequest {
    date: string
    guesses: string[]
}

export interface IGuessResponse {
    accepted: boolean
    rejection?: EGuessRejection     // accepted = false
    hints?: EHint[]                 // of the last guess, when accepted
    over: boolean                   // won, or the last attempt used
    won: boolean
    solution?: IRevealedWord        // only when over (D4)
}

// A solution that may be shown: at the end of a game, or of a day already past (RF12).
export interface IRevealedWord {
    date: string
    number: number
    word: string                    // normalized (D3)
    display: string                 // as written, accents included (D15)
    raeUrl: string
}

// ── F6: party rooms and matches (PRD §11; F6b, types validated 2026-12-13) ────────────────────────

export const ROOMS = '/rooms'                   // under API_V1
export const PLAYER_HEADER = 'x-wordmaster-player'  // the player's id; the SSE stream takes it as ?player=

/*
    The ways a round is played and scored. A match plays the rounds of each one its host chose, in this order. Every
    round is live: it ends when everybody finished or its time is over. Points by place (1st = N, 2nd = N-1…; N = the
    players of the round), a failure 0, ties share the place; BASE and PROPOSED give N to every winner.
*/
export enum EPartyMode {
    BASE = 'base',                  // fixed: N to everyone who wins in time
    FEWEST = 'fewest',              // places by tries
    FASTEST = 'fastest',            // places by time only; the round waits for everybody
    SHRINKING = 'shrinking',        // places by tries; its rounds with 6..2 tries, the ones the host chose
    PROPOSED = 'proposed'           // BASE with a player's word (checked, no suggestions): N to everyone who wins
}

export enum ERoomStatus {
    OPEN = 'open',                  // players join; matches are played
    CLOSED = 'closed'               // by the host, the console, or a day with no match
}

export enum EMatchStatus {
    PLAYING = 'playing',
    FINISHED = 'finished',
    CANCELLED = 'cancelled'         // the host, the console, or the room closing stopped it
}

export enum ERoundStatus {
    WAITING = 'waiting',            // not its turn yet
    PROPOSING = 'proposing',        // PROPOSED: its proposer has until 'deadline' to give a word
    PLAYING = 'playing',            // open until 'deadline'
    CLOSED = 'closed',              // played: its points are given
    SKIPPED = 'skipped'             // its proposer gave no word in time (D19)
}

// How a player stands in a round, as everybody sees it (never their letters).
export enum EPlayState {
    SITTING_OUT = 'sitting-out',    // the proposer, or who missed the turn before (D19, D21)
    NOT_STARTED = 'not-started',
    PLAYING = 'playing',
    WON = 'won',
    LOST = 'lost'                   // out of tries, or the round closed before they won
}

// POST /rooms (RF20): the room only; its matches are set up later
export interface ICreateRoomRequest {
    name: string                    // the host's visible name
}

/*
    POST /rooms/:token/matches (the host): set up and launched at once, then played to the end. The rounds go in
    blocks, one per mode, in the enum's order; 1..50 rounds in all.
*/
export interface IMatchConfig {
    // rounds of each mode but SHRINKING, played in blocks in the enum's order; 0 leaves it out
    rounds: Record<EPartyMode, number>      // SHRINKING ignored
    // SHRINKING: the tries of each of its rounds, from {6,5,4,3,2}, none twice, played from more to fewer
    shrinking: number[]
    playSeconds?: number            // each round's max time: 180 by default
    proposeSeconds?: number         // PROPOSED rounds: 60 by default
    pauseSeconds?: number           // the standings between rounds: 10 by default
}

// POST /rooms/join (RF21): 'room' is the token or the short code (P4 b).
export interface IJoinRoomRequest {
    room: string
    name: string
}

// What create and join answer: the player's id, to keep in localStorage (RF22), and the room.
export interface IRoomEntry {
    playerId: string
    room: IRoomView
}

// The room as ONE player sees it: never another player's id, never a word before its time (D26).
export interface IRoomView {
    token: string
    code?: string                   // while OPEN
    status: ERoomStatus
    now: string                     // the server's clock (ISO), for the countdowns
    me: IRoomPlayer
    players: IRoomPlayer[]          // by seat
    match?: IMatchView              // the one playing, or the last one played
    lastConfig?: IMatchConfig       // to launch the next one as it was
    history: IMatchSummary[]        // the room's matches, newest first
}

export interface IRoomPlayer {
    seat: number                    // the public id of a player in the room
    name: string
    host: boolean
    removed: boolean
}

export interface IMatchView {
    number: number                  // 1.. within the room
    status: EMatchStatus
    config: IMatchConfig            // with the defaults filled in
    seats: number[]                 // who plays it: who was in the room at launch
    rounds: IRoundView[]
    standings: IStanding[]          // by points, high first
    nextRoundAt?: string            // during the pause after a round
}

export interface IStanding {
    seat: number
    points: number
    place: number                   // ties share it
}

export interface IMatchSummary {
    number: number
    status: EMatchStatus
    startedAt: string
    endedAt?: string
    winners: number[]               // seats with the most points
}

export interface IRoundView {
    number: number                  // 1..
    mode: EPartyMode
    maxAttempts: number             // 6, or 6..2 in SHRINKING
    proposerSeat?: number           // only in PROPOSED rounds
    status: ERoundStatus
    deadline?: string               // ISO: PROPOSING → for the word; PLAYING → when it closes
    word?: IRevealedPartyWord       // to its proposer; to a player who finished it; to all once closed
    results: IRoundResult[]         // one per player of the match
    mine?: IPartyGame               // the player's own game of this round
}

export interface IRevealedPartyWord {
    word: string
    display: string
    raeUrl: string
}

export interface IRoundResult {
    seat: number
    state: EPlayState
    attempts?: number               // once won
    ms?: number                     // once won, FASTEST: from the round's opening
    points?: number                 // once the round is closed
}

export interface IPartyGame {
    guesses: string[]
    hints: EHint[][]
    over: boolean
    won: boolean
}

// POST /rooms/:token/rounds/:n/guess (a round of the match playing)
export interface IPartyGuessReply {
    accepted: boolean
    rejection?: EGuessRejection
    room: IRoomView
}

// The console's list (RF27).
export interface IRoomSummary {
    token: string
    code?: string
    status: ERoomStatus
    hostName: string
    players: number
    matches: number
    playing: boolean                // a match is on now
    createdAt: string
    lastActivityAt: string
}

export const DEFAULT_PARTY_MAX_PLAYERS = 20
export const DEFAULT_PARTY_ROOMS_PER_CLIENT_PER_DAY = 3
export const DEFAULT_PARTY_MAX_ACTIVE_ROOMS = 50
export const DEFAULT_PARTY_RETENTION_DAYS = 30

// The settings (RF18): one row in Postgres.
export interface IWordmasterSettings {
    timeZone: string                // IANA
    startDate: string               // YYYY-MM-DD of game #1
    pageTitle: string
    publicEnabled: boolean
    rateLimitPerMinute: number      // per client IP (RF14)
    dleCheckEnabled: boolean        // F5: check the solutions against the DLE in the background
    partyEnabled: boolean           // F6: rooms may be created (the public switch closes them too)
    partyMaxPlayers: number         // F6, D22: players per room
    partyRoomsPerClientPerDay: number   // F6, D22: rooms one client (IP) may create a day
    partyMaxActiveRooms: number     // F6, D22: rooms open at the same time
    partyRetentionDays: number      // F6, D24: a closed room is deleted after these days
}

/*
    F5 — what the DLE says of a solution (PENDING VALIDATION, see docs/plan/PLAN.md "Tipos nuevos de F5").
    A day is never given a MISSING word; VERIFIED words are drawn first; PENDING and UNKNOWN are drawn when no
    VERIFIED is left, so that the game never stops because the DLE cannot be reached (P5).
*/
export enum EDleStatus {
    PENDING = 'pending',            // not checked yet
    VERIFIED = 'verified',          // the DLE has an entry for it
    MISSING = 'missing',            // the DLE says it is not in the dictionary
    UNKNOWN = 'unknown'             // the DLE could not be asked (blocked, error): checked again on demand
}

// The state of the background checker, for the console.
export interface IDleState {
    counts: Record<EDleStatus, number>      // solutions only
    running: boolean
    lastError?: string                      // why it paused (e.g. HTTP 403 from the DLE)
}

// A dictionary word (RF15).
export interface IWordmasterWord {
    word: string
    display: string
    isSolution: boolean
    dleStatus?: EDleStatus          // as stored; absent in a word on its way in (an import)
}

// One day of the calendar (RF16, D5).
export interface ICalendarDay {
    date: string
    number: number
    word: string
    display: string
    pinned: boolean                 // set by an admin, not drawn
}

// The anonymous counters of one day (RF17, D6).
export interface IDailyStats {
    date: string
    started: number                 // first guess accepted
    finished: number                // won, or the last attempt used
    won: number
    distribution: number[]          // [i] = games won in i+1 attempts; MAX_ATTEMPTS long
}

// The console's scopes, as IRIA Demo's: VIEW looks, ADMIN changes. Kwirth's global 'admin' is above both.
export enum EWordmasterScope {
    VIEW = 'wordmaster$view',
    ADMIN = 'wordmaster$admin'
}

export const WORDMASTER_SCOPES: IExtensionScope[] = [
    { scope: EWordmasterScope.VIEW, label: 'Wordmaster · View', description: 'See the dictionary, the calendar and the statistics' },
    { scope: EWordmasterScope.ADMIN, label: 'Wordmaster · Admin', description: 'Change the dictionary, the calendar and the settings' }
]

// Ladder: a higher scope grants the lower ones; Kwirth's global 'admin' is a superuser at the top.
export const WORDMASTER_SCOPE_LADDER: string[] = ['', EWordmasterScope.VIEW, EWordmasterScope.ADMIN, 'admin']

// Whether any resource of the accessKey carries a scope at or above the required one: common's rule (scopeAllows).
export const hasWordmasterScope = (resources: string | undefined, required: EWordmasterScope): boolean =>
    scopeAllows(resources ?? '', required, (scope) => WORDMASTER_SCOPE_LADDER.indexOf(scope))

// ── The console's channel messages (F4, validated 2026-12-12) ─────────────────────────────────────────

export const WORDMASTER_REQUEST = 'wordmastermessage'
export const WORDMASTER_RESPONSE = 'wordmastermessageresponse'

export enum EWordmasterCommand {
    OVERVIEW = 'overview',              // VIEW: counts, settings, today, canAdmin
    LIST_WORDS = 'listwords',           // VIEW: paged search
    IMPORT_WORDS = 'importwords',       // ADMIN: text, one word per line, as solutions or as valid guesses
    SET_SOLUTION = 'setsolution',       // ADMIN: mark or unmark a word as a solution
    DELETE_WORD = 'deleteword',         // ADMIN: not while it is (or will be) some day's word
    EXPORT_WORDS = 'exportwords',       // VIEW: text to download
    GET_CALENDAR = 'getcalendar',       // VIEW: the past and the next 30 days
    PIN_DAY = 'pinday',                 // ADMIN: fix the word of a future day (it must be a solution)
    GET_STATS = 'getstats',             // VIEW: the counters per day of a range
    GET_SETTINGS = 'getsettings',       // VIEW
    SET_SETTINGS = 'setsettings',       // ADMIN
    LOAD_RLA_ES = 'loadrlaes',          // ADMIN (F5): import the bundled RLA-ES lists
    LOAD_WIKTIONARY = 'loadwiktionary', // ADMIN: import the bundled Wiktionary list, as valid guesses only
    GET_DLE = 'getdle',                 // VIEW (F5): the checker's state
    CHECK_DLE = 'checkdle',             // ADMIN (F5): requeue the UNKNOWN words and (re)start the checker
    LIST_ROOMS = 'listrooms',           // VIEW (F6): the rooms, the open ones first
    CLOSE_ROOM = 'closeroom'            // ADMIN (F6): its match, if any, is cancelled
}

export enum EWordmasterMessageSubtype {
    OVERVIEW = 'overview',
    WORDS = 'words',
    IMPORT = 'import',
    EXPORT = 'export',
    CALENDAR = 'calendar',
    STATS = 'stats',
    SETTINGS = 'settings',
    DLE = 'dle',
    ROOMS = 'rooms'
}

export interface IWordmasterRequest extends IInstanceMessage {
    msgtype: typeof WORDMASTER_REQUEST
    command: EWordmasterCommand
    accessKey: string                   // mandatory: without it the core drops the command silently
    search?: string                     // LIST_WORDS
    offset?: number                     // LIST_WORDS
    limit?: number                      // LIST_WORDS
    solutionsOnly?: boolean             // LIST_WORDS, EXPORT_WORDS
    text?: string                       // IMPORT_WORDS
    asSolutions?: boolean               // IMPORT_WORDS, SET_SOLUTION
    word?: string                       // SET_SOLUTION, DELETE_WORD, PIN_DAY
    date?: string                       // PIN_DAY
    from?: string                       // GET_STATS
    to?: string                         // GET_STATS
    settings?: IWordmasterSettings      // SET_SETTINGS
    token?: string                      // CLOSE_ROOM
}

export interface IWordmasterResponse extends IInstanceMessage {
    msgtype: typeof WORDMASTER_RESPONSE
    subtype: EWordmasterMessageSubtype
    canAdmin?: boolean                  // to paint the buttons; the back checks it again on every command
    words?: IWordmasterWord[]           // WORDS
    total?: number                      // WORDS: the whole search
    counts?: { words: number, solutions: number }   // OVERVIEW
    today?: string                      // OVERVIEW, CALENDAR: today in the game's time zone
    importResult?: IImportResult        // IMPORT
    exportText?: string                 // EXPORT
    calendar?: ICalendarDay[]           // CALENDAR
    stats?: IDailyStats[]               // STATS: one element per day of the range, the days at zero included
    settings?: IWordmasterSettings      // SETTINGS, OVERVIEW
    dle?: IDleState                     // DLE, OVERVIEW
    rooms?: IRoomSummary[]              // ROOMS
}

// What an import did (RF15).
export interface IImportResult {
    received: number                    // non-empty lines
    imported: number                    // new or updated
    rejected: string[]                  // lines that are not a 5-letter word of the alphabet
}

export const DEFAULT_TIME_ZONE = 'Europe/Madrid'
export const DEFAULT_PAGE_TITLE = 'Wordmaster'
export const DEFAULT_RATE_LIMIT_PER_MINUTE = 60

// The channel's instance carries nothing yet: the console's commands arrive in F4.
export interface IWordmasterInstanceConfig {
}
