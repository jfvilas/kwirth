import {
    EApiError, EPartyMode, EPlayState, ERoomStatus, ERoundStatus, IApiErrorBody, IPartyGuessReply, IRoomEntry,
    IRoomPlayer, IRoomView, IRoundView, WORD_LENGTH
} from '../common/WordmasterTypes'
import { normalizeWord } from '../common/Engine'
import { isError, partyCall, roomStream } from './Api'
import { currentSeat, enterRoom, forgetRoom, loadName, saveName } from './Player'
import { FLIP_MS, FLIP_STEP_MS, REJECTION_TEXT, button, el, paintBoardOf, paintKeyboardOf, shakeRow, toast } from './Ui'

/*
    F6 — the party rooms in the SPA (PRD §11). Two screens: #/party (create a room, or join one with its code or
    token; ?room=<token> fills it) and #/room (the room, live by server-sent events, D25).
    🔴 D26: the page never knows a round's word before the back sends it (to its proposer, or once finished).
*/

const MODE_LABEL: Record<EPartyMode, string> = {
    [EPartyMode.TOGETHER]: 'All together',
    [EPartyMode.WINDOW]: 'Time window',
    [EPartyMode.FASTEST]: 'Fastest wins',
    [EPartyMode.FEWEST]: 'Fewest tries'
}

const MODE_HELP: Record<EPartyMode, string> = {
    [EPartyMode.TOGETHER]: 'Live: everybody plays each round at the same time. Won, then fewer tries, then less time.',
    [EPartyMode.WINDOW]: 'Each round opens when its word is proposed; play it whenever you like before the window closes. Your clock starts when you open it.',
    [EPartyMode.FASTEST]: 'Live race: the round ends at the first right guess, which takes the only point.',
    [EPartyMode.FEWEST]: 'Live: fewer tries wins; the same tries share the place.'
}

const STATE_LABEL: Record<EPlayState, string> = {
    [EPlayState.SITTING_OUT]: 'sits out',
    [EPlayState.NOT_STARTED]: 'not started',
    [EPlayState.PLAYING]: 'playing',
    [EPlayState.WON]: 'won',
    [EPlayState.LOST]: 'missed'
}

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
let typed = ''
let busy = false
let chosenRound: number | undefined         // WINDOW: the round the player opened
let active = false
let draft: { round: number, word: string } | undefined     // the word being proposed, not sent yet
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
    typed = ''
    draft = undefined
    busy = false
}

const nameOf = (seatNumber: number): string => room?.players.find(p => p.seat === seatNumber)?.name ?? `#${seatNumber}`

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

const enter = (reply: IRoomEntry | IApiErrorBody): void => {
    if (failed(reply)) {
        toast(reply.message, 3500)
        return
    }
    enterRoom(reply.room.token, reply.playerId)
    go('#/room')
}

export const renderParty = (frame: HTMLElement, frameHeader: THeader): void => {
    leaveParty()
    app = frame
    header = frameHeader
    const page = el('section', 'page party')
    page.appendChild(el('h2', undefined, 'Play with friends'))
    page.appendChild(el('p', 'hint', 'One room, one word per player: in turns, each of you proposes a word for the others to guess.'))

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

    const back = currentSeat()
    if (back) page.appendChild(button('secondary', 'Back to your room', () => go('#/room')))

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
    let mode = EPartyMode.TOGETHER
    const modes = el('div', 'modes')
    const help = el('p', 'hint', MODE_HELP[mode])
    for (const m of Object.values(EPartyMode)) {
        const option = button(`mode${m === mode ? ' selected' : ''}`, MODE_LABEL[m], () => {
            mode = m
            for (const child of Array.from(modes.children)) child.classList.toggle('selected', (child as HTMLElement).dataset.mode === m)
            help.textContent = MODE_HELP[m]
        })
        option.dataset.mode = m
        option.dataset.testid = `party-mode-${m}`
        modes.appendChild(option)
    }
    page.appendChild(modes)
    page.appendChild(help)
    const create = button('primary', 'CREATE ROOM', () => {
        const who = nameOk()
        if (!who) return
        create.disabled = true
        partyCall<IRoomEntry>('POST', '', { name: who, mode })
            .then(enter).catch(unreachable).finally(() => { create.disabled = false })
    })
    create.dataset.testid = 'party-create'
    page.appendChild(create)
    app.replaceChildren(header('Party'), page)
}

// ── #/room ────────────────────────────────────────────────────────────────────────────────────────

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

const standings = (players: IRoomPlayer[]): HTMLElement => {
    const list = el('ol', 'standings')
    list.dataset.testid = 'party-standings'
    const sorted = players.filter(p => !p.removed).sort((a, b) => b.points - a.points || a.seat - b.seat)
    for (const p of sorted) {
        const item = el('li', p.seat === room?.me.seat ? 'me' : undefined)
        item.appendChild(el('span', 'name', p.name))
        item.appendChild(el('strong', undefined, String(p.points)))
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

// A round's line per player: what they did, and their points once closed.
const roundResults = (round: IRoundView): HTMLElement => {
    const list = el('ul', 'results')
    for (const r of round.results) {
        const player = room?.players.find(p => p.seat === r.seat)
        if (!player || player.removed) continue
        const detail = [STATE_LABEL[r.state]]
        if (r.attempts) detail.push(`${r.attempts} ${r.attempts === 1 ? 'try' : 'tries'}`)
        if (r.ms !== undefined) detail.push(`${Math.round(r.ms / 1000)} s`)
        if (r.points !== undefined) detail.push(`+${r.points}`)
        const item = el('li', `result ${r.state}`)
        item.appendChild(el('span', 'name', player.name))
        item.appendChild(el('span', undefined, detail.join(' · ')))
        list.appendChild(item)
    }
    return list
}

const roundCard = (round: IRoundView, title: string): HTMLElement => {
    const card = el('section', 'round-card')
    card.dataset.testid = `party-round-${round.number}`
    const head = el('div', 'round-head')
    head.appendChild(el('strong', undefined, title))
    head.appendChild(wordLink(round))
    card.appendChild(head)
    card.appendChild(roundResults(round))
    return card
}

const lobby = (view: IRoomView): HTMLElement => {
    const box = el('section', 'page party')
    box.appendChild(el('p', 'hint', `${MODE_LABEL[view.mode]} · ${MODE_HELP[view.mode]}`))
    if (view.code) {
        box.appendChild(el('p', 'solution-label', 'Room code'))
        const code = el('p', 'room-code', view.code)
        code.dataset.testid = 'party-room-code'
        box.appendChild(code)
    }
    const links = el('div', 'links')
    if (view.code) links.appendChild(button('secondary', 'Copy code', () => void copy(view.code ?? '', 'Code')))
    links.appendChild(button('secondary', 'Share link', () => void shareLink(view.token)))
    box.appendChild(links)
    const token = el('p', 'hint token', view.token)
    token.dataset.testid = 'party-token'
    box.appendChild(token)
    box.appendChild(el('h3', undefined, `Players (${view.players.length})`))
    const list = el('ul', 'players')
    list.dataset.testid = 'party-players'
    for (const p of view.players) {
        const item = el('li')
        item.appendChild(el('span', 'name', `${p.name}${p.host ? ' (host)' : ''}${p.seat === view.me.seat ? ' · you' : ''}`))
        if (view.me.host && !p.host) item.appendChild(button('icon-button', '✕', () => confirmThen(`Remove ${p.name}?`, () => void act('/remove', { seat: p.seat })), `Remove ${p.name}`))
        list.appendChild(item)
    }
    box.appendChild(list)
    if (view.me.host) {
        const start = button('primary', 'START', () => void act('/start'))
        start.disabled = view.players.length < 2
        start.dataset.testid = 'party-start'
        box.appendChild(start)
        box.appendChild(el('p', 'hint', view.players.length < 2 ? 'Waiting for somebody to join…' : 'Once started, nobody else can join.'))
        box.appendChild(button('secondary', 'Cancel the room', () => confirmThen('Cancel the room for everybody?', () => void act('/cancel'))))
    }
    else box.appendChild(el('p', 'hint', 'Waiting for the host to start…'))
    return box
}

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
    head.appendChild(el('strong', undefined, `${nameOf(round.proposerSeat)} is choosing a word…`))
    head.appendChild(countdown(round.deadline))
    box.appendChild(head)
    return box
}

// The board of the round the player is playing now (live: the open one; WINDOW: the one they opened).
const playingRound = (view: IRoomView): IRoundView | undefined => {
    const playable = (r: IRoundView): boolean => {
        const mine = r.results.find(x => x.seat === view.me.seat)
        return r.status === ERoundStatus.PLAYING && mine?.state !== EPlayState.SITTING_OUT && r.mine?.over !== true && !view.me.removed
    }
    if (view.mode === EPartyMode.WINDOW) {
        const chosen = view.rounds.find(r => r.number === chosenRound)
        return chosen && playable(chosen) && chosen.mine ? chosen : undefined
    }
    return view.rounds.find(playable)
}

const boardCard = (round: IRoundView): HTMLElement => {
    const box = el('section', 'game party-game')
    box.dataset.testid = 'party-board'
    const head = el('div', 'round-head')
    head.appendChild(el('strong', undefined, `Round ${round.number} · word by ${nameOf(round.proposerSeat)}`))
    head.appendChild(countdown(round.deadline))
    box.appendChild(head)
    box.appendChild(board)
    box.appendChild(keyboard)
    return box
}

const gameOf = (round: IRoundView) => round.mine ?? { guesses: [], hints: [], over: false, won: false }

const paintGame = (round: IRoundView, reveal?: number): void => {
    const game = gameOf(round)
    paintBoardOf(board, game, typed, reveal)
    paintKeyboardOf(keyboard, game, { letter: addLetter, enter: () => void submit(), remove: removeLetter })
}

const addLetter = (letter: string): void => {
    const round = room ? playingRound(room) : undefined
    if (!round || busy || Array.from(typed).length >= WORD_LENGTH) return
    typed += letter
    paintGame(round)
}

const removeLetter = (): void => {
    const round = room ? playingRound(room) : undefined
    if (!round || busy || !typed) return
    typed = Array.from(typed).slice(0, -1).join('')
    paintGame(round)
}

const submit = async (): Promise<void> => {
    const round = room ? playingRound(room) : undefined
    if (!round || !seat || busy) return
    const row = gameOf(round).guesses.length
    if (Array.from(typed).length < WORD_LENGTH) {
        toast('Not enough letters')
        shakeRow(board, row)
        return
    }
    busy = true
    try {
        const reply = await partyCall<IPartyGuessReply>('POST', `/${seat.token}/rounds/${round.number}/guess`, { guess: typed }, seat.playerId)
        if (failed(reply)) {
            toast(reply.message, 3000)
            return
        }
        if (!reply.accepted) {
            toast(reply.rejection ? REJECTION_TEXT[reply.rejection] : 'Not accepted')
            shakeRow(board, row)
            return
        }
        typed = ''
        const after = reply.room.rounds.find(r => r.number === round.number)
        if (after?.mine?.over) {
            if (after.mine.won) toast('Well done!')
            // the row turns, then the round's card says the word: what the stream says meanwhile waits for it
            paintBoardOf(board, gameOf(after), '', row)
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

const playing = (view: IRoomView, reveal?: number): HTMLElement[] => {
    const parts: HTMLElement[] = []
    const top = el('div', 'room-top')
    top.appendChild(el('span', 'hint', MODE_LABEL[view.mode]))
    if (view.mode === EPartyMode.WINDOW && view.windowEndsAt) {
        const left = el('span', 'hint', 'Closes in ')
        left.appendChild(countdown(view.windowEndsAt))
        top.appendChild(left)
    }
    parts.push(top)
    if (view.me.removed) parts.push(el('p', 'error', 'The host took you out of this room.'))

    const proposing = view.rounds.find(r => r.status === ERoundStatus.PROPOSING)
    if (proposing && !view.me.removed) parts.push(proposing.proposerSeat === view.me.seat ? proposeForm(proposing) : waitingFor(proposing))

    const current = playingRound(view)
    if (current) {
        parts.push(boardCard(current))
        paintGame(current, reveal)
    }
    // the open rounds the player is not playing now: theirs to open (WINDOW), or to watch
    for (const round of view.rounds.filter(r => r.status === ERoundStatus.PLAYING && r !== current)) {
        const card = roundCard(round, `Round ${round.number} · word by ${nameOf(round.proposerSeat)}`)
        card.querySelector('.round-head')?.appendChild(countdown(view.mode === EPartyMode.WINDOW ? undefined : round.deadline))
        const mine = round.results.find(x => x.seat === view.me.seat)
        if (view.mode === EPartyMode.WINDOW && mine && mine.state !== EPlayState.SITTING_OUT && round.mine?.over !== true && !view.me.removed) {
            const open = button('primary', round.mine ? 'CONTINUE' : 'PLAY', () => {
                chosenRound = round.number
                typed = ''
                if (round.mine) update(view)
                else void act(`/rounds/${round.number}/open`)
            })
            open.dataset.testid = `party-open-${round.number}`
            card.appendChild(open)
        }
        parts.push(card)
    }
    parts.push(el('h3', undefined, 'Standings'))
    parts.push(standings(view.players))
    const closed = view.rounds.filter(r => r.status === ERoundStatus.CLOSED).reverse()
    for (const round of closed) parts.push(roundCard(round, `Round ${round.number} · by ${nameOf(round.proposerSeat)}`))
    return parts
}

const over = (view: IRoomView): HTMLElement[] => {
    const parts: HTMLElement[] = []
    parts.push(el('h2', undefined, view.status === ERoomStatus.CANCELLED ? 'The room was cancelled' : 'Final standings'))
    parts.push(standings(view.players))
    for (const round of view.rounds) {
        const title = round.status === ERoundStatus.SKIPPED ? `Round ${round.number} · ${nameOf(round.proposerSeat)} gave no word` : `Round ${round.number} · by ${nameOf(round.proposerSeat)}`
        parts.push(roundCard(round, title))
    }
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
    const title = view.status === ERoomStatus.LOBBY ? 'Room' : `Room · ${view.rounds.filter(r => r.status === ERoundStatus.CLOSED || r.status === ERoundStatus.SKIPPED).length}/${view.rounds.length}`
    const content = el('section', 'room')
    content.dataset.testid = 'party-room'
    content.dataset.status = view.status
    switch (view.status) {
        case ERoomStatus.LOBBY:
            content.appendChild(lobby(view))
            break
        case ERoomStatus.PLAYING:
            content.append(...playing(view, reveal))
            break
        default:
            content.append(...over(view))
    }
    // a field with the focus keeps it (on a phone, losing it closes the keyboard)
    const focused = document.activeElement instanceof HTMLInputElement && app.contains(document.activeElement) ? document.activeElement.dataset.testid : undefined
    app.replaceChildren(header(title), content)
    if (focused) {
        const again = app.querySelector<HTMLInputElement>(`input[data-testid="${focused}"]`)
        again?.focus()
        again?.setSelectionRange(again.value.length, again.value.length)
    }
}

const update = (view: IRoomView, reveal?: number): void => {
    // a word typed for a round that is no longer the one on the board is dropped
    const before = room ? playingRound(room)?.number : undefined
    room = view
    skew = Date.parse(view.now) - Date.now()
    if (playingRound(view)?.number !== before) typed = ''
    // over: nothing else will come
    if (view.status === ERoomStatus.FINISHED || view.status === ERoomStatus.CANCELLED) {
        stream?.close()
        stream = undefined
    }
    paint(reveal)
}

const STREAM_RETRY_MS = 3000
const isLiveRoom = (view: IRoomView | undefined): boolean => view?.status === ERoomStatus.LOBBY || view?.status === ERoomStatus.PLAYING

/*
    The room, live (D25). Every connection starts with the whole room, so a reconnection is enough to catch up. The
    browser retries a dropped stream by itself, but one it CLOSED (an error answer on the way back, a proxy) never
    comes back: it is opened again here, while the room is on screen and not over.
*/
const openStream = (mySeat: { token: string, playerId: string }): void => {
    if (!isLiveRoom(room)) return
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
    chosenRound = undefined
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
    }
    if (e.key.length !== 1) return
    const letter = normalizeWord(e.key)
    if (letter && letter.length === 1) addLetter(letter)
})
