import {
    EApiError, EMatchStatus, EPartyMode, EPlayState, ERoomStatus, ERoundStatus, IApiErrorBody, IMatchConfig, IMatchView,
    IPartyGuessReply, IRoomEntry, IRoomView, IRoundView, IStanding, MAX_ATTEMPTS, WORD_LENGTH
} from '../common/WordmasterTypes'
import { normalizeWord } from '../common/Engine'
import { isError, partyCall, roomStream } from './Api'
import { currentSeat, enterRoom, forgetRoom, loadName, loadSeats, saveName, selectRoom } from './Player'
import {
    FLIP_MS, FLIP_STEP_MS, ICON_CLOSE, REJECTION_TEXT, button, el, emptyRow, eraseLetter, iconButton, paintBoardOf, paintKeyboardOf,
    rowComplete, shakeRow, toast, typeLetter
} from './Ui'

/*
    F6 — the party rooms in the SPA (PRD §11, F6b). Two screens: #/party (create a room, or join one with its code
    or token; ?room=<token> fills it) and #/room (the room, live by server-sent events, D25). In the room its host
    sets up a match (the rounds of each mode, in blocks) and launches it; it is played to the end with nothing else
    to set up; between rounds everybody sees the standings for a pause,
    then the next round starts by itself; at the end, the final standings, and the host may launch another.
    🔴 D26: the page never knows a round's word before the back sends it (to its proposer, or once finished).
*/

const MODE_LABEL: Record<EPartyMode, string> = {
    [EPartyMode.BASE]: 'Base',
    [EPartyMode.FEWEST]: 'Fewest tries',
    [EPartyMode.FASTEST]: 'Fastest',
    [EPartyMode.SHRINKING]: 'Shrinking',
    [EPartyMode.PROPOSED]: 'Your word'
}

const MODE_HELP: Record<EPartyMode, string> = {
    [EPartyMode.BASE]: 'Everybody who gets it in time scores the same.',
    [EPartyMode.FEWEST]: 'Fewer tries, more points.',
    [EPartyMode.FASTEST]: 'Sooner, more points: only the time counts.',
    [EPartyMode.SHRINKING]: 'Fewer tries, more points; mark the tries of each round, played from more to fewer.',
    [EPartyMode.PROPOSED]: 'In turns, a player writes the word for the others; who gets it in time scores the same.'
}

const STATE_LABEL: Record<EPlayState, string> = {
    [EPlayState.SITTING_OUT]: 'sits out',
    [EPlayState.NOT_STARTED]: 'not started',
    [EPlayState.PLAYING]: 'playing',
    [EPlayState.WON]: 'won',
    [EPlayState.LOST]: 'missed'
}

const DEFAULT_ROUNDS = 5
const MAX_ROUNDS = 50                       // in all, as the back (RoomEngine)
const SHRINKING_TRIES = [6, 5, 4, 3, 2]     // as the back (RoomEngine)
const MODES = Object.values(EPartyMode)

// The SPA's frame: its own header (back to the landing) is main.ts's.
type THeader = (title: string) => HTMLElement

// ── Module state: one room at a time ──────────────────────────────────────────────────────────────

let app: HTMLElement
let header: THeader
let seat: { token: string, playerId: string } | undefined
let room: IRoomView | undefined
let skew = 0                                // the server's clock minus this one
let stream: EventSource | undefined
let clock: ReturnType<typeof setInterval> | undefined
let typed = emptyRow()
let cursor = 0
let busy = false
let active = false
let draft: { round: number, word: string } | undefined     // the word being proposed, not sent yet
let setup: IMatchConfig | undefined         // the host's next match, as they set it up (outlives a repaint)
let heldUntil = 0                           // a finished row is turning: the room waits until then
let held: IRoomView | undefined
const board = el('div', 'board')
const keyboard = el('div', 'keyboard')

export const roomInUrl = (): string | undefined => new URLSearchParams(window.location.search).get('room') ?? undefined

const go = (hash: string): void => {
    if (window.location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'))
    else window.location.hash = hash
}

const failed = (reply: unknown): reply is IApiErrorBody => isError(reply)

const unreachable = (): void => toast('Wordmaster cannot be reached. Check your connection.', 3000)

// Leaving the room screen: the stream, the clock and the keyboard stop.
export const leaveParty = (): void => {
    active = false
    stream?.close()
    stream = undefined
    if (clock) clearInterval(clock)
    clock = undefined
    clearRow()
    draft = undefined
    setup = undefined
    busy = false
}

const nameOf = (seatNumber: number | undefined): string => room?.players.find(p => p.seat === seatNumber)?.name ?? `#${seatNumber}`

const shareUrl = (token: string): string => `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(token)}`

const copy = async (text: string, what: string): Promise<void> => {
    try {
        await navigator.clipboard.writeText(text)
        toast(`${what} copied`)
    }
    catch {
        toast(text, 6000)
    }
}

const shareLink = async (token: string): Promise<void> => {
    const url = shareUrl(token)
    try {
        if (navigator.share) {
            await navigator.share({ title: 'Wordmaster room', text: 'Join my Wordmaster room', url })
            return
        }
    }
    catch {
        return      // the user closed the share sheet
    }
    await copy(url, 'Link')
}

// ── #/party: create or join (RF20, RF21) ──────────────────────────────────────────────────────────

const field = (label: string, input: HTMLInputElement): HTMLElement => {
    const box = el('label', 'field')
    box.appendChild(el('span', undefined, label))
    box.appendChild(input)
    return box
}

const textInput = (value: string, placeholder: string, testId: string, maxLength: number): HTMLInputElement => {
    const input = el('input')
    input.type = 'text'
    input.value = value
    input.placeholder = placeholder
    input.maxLength = maxLength
    input.autocomplete = 'off'
    input.spellcheck = false
    input.dataset.testid = testId
    return input
}

const numberInput = (value: number | undefined, min: number, max: number, testId: string, onValue: (n: number | undefined) => void): HTMLInputElement => {
    const input = el('input')
    input.type = 'number'
    input.inputMode = 'numeric'
    input.min = String(min)
    input.max = String(max)
    input.value = value === undefined ? '' : String(value)
    input.dataset.testid = testId
    input.addEventListener('input', () => onValue(input.value === '' ? undefined : Number(input.value)))
    return input
}

const enter = (reply: IRoomEntry | IApiErrorBody): void => {
    if (failed(reply)) {
        toast(reply.message, 3500)
        return
    }
    enterRoom(reply.room.token, reply.playerId)
    go('#/room')
}

/*
    A card: the open rooms this browser has a seat in (created or joined), to go back to any of them. Each one is read
    from the back; one that is gone, or that took the player out, is forgotten; a closed one is not listed. Hidden
    while there is none.
*/
const myRooms = (): HTMLElement => {
    const card = el('section', 'round-card my-rooms')
    card.dataset.testid = 'party-my-rooms'
    card.hidden = true
    const list = el('ul', 'players')
    card.append(el('h3', undefined, 'Your rooms'), list)
    const seats = loadSeats()
    const tokens = Object.keys(seats)
    void Promise.all(tokens.map(token => partyCall<IRoomView>('GET', `/${token}`, undefined, seats[token]).catch(() => undefined))).then(replies => {
        replies.forEach((reply, i) => {
            if (!reply) return
            if (failed(reply)) {
                if (reply.error === EApiError.NOT_FOUND || reply.error === EApiError.FORBIDDEN) forgetRoom(tokens[i])
                return
            }
            if (reply.status !== ERoomStatus.OPEN || reply.me.removed) return
            const item = el('li')
            item.dataset.testid = `party-my-room-${reply.token}`
            const host = reply.players.find(p => p.host)
            const players = reply.players.filter(p => !p.removed).length
            const notes = [reply.me.host ? 'you host' : `host ${host?.name ?? ''}`, `${players} ${players === 1 ? 'player' : 'players'}`]
            if (reply.match?.status === EMatchStatus.PLAYING) notes.push('playing')
            const text = el('span', 'name')
            text.appendChild(el('strong', undefined, reply.code ?? ''))
            text.appendChild(el('span', 'hint', ` · ${notes.join(' · ')}`))
            item.appendChild(text)
            const open = button('primary small', 'OPEN', () => {
                selectRoom(reply.token)
                go('#/room')
            })
            open.dataset.testid = `party-my-room-open-${reply.token}`
            item.appendChild(open)
            // tidying up: its host closes it for everybody; a guest leaves it (their name is free again)
            const tidy = (action: string): void => {
                partyCall<IRoomView>('POST', `/${reply.token}/${action}`, undefined, seats[reply.token]).then(answer => {
                    if (failed(answer)) {
                        toast(answer.message, 3500)
                        return
                    }
                    forgetRoom(reply.token)
                    item.remove()
                    card.hidden = list.children.length === 0
                }).catch(unreachable)
            }
            const close = reply.me.host
                ? iconButton(ICON_CLOSE, () => confirmThen(`Close the room ${reply.code ?? ''} for everybody?`, () => tidy('close')), `Close the room ${reply.code ?? ''}`)
                : iconButton(ICON_CLOSE, () => confirmThen(`Leave the room ${reply.code ?? ''}?`, () => tidy('leave')), `Leave the room ${reply.code ?? ''}`)
            close.dataset.testid = `party-my-room-close-${reply.token}`
            item.appendChild(close)
            list.appendChild(item)
        })
        card.hidden = list.children.length === 0
    })
    return card
}

export const renderParty = (frame: HTMLElement, frameHeader: THeader): void => {
    leaveParty()
    app = frame
    header = frameHeader
    const page = el('section', 'page party')
    page.appendChild(el('h2', undefined, 'Play with friends'))
    page.appendChild(el('p', 'hint', 'Create a room and invite your friends with its code or its link. Then set up a match, launch it, and play it together.'))

    const name = textInput(loadName(), 'Your name', 'party-name', 20)
    page.appendChild(field('Your name', name))
    const nameOk = (): string | undefined => {
        const value = name.value.trim()
        if (!value) {
            toast('Your name first')
            name.focus()
            return undefined
        }
        saveName(value)
        return value
    }

    page.appendChild(myRooms())

    page.appendChild(el('h3', undefined, 'Join a room'))
    const code = textInput(roomInUrl() ?? '', 'Code or token', 'party-code', 40)
    code.autocapitalize = 'characters'
    page.appendChild(field('Room', code))
    const join = button('primary', 'JOIN', () => {
        const who = nameOk()
        if (!who) return
        if (!code.value.trim()) {
            toast('The room\'s code first')
            return
        }
        join.disabled = true
        partyCall<IRoomEntry>('POST', '/join', { room: code.value.trim(), name: who })
            .then(enter).catch(unreachable).finally(() => { join.disabled = false })
    })
    join.dataset.testid = 'party-join'
    page.appendChild(join)

    page.appendChild(el('h3', undefined, 'Create a room'))
    const create = button('primary', 'CREATE ROOM', () => {
        const who = nameOk()
        if (!who) return
        create.disabled = true
        partyCall<IRoomEntry>('POST', '', { name: who })
            .then(enter).catch(unreachable).finally(() => { create.disabled = false })
    })
    create.dataset.testid = 'party-create'
    page.appendChild(create)
    app.replaceChildren(header('Party'), page)
}

// ── #/room: pieces ────────────────────────────────────────────────────────────────────────────────

const remaining = (deadline: string | undefined): string => {
    if (!deadline) return ''
    const ms = Math.max(0, Date.parse(deadline) - (Date.now() + skew))
    const s = Math.ceil(ms / 1000)
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const sec = String(s % 60).padStart(2, '0')
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

const countdown = (deadline: string | undefined): HTMLElement => {
    const node = el('span', 'countdown', remaining(deadline))
    if (deadline) node.dataset.deadline = deadline
    return node
}

const tickCountdowns = (): void => {
    for (const node of Array.from(document.querySelectorAll<HTMLElement>('.countdown[data-deadline]'))) node.textContent = remaining(node.dataset.deadline)
}

const act = async (path: string, body?: object): Promise<void> => {
    if (!seat || busy) return
    busy = true
    try {
        const reply = await partyCall<IRoomView>('POST', `/${seat.token}${path}`, body, seat.playerId)
        if (failed(reply)) toast(reply.message, 3500)
        else update(reply)
    }
    catch {
        unreachable()
    }
    finally {
        busy = false
    }
}

const confirmThen = (question: string, run: () => void): void => {
    if (window.confirm(question)) run()
}

const standingsList = (standings: IStanding[]): HTMLElement => {
    const list = el('ol', 'standings')
    list.dataset.testid = 'party-standings'
    for (const s of standings) {
        const item = el('li', s.seat === room?.me.seat ? 'me' : undefined)
        item.appendChild(el('span', 'place', `${s.place}.`))
        item.appendChild(el('span', 'name', nameOf(s.seat)))
        item.appendChild(el('strong', undefined, String(s.points)))
        list.appendChild(item)
    }
    return list
}

const wordLink = (round: IRoundView): HTMLElement => {
    if (!round.word) return el('span', 'hint', '—')
    const link = el('a', 'rae', round.word.display.toUpperCase())
    link.href = round.word.raeUrl
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    return link
}

const roundTitle = (round: IRoundView): string => {
    const parts = [`Round ${round.number}`, MODE_LABEL[round.mode]]
    if (round.maxAttempts !== MAX_ATTEMPTS) parts.push(`${round.maxAttempts} tries`)
    if (round.mode === EPartyMode.PROPOSED) parts.push(round.status === ERoundStatus.SKIPPED ? `${nameOf(round.proposerSeat)} gave no word` : `word by ${nameOf(round.proposerSeat)}`)
    return parts.join(' · ')
}

// A round's line per player: what they did, and their points once closed.
const roundResults = (round: IRoundView): HTMLElement => {
    const list = el('ul', 'results')
    for (const r of round.results) {
        const player = room?.players.find(p => p.seat === r.seat)
        if (!player || player.removed) continue
        const detail = [STATE_LABEL[r.state]]
        if (r.attempts) detail.push(`${r.attempts} ${r.attempts === 1 ? 'try' : 'tries'}`)
        if (r.ms !== undefined) detail.push(`${(r.ms / 1000).toFixed(1)} s`)
        if (r.points !== undefined) detail.push(`+${r.points}`)
        const item = el('li', `result ${r.state}`)
        item.appendChild(el('span', 'name', player.name))
        item.appendChild(el('span', undefined, detail.join(' · ')))
        list.appendChild(item)
    }
    return list
}

const roundCard = (round: IRoundView): HTMLElement => {
    const card = el('section', 'round-card')
    card.dataset.testid = `party-round-${round.number}`
    const head = el('div', 'round-head')
    head.appendChild(el('strong', undefined, roundTitle(round)))
    // the word once the player may know it (D26), and the time left while it is played
    if (round.word || round.status !== ERoundStatus.PLAYING) head.appendChild(wordLink(round))
    if (round.status === ERoundStatus.PLAYING) head.appendChild(countdown(round.deadline))
    card.appendChild(head)
    if (round.status !== ERoundStatus.SKIPPED) card.appendChild(roundResults(round))
    return card
}

// ── The room between matches: who is in, the host's set-up ────────────────────────────────────────

const invite = (view: IRoomView): HTMLElement => {
    const box = el('section', 'round-card invite')
    if (view.code) {
        box.appendChild(el('p', 'solution-label', 'Room code'))
        const code = el('p', 'room-code', view.code)
        code.dataset.testid = 'party-room-code'
        box.appendChild(code)
    }
    const links = el('div', 'links')
    if (view.code) links.appendChild(button('primary', 'COPY CODE', () => void copy(view.code ?? '', 'Code')))
    links.appendChild(button('primary', 'SHARE LINK', () => void shareLink(view.token)))
    box.appendChild(links)
    const token = el('p', 'hint token', view.token)
    token.dataset.testid = 'party-token'
    box.appendChild(token)
    return box
}

/*
    A card: who is in the room; for the host, removing them, and closing the room once a match has been played (to
    end it then; one never closed closes by itself after a day with no match, D27).
*/
const playersCard = (view: IRoomView): HTMLElement => {
    const inRoom = view.players.filter(p => !p.removed)
    const list = el('ul', 'players')
    list.dataset.testid = 'party-players'
    const match = view.match?.status === EMatchStatus.PLAYING ? view.match : undefined
    for (const p of inRoom) {
        const item = el('li')
        const notes = [p.host ? ' (host)' : '', p.seat === view.me.seat ? ' · you' : '', match && !match.seats.includes(p.seat) ? ' · next match' : '']
        item.appendChild(el('span', 'name', `${p.name}${notes.join('')}`))
        if (view.me.host && !p.host) item.appendChild(iconButton(ICON_CLOSE, () => confirmThen(`Remove ${p.name}?`, () => void act('/remove', { seat: p.seat })), `Remove ${p.name}`))
        list.appendChild(item)
    }
    const card = el('section', 'round-card')
    card.append(el('h3', undefined, `Players (${inRoom.length})`), list)
    const played = view.history.some(m => m.status !== EMatchStatus.PLAYING)
    if (view.me.host && played) card.appendChild(button('primary', 'CLOSE THE ROOM', () => confirmThen('Close the room for everybody?', () => void act('/close'))))
    return card
}

const emptyRounds = (): Record<EPartyMode, number> => {
    const rounds = {} as Record<EPartyMode, number>
    for (const m of MODES) rounds[m] = 0
    return rounds
}

const setupOf = (view: IRoomView): IMatchConfig => {
    if (!setup) {
        setup = view.lastConfig
            ? { ...view.lastConfig, rounds: { ...view.lastConfig.rounds }, shrinking: [...view.lastConfig.shrinking] }
            : { rounds: { ...emptyRounds(), [EPartyMode.BASE]: DEFAULT_ROUNDS }, shrinking: [] }
    }
    return setup
}

// The rounds of a set-up, in all.
const totalOf = (config: IMatchConfig): number => MODES.reduce((sum, m) => sum + (m === EPartyMode.SHRINKING ? config.shrinking.length : config.rounds[m]), 0)

// A mode's rounds: − n +, from 0 to what is left of MAX_ROUNDS.
// 'enabled' false: the mode cannot be played now (Your word, alone): 0 rounds, and no buttons.
const stepper = (config: IMatchConfig, mode: EPartyMode, changed: () => void, enabled = true): HTMLElement => {
    if (!enabled) config.rounds[mode] = 0
    const box = el('div', 'stepper')
    const value = el('span', 'stepper-value', String(config.rounds[mode]))
    value.dataset.testid = `party-rounds-${mode}`
    const set = (n: number): void => {
        config.rounds[mode] = n
        value.textContent = String(n)
        less.disabled = n <= 0
        changed()
    }
    const less = button('step', '−', () => { if (config.rounds[mode] > 0) set(config.rounds[mode] - 1) }, `Fewer ${MODE_LABEL[mode]} rounds`)
    const more = button('step', '+', () => {
        if (totalOf(config) >= MAX_ROUNDS) toast(`${MAX_ROUNDS} rounds at most`)
        else set(config.rounds[mode] + 1)
    }, `More ${MODE_LABEL[mode]} rounds`)
    less.disabled = !enabled || config.rounds[mode] <= 0
    more.disabled = !enabled
    less.dataset.testid = `party-rounds-${mode}-less`
    more.dataset.testid = `party-rounds-${mode}-more`
    box.append(less, value, more)
    return box
}

// SHRINKING's rounds: the tries of each, the ones the host marks; played from more to fewer.
const shrinkingTries = (config: IMatchConfig, changed: () => void): HTMLElement => {
    const box = el('div', 'tries')
    for (const t of SHRINKING_TRIES) {
        const chip = button('chip', String(t), () => {
            const on = !config.shrinking.includes(t)
            if (on && totalOf(config) >= MAX_ROUNDS) {
                toast(`${MAX_ROUNDS} rounds at most`)
                return
            }
            config.shrinking = SHRINKING_TRIES.filter(x => x === t ? on : config.shrinking.includes(x))
            chip.classList.toggle('selected', on)
            chip.setAttribute('aria-pressed', String(on))
            changed()
        }, `A round with ${t} tries`)
        chip.classList.toggle('selected', config.shrinking.includes(t))
        chip.setAttribute('aria-pressed', String(config.shrinking.includes(t)))
        chip.dataset.testid = `party-shrinking-${t}`
        box.appendChild(chip)
    }
    return box
}

/*
    F6b: the host sets up the next match (as the last one, to begin with) and launches it: the rounds of each mode,
    in blocks in the table's order, are played to the end, with nothing else to set up.
*/
// Two cards: the rounds of each mode, and the times with the launch (the screen's last).
const matchSetup = (view: IRoomView): [HTMLElement, HTMLElement] => {
    const config = setupOf(view)
    const box = el('section', 'round-card match-setup')
    box.dataset.testid = 'party-setup'
    box.appendChild(el('h3', undefined, view.match ? 'Next match' : 'Set up the match'))
    box.appendChild(el('p', 'hint', 'Choose the rounds of each mode. They are played in this order, from the first to the last, once you launch the match.'))
    const proposeField = field('Seconds to propose', numberInput(config.proposeSeconds ?? 60, 15, 3600, 'party-propose-seconds', n => { config.proposeSeconds = n }))
    const launch = button('primary', 'LAUNCH', () => void act('/matches', config))
    launch.dataset.testid = 'party-launch'
    // the time to propose, only with Your word rounds; the launch, with one round at least
    const changed = (): void => {
        proposeField.hidden = config.rounds[EPartyMode.PROPOSED] === 0
        launch.disabled = totalOf(config) === 0
    }
    // the host may play alone; Your word needs somebody else to guess the word
    const players = view.players.filter(p => !p.removed).length
    const modes = el('div', 'modes')
    for (const m of MODES) {
        const alone = m === EPartyMode.PROPOSED && players < 2
        const row = el('div', `mode-row${alone ? ' disabled' : ''}`)
        row.dataset.testid = `party-mode-${m}`
        const text = el('div', 'mode-text')
        text.appendChild(el('strong', undefined, MODE_LABEL[m]))
        text.appendChild(el('span', 'hint', alone ? 'With two players at least.' : MODE_HELP[m]))
        row.appendChild(text)
        row.appendChild(m === EPartyMode.SHRINKING ? shrinkingTries(config, changed) : stepper(config, m, changed, !alone))
        modes.appendChild(row)
    }
    box.appendChild(modes)

    // the last card of the screen: the times, and the launch
    const last = el('section', 'round-card match-setup')
    last.dataset.testid = 'party-launch-card'
    const numbers = el('div', 'numbers')
    numbers.appendChild(field('Seconds a round', numberInput(config.playSeconds ?? 180, 30, 3600, 'party-play-seconds', n => { config.playSeconds = n })))
    numbers.appendChild(field('Pause between rounds', numberInput(config.pauseSeconds ?? 10, 3, 120, 'party-pause-seconds', n => { config.pauseSeconds = n })))
    numbers.appendChild(proposeField)
    last.appendChild(numbers)
    changed()
    last.appendChild(launch)
    last.appendChild(el('p', 'hint', players < 2 ? 'Nobody else is in the room yet: you can play alone, or wait for them.' : `It is played by the ${players} players in the room now.`))
    return [box, last]
}

const history = (view: IRoomView): HTMLElement[] => {
    if (!view.history.length) return []
    const list = el('ul', 'results history')
    list.dataset.testid = 'party-history'
    for (const m of view.history) {
        const item = el('li')
        item.appendChild(el('span', 'name', `Match ${m.number}`))
        const outcome = m.status === EMatchStatus.PLAYING ? 'playing' : m.status === EMatchStatus.CANCELLED ? 'stopped' : m.winners.length ? `won by ${m.winners.map(nameOf).join(', ')}` : 'nobody scored'
        item.appendChild(el('span', undefined, outcome))
        list.appendChild(item)
    }
    const card = el('section', 'round-card')
    card.append(el('h3', undefined, 'Matches'), list)
    return [card]
}

// The last match, over: its final standings and its rounds.
const finalOf = (match: IMatchView): HTMLElement[] => {
    const parts: HTMLElement[] = []
    const title = el('h2', undefined, match.status === EMatchStatus.CANCELLED ? `Match ${match.number} was stopped` : `Match ${match.number}: final standings`)
    title.dataset.testid = 'party-final'
    parts.push(title)
    parts.push(standingsList(match.standings))
    for (const round of match.rounds.filter(r => r.status === ERoundStatus.CLOSED || r.status === ERoundStatus.SKIPPED)) parts.push(roundCard(round))
    return parts
}

const between = (view: IRoomView): HTMLElement[] => {
    const parts: HTMLElement[] = []
    if (view.me.removed) parts.push(el('p', 'error', 'The host took you out of this room.'))
    if (view.match) parts.push(...finalOf(view.match))
    const [setupCard, launchCard] = view.me.host ? matchSetup(view) : []
    if (setupCard) parts.push(setupCard)
    else parts.push(el('p', 'hint waiting', view.match ? 'Waiting for the host to launch another match…' : 'Waiting for the host to launch a match…'))
    parts.push(invite(view))
    parts.push(playersCard(view))
    parts.push(...history(view))
    if (launchCard) parts.push(launchCard)
    return parts
}

// ── The match being played ────────────────────────────────────────────────────────────────────────

const proposeForm = (round: IRoundView): HTMLElement => {
    const box = el('section', 'round-card propose')
    box.dataset.testid = 'party-propose'
    const head = el('div', 'round-head')
    head.appendChild(el('strong', undefined, `Your turn: a word of ${WORD_LENGTH} letters for the others`))
    head.appendChild(countdown(round.deadline))
    box.appendChild(head)
    // what the proposer is typing outlives a repaint: every change of the room draws the screen again
    const input = textInput(draft?.round === round.number ? draft.word : '', 'Your word', 'party-propose-word', 12)
    input.autocapitalize = 'characters'
    input.addEventListener('input', () => { draft = { round: round.number, word: input.value } })
    box.appendChild(input)
    const send = (): void => {
        const word = normalizeWord(input.value)
        if (!word || word.length !== WORD_LENGTH) {
            toast(`A word of ${WORD_LENGTH} letters`)
            return
        }
        void act('/propose', { word: input.value.trim() })
    }
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send() })
    const ok = button('primary', 'PROPOSE', send)
    ok.dataset.testid = 'party-propose-send'
    box.appendChild(ok)
    box.appendChild(el('p', 'hint', 'Nobody else sees it. Without a word in time, you lose your turn and sit out the next round.'))
    return box
}

const waitingFor = (round: IRoundView): HTMLElement => {
    const box = el('section', 'round-card')
    const head = el('div', 'round-head')
    head.appendChild(el('strong', undefined, `${roundTitle(round)}: ${nameOf(round.proposerSeat)} is choosing a word…`))
    head.appendChild(countdown(round.deadline))
    box.appendChild(head)
    return box
}

// The round the player is playing now: the open one, if they play it and have not finished it.
const playingRound = (view: IRoomView): IRoundView | undefined => {
    const match = view.match
    if (!match || match.status !== EMatchStatus.PLAYING || view.me.removed) return undefined
    return match.rounds.find(r => {
        const mine = r.results.find(x => x.seat === view.me.seat)
        return r.status === ERoundStatus.PLAYING && mine !== undefined && mine.state !== EPlayState.SITTING_OUT && r.mine?.over !== true
    })
}

const boardCard = (round: IRoundView): HTMLElement => {
    const box = el('section', 'game party-game')
    box.dataset.testid = 'party-board'
    const head = el('div', 'round-head')
    head.appendChild(el('strong', undefined, roundTitle(round)))
    head.appendChild(countdown(round.deadline))
    box.appendChild(head)
    box.appendChild(board)
    box.appendChild(keyboard)
    return box
}

const gameOf = (round: IRoundView) => round.mine ?? { guesses: [], hints: [], over: false, won: false }

const paintGame = (round: IRoundView, reveal?: number): void => {
    const game = gameOf(round)
    paintBoardOf(board, game, typed, reveal, round.maxAttempts, cursor, pickTile)
    paintKeyboardOf(keyboard, game, { letter: addLetter, enter: () => void submit(), remove: removeLetter })
}

const clearRow = (): void => {
    typed = emptyRow()
    cursor = 0
}

// A tile of the row being typed, touched: the next letter goes there.
const pickTile = (tile: number): void => {
    const round = room ? playingRound(room) : undefined
    if (!round || busy) return
    cursor = tile
    paintGame(round)
}

const addLetter = (letter: string): void => {
    const round = room ? playingRound(room) : undefined
    if (!round || busy || cursor >= WORD_LENGTH) return
    cursor = typeLetter(typed, cursor, letter)
    paintGame(round)
}

const removeLetter = (): void => {
    const round = room ? playingRound(room) : undefined
    if (!round || busy) return
    cursor = eraseLetter(typed, cursor)
    paintGame(round)
}

// The physical keyboard's arrows move the cursor along the row.
const moveCursor = (step: number): void => {
    const round = room ? playingRound(room) : undefined
    if (!round || busy) return
    cursor = Math.min(WORD_LENGTH - 1, Math.max(0, cursor + step))
    paintGame(round)
}

const submit = async (): Promise<void> => {
    const round = room ? playingRound(room) : undefined
    if (!round || !seat || busy) return
    const row = gameOf(round).guesses.length
    if (!rowComplete(typed)) {
        toast('Not enough letters')
        shakeRow(board, row)
        return
    }
    busy = true
    try {
        const reply = await partyCall<IPartyGuessReply>('POST', `/${seat.token}/rounds/${round.number}/guess`, { guess: typed.join('') }, seat.playerId)
        if (failed(reply)) {
            toast(reply.message, 3000)
            return
        }
        if (!reply.accepted) {
            toast(reply.rejection ? REJECTION_TEXT[reply.rejection] : 'Not accepted')
            shakeRow(board, row)
            return
        }
        clearRow()
        const after = reply.room.match?.rounds.find(r => r.number === round.number)
        if (after?.mine?.over) {
            if (after.mine.won) toast('Well done!')
            // the row turns, then the round's card says the word: what the stream says meanwhile waits for it
            paintBoardOf(board, gameOf(after), typed, row, after.maxAttempts)
            const ms = FLIP_STEP_MS * (WORD_LENGTH - 1) + FLIP_MS + 600
            heldUntil = Date.now() + ms
            held = reply.room
            setTimeout(() => {
                heldUntil = 0
                if (held) update(held)
                held = undefined
            }, ms)
            return
        }
        update(reply.room, row)
    }
    catch {
        unreachable()
    }
    finally {
        busy = false
    }
}

const playing = (view: IRoomView, match: IMatchView, reveal?: number): HTMLElement[] => {
    const parts: HTMLElement[] = []
    const done = match.rounds.filter(r => r.status === ERoundStatus.CLOSED || r.status === ERoundStatus.SKIPPED)
    const top = el('div', 'room-top')
    const now = match.rounds.find(r => r.status === ERoundStatus.PROPOSING || r.status === ERoundStatus.PLAYING)
    const progress = el('span', 'hint', now ? `Round ${now.number} of ${match.rounds.length} · ${MODE_LABEL[now.mode]}` : `${done.length} of ${match.rounds.length} rounds played`)
    progress.dataset.testid = 'party-progress'
    top.appendChild(progress)
    if (view.me.host) top.appendChild(button('primary small', 'STOP', () => confirmThen('Stop the match for everybody? What was played keeps its points.', () => void act('/matches/current/cancel'))))
    parts.push(top)
    if (view.me.removed) parts.push(el('p', 'error', 'The host took you out of this room.'))
    else if (!match.seats.includes(view.me.seat)) parts.push(el('p', 'hint', 'You came in during this match: you play from the next one.'))

    const proposing = match.rounds.find(r => r.status === ERoundStatus.PROPOSING)
    const open = match.rounds.find(r => r.status === ERoundStatus.PLAYING)
    const current = playingRound(view)
    if (proposing) parts.push(proposing.proposerSeat === view.me.seat && !view.me.removed ? proposeForm(proposing) : waitingFor(proposing))
    else if (current) {
        parts.push(boardCard(current))
        paintGame(current, reveal)
    }
    else if (open) parts.push(roundCard(open))
    else if (match.nextRoundAt) {
        // the pause: the round just played and the standings, until the next one starts by itself
        const last = done[done.length - 1]
        const pause = el('section', 'round-card pause')
        pause.dataset.testid = 'party-pause'
        const head = el('div', 'round-head')
        const next = match.rounds.find(r => r.status === ERoundStatus.WAITING)
        head.appendChild(el('strong', undefined, next ? `Next: ${roundTitle(next)}, in` : 'The next round starts in'))
        head.appendChild(countdown(match.nextRoundAt))
        pause.appendChild(head)
        parts.push(pause)
        if (last) parts.push(roundCard(last))
    }
    parts.push(el('h3', undefined, 'Standings'))
    parts.push(standingsList(match.standings))
    for (const round of [...done].reverse().filter(r => r !== done[done.length - 1] || !match.nextRoundAt)) parts.push(roundCard(round))
    return parts
}

const closed = (view: IRoomView): HTMLElement[] => {
    const parts: HTMLElement[] = [el('h2', undefined, 'The room is closed')]
    if (view.match) parts.push(...finalOf(view.match))
    parts.push(...history(view))
    const again = button('primary', 'NEW ROOM', () => {
        if (seat) forgetRoom(seat.token)
        go('#/party')
    })
    again.dataset.testid = 'party-new-room'
    parts.push(again)
    return parts
}

const paint = (reveal?: number): void => {
    if (!active || !room) return
    const view = room
    const match = view.match?.status === EMatchStatus.PLAYING ? view.match : undefined
    const content = el('section', 'room')
    content.dataset.testid = 'party-room'
    content.dataset.status = view.status
    content.dataset.match = match ? 'playing' : 'none'
    let title = 'Room'
    if (view.status === ERoomStatus.CLOSED) content.append(...closed(view))
    else if (match) {
        title = `Match ${match.number}`
        content.append(...playing(view, match, reveal))
    }
    else content.append(...between(view))
    // a text field with the focus keeps it, and its caret (on a phone, losing it closes the keyboard)
    const focused = document.activeElement instanceof HTMLInputElement && app.contains(document.activeElement) ? document.activeElement : undefined
    const focusedId = focused?.dataset.testid
    const caret = focused?.type === 'text' ? focused.selectionStart : null
    app.replaceChildren(header(title), content)
    if (focusedId) {
        const again = app.querySelector<HTMLInputElement>(`input[data-testid="${focusedId}"]`)
        again?.focus()
        if (again?.type === 'text' && caret !== null) again.setSelectionRange(caret, caret)
    }
}

const update = (view: IRoomView, reveal?: number): void => {
    // a word typed for a round that is no longer the one on the board is dropped
    const before = room ? playingRound(room)?.number : undefined
    const matchBefore = room?.match?.number
    room = view
    skew = Date.parse(view.now) - Date.now()
    if (playingRound(view)?.number !== before || view.match?.number !== matchBefore) clearRow()
    // a new match launched: the next set-up starts again from it
    if (view.match?.number !== matchBefore && view.match?.status === EMatchStatus.PLAYING) setup = undefined
    // closed: nothing else will come
    if (view.status === ERoomStatus.CLOSED) {
        stream?.close()
        stream = undefined
    }
    paint(reveal)
}

const STREAM_RETRY_MS = 3000

/*
    The room, live (D25). Every connection starts with the whole room, so a reconnection is enough to catch up. The
    browser retries a dropped stream by itself, but one it CLOSED (an error answer on the way back, a proxy) never
    comes back: it is opened again here, while the room is on screen and open.
*/
const openStream = (mySeat: { token: string, playerId: string }): void => {
    if (room?.status !== ERoomStatus.OPEN) return
    stream = roomStream(mySeat.token, mySeat.playerId)
    const mine = stream
    mine.addEventListener('room', (e) => {
        if (!active || seat !== mySeat) return
        const view = JSON.parse((e as MessageEvent<string>).data) as IRoomView
        if (Date.now() < heldUntil) held = view
        else update(view)
    })
    mine.addEventListener('error', () => {
        if (mine.readyState !== EventSource.CLOSED || stream !== mine) return
        stream = undefined
        setTimeout(() => { if (active && seat === mySeat && !stream) openStream(mySeat) }, STREAM_RETRY_MS)
    })
}

/*
    Mobile: the phone slept, or the page came back from the back/forward cache, showing what it had. The room is read
    again, and its stream opened again if it died meanwhile.
*/
export const resyncRoom = (): void => {
    if (!active || !seat) return
    const mySeat = seat
    partyCall<IRoomView>('GET', `/${mySeat.token}`, undefined, mySeat.playerId).then(reply => {
        if (!active || seat !== mySeat || failed(reply)) return
        if (Date.now() < heldUntil) held = reply
        else update(reply)
        if (!stream || stream.readyState === EventSource.CLOSED) {
            stream?.close()
            stream = undefined
            openStream(mySeat)
        }
    }).catch(() => unreachable())
}

export const renderRoom = (frame: HTMLElement, frameHeader: THeader): void => {
    leaveParty()
    app = frame
    header = frameHeader
    seat = currentSeat()
    room = undefined
    if (!seat) {
        go('#/party')
        return
    }
    active = true
    const mySeat = seat
    app.replaceChildren(header('Room'), el('p', 'hint', 'Entering the room…'))
    partyCall<IRoomView>('GET', `/${mySeat.token}`, undefined, mySeat.playerId).then(reply => {
        if (!active || seat !== mySeat) return
        if (failed(reply)) {
            if (reply.error === EApiError.NOT_FOUND || reply.error === EApiError.FORBIDDEN) {
                forgetRoom(mySeat.token)
                toast('That room is gone', 3000)
                go('#/party')
                return
            }
            app.replaceChildren(header('Room'), el('p', 'error', reply.message))
            return
        }
        update(reply)
        openStream(mySeat)
        clock = setInterval(tickCountdowns, 1000)
    }).catch(() => {
        if (active) app.replaceChildren(header('Room'), el('p', 'error', 'Wordmaster cannot be reached. Check your connection.'))
    })
}

// The physical keyboard, while a board is on the room screen.
document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (!active || !room || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.target instanceof HTMLInputElement) return
    if (!playingRound(room)) return
    switch (e.key) {
        case 'Enter':
            e.preventDefault()
            void submit()
            return
        case 'Backspace':
            e.preventDefault()
            removeLetter()
            return
        case 'ArrowLeft':
        case 'ArrowRight':
            e.preventDefault()
            moveCursor(e.key === 'ArrowLeft' ? -1 : 1)
            return
    }
    if (e.key.length !== 1) return
    const letter = normalizeWord(e.key)
    if (letter && letter.length === 1) addLetter(letter)
})
