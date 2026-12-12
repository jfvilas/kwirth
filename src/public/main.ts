import { EApiError, EGuessRejection, EHint, IToday, MAX_ATTEMPTS, WORD_LENGTH } from '../common/WordmasterTypes'
import { normalizeWord } from '../common/Engine'
import { getToday, isError, postGuess } from './Api'
import { letterHints, loadGame, loadStats, saveGame, saveStats, shareText, withFinishedGame } from './Player'
import { ESpaScreen, IPlayerStats, IStoredGame } from './Types'

/*
    Wordmaster's public mobile SPA (F3). Vanilla TypeScript: it runs outside Kwirth (no React, no MUI from the core)
    and has to be light on a phone. Everything it asks for is relative to the page, always served with its trailing
    slash (<root>/channel/wordmaster/). Screens by hash (#/, #/play, #/stats, #/help), so that the party mode (F6)
    adds its own.
    🔴 It never knows the word before the game is over: it sends guesses and paints the hints the back returns (D4).
*/

const app = document.getElementById('app') as HTMLElement
const TITLE = app.dataset.title ?? 'Wordmaster'

// The keyboard of the Spanish layout (RF2): enter at the left of the bottom row, delete at its right.
const ENTER = 'ENTER'
const DELETE = 'DELETE'
const KEY_ROWS: string[][] = [
    ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
    ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'Ñ'],
    [ENTER, 'Z', 'X', 'C', 'V', 'B', 'N', 'M', DELETE]
]

// How long the flip of a revealed row takes, letter after letter (keep in step with styles.css).
const FLIP_MS = 300
const FLIP_STEP_MS = 250

const REJECTION_TEXT: Record<EGuessRejection, string> = {
    [EGuessRejection.NOT_A_WORD]: 'Not in the word list',
    [EGuessRejection.LENGTH]: `Words of ${WORD_LENGTH} letters`,
    [EGuessRejection.ALPHABET]: 'Letters only'
}

const PRAISE = ['Genius', 'Magnificent', 'Impressive', 'Splendid', 'Great', 'Phew']

// ── DOM helpers ───────────────────────────────────────────────────────────────────────────────────

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined) node.textContent = text
    return node
}

const button = (className: string, text: string, onClick: () => void, label?: string): HTMLButtonElement => {
    const b = el('button', className, text)
    b.type = 'button'
    if (label) b.setAttribute('aria-label', label)
    b.addEventListener('click', onClick)
    return b
}

let toastTimer: ReturnType<typeof setTimeout> | undefined
const toast = (text: string, ms = 1800): void => {
    document.querySelector('.toast')?.remove()
    if (toastTimer) clearTimeout(toastTimer)
    const node = el('div', 'toast', text)
    node.setAttribute('role', 'status')
    document.body.appendChild(node)
    toastTimer = setTimeout(() => node.remove(), ms)
}

const go = (screen: ESpaScreen): void => {
    const hash = screen === ESpaScreen.LANDING ? '#/' : `#/${screen === ESpaScreen.GAME ? 'play' : screen}`
    if (window.location.hash === hash) render()
    else window.location.hash = hash
}

const screenOf = (hash: string): ESpaScreen => {
    switch (hash) {
        case '#/play': return ESpaScreen.GAME
        case '#/stats': return ESpaScreen.STATS
        case '#/help': return ESpaScreen.HELP
        default: return ESpaScreen.LANDING
    }
}

const header = (title: string): HTMLElement => {
    const bar = el('header', 'bar')
    bar.appendChild(button('icon-button', '‹', () => go(ESpaScreen.LANDING), 'Back'))
    bar.appendChild(el('h1', undefined, title))
    const right = el('div', 'bar-actions')
    right.appendChild(button('icon-button', '?', () => go(ESpaScreen.HELP), 'How to play'))
    right.appendChild(button('icon-button', '▮▮', () => go(ESpaScreen.STATS), 'Statistics'))
    bar.appendChild(right)
    return bar
}

const message = (text: string): HTMLElement => {
    const box = el('section', 'message')
    box.appendChild(el('p', 'error', text))
    box.appendChild(button('secondary', 'Try again', () => render()))
    return box
}

// ── Statistics (RF7) ──────────────────────────────────────────────────────────────────────────────

const statsBlock = (stats: IPlayerStats, highlight?: number): HTMLElement => {
    const block = el('section', 'stats')
    const numbers = el('div', 'stats-numbers')
    const winPct = stats.played ? Math.round(stats.won * 100 / stats.played) : 0
    const figures: [number, string][] = [[stats.played, 'Played'], [winPct, 'Win %'], [stats.currentStreak, 'Current streak'], [stats.maxStreak, 'Best streak']]
    for (const [value, label] of figures) {
        const cell = el('div', 'stat')
        cell.appendChild(el('strong', undefined, String(value)))
        cell.appendChild(el('span', undefined, label))
        numbers.appendChild(cell)
    }
    block.appendChild(numbers)
    block.appendChild(el('h2', undefined, 'Guess distribution'))
    const most = Math.max(1, ...stats.distribution)
    stats.distribution.forEach((count, i) => {
        const row = el('div', 'dist-row')
        row.appendChild(el('span', 'dist-label', String(i + 1)))
        const bar = el('span', `dist-bar${highlight === i + 1 ? ' current' : ''}`, String(count))
        bar.style.width = `${Math.max(8, Math.round(count * 100 / most))}%`
        row.appendChild(bar)
        block.appendChild(row)
    })
    return block
}

// ── Landing ───────────────────────────────────────────────────────────────────────────────────────

const renderLanding = async (): Promise<void> => {
    const landing = el('section', 'landing')
    const art = el('img')
    art.src = 'landing.svg'
    art.alt = TITLE
    landing.appendChild(art)
    const subtitle = el('p', 'game-of-the-day', `Guess the word of the day in ${MAX_ATTEMPTS} tries`)
    landing.appendChild(subtitle)
    const play = button('primary', 'PLAY', () => go(ESpaScreen.GAME))
    play.disabled = true
    landing.appendChild(play)
    const links = el('div', 'links')
    links.appendChild(button('secondary', 'How to play', () => go(ESpaScreen.HELP)))
    links.appendChild(button('secondary', 'Statistics', () => go(ESpaScreen.STATS)))
    landing.appendChild(links)
    app.replaceChildren(landing)

    try {
        const today = await getToday()
        if (isError(today)) {
            subtitle.textContent = today.message
            subtitle.classList.add('error')
            return
        }
        subtitle.textContent = `Game #${today.number} · ${today.length} letters, ${today.maxAttempts} tries`
        const saved = loadGame(today.date, today.number)
        play.textContent = saved.over ? "TODAY'S RESULT" : saved.guesses.length ? 'CONTINUE' : 'PLAY'
        play.disabled = false
    }
    catch {
        subtitle.textContent = 'Wordmaster cannot be reached. Check your connection.'
        subtitle.classList.add('error')
    }
}

// ── Help ──────────────────────────────────────────────────────────────────────────────────────────

const exampleRow = (word: string, hinted: number, hint: EHint): HTMLElement => {
    const row = el('div', 'row example')
    Array.from(word).forEach((letter, i) => row.appendChild(el('div', `tile${i === hinted ? ` ${hint}` : ' filled'}`, letter)))
    return row
}

const renderHelp = (): void => {
    const page = el('section', 'page')
    page.appendChild(el('h2', undefined, 'How to play'))
    page.appendChild(el('p', undefined, `Guess the word of the day in ${MAX_ATTEMPTS} tries. Each guess must be a Spanish word of ${WORD_LENGTH} letters; accents do not count, and Ñ is a letter of its own.`))
    page.appendChild(el('p', undefined, 'After each guess, the colour of the tiles tells you how close you are:'))
    page.appendChild(exampleRow('DUQUE', 0, EHint.CORRECT))
    page.appendChild(el('p', undefined, 'D is in the word and in the right place.'))
    page.appendChild(exampleRow('PERRO', 1, EHint.PRESENT))
    page.appendChild(el('p', undefined, 'E is in the word, somewhere else.'))
    page.appendChild(exampleRow('GATOS', 3, EHint.ABSENT))
    page.appendChild(el('p', undefined, 'O is not in the word.'))
    page.appendChild(el('p', undefined, 'A guess that is not a word does not use a try. There is a new word every day, the same for everybody.'))
    app.replaceChildren(header('How to play'), page)
}

// ── Statistics screen ─────────────────────────────────────────────────────────────────────────────

const renderStats = (): void => {
    const page = el('section', 'page')
    page.appendChild(el('h2', undefined, 'Statistics'))
    page.appendChild(statsBlock(loadStats()))
    app.replaceChildren(header('Statistics'), page)
}

// ── Game ──────────────────────────────────────────────────────────────────────────────────────────
/*
    The game screen's state. 'game' is undefined while another screen is shown; 'round' counts the game screens
    opened, so that a timer of a screen already left does nothing.
*/
let game: IStoredGame | undefined
let typed = ''
let busy = false
let round = 0
const board = el('div', 'board')
const keyboard = el('div', 'keyboard')

const tileClass = (hint: EHint | undefined, letter: string): string =>
    `tile${hint ? ` ${hint}` : letter ? ' filled' : ''}`

const paintBoard = (reveal?: number): void => {
    if (!game) return
    const rows: HTMLElement[] = []
    for (let r = 0; r < MAX_ATTEMPTS; r++) {
        const row = el('div', 'row')
        const done = r < game.guesses.length
        const current = r === game.guesses.length && !game.over
        const letters = Array.from(done ? game.guesses[r] : current ? typed : '')
        for (let i = 0; i < WORD_LENGTH; i++) {
            const letter = letters[i] ?? ''
            const tile = el('div', tileClass(done ? game.hints[r][i] : undefined, letter), letter)
            if (current && i === letters.length) tile.classList.add('active')
            if (r === reveal) {
                tile.classList.add('reveal')
                tile.style.animationDelay = `${i * FLIP_STEP_MS}ms`
            }
            row.appendChild(tile)
        }
        rows.push(row)
    }
    board.replaceChildren(...rows)
}

const paintKeyboard = (): void => {
    if (!game) return
    const hints = letterHints(game)
    const rows = KEY_ROWS.map(keys => {
        const row = el('div', 'key-row')
        for (const key of keys) {
            switch (key) {
                case ENTER:
                    row.appendChild(button('key wide', '✓', () => void submit(), 'Enter'))
                    break
                case DELETE:
                    row.appendChild(button('key wide', '⌫', () => removeLetter(), 'Delete'))
                    break
                default: {
                    const hint = hints.get(key)
                    row.appendChild(button(`key${hint ? ` ${hint}` : ''}`, key, () => addLetter(key)))
                }
            }
        }
        return row
    })
    keyboard.replaceChildren(...rows)
}

const shakeCurrentRow = (): void => {
    if (!game) return
    const row = board.children[game.guesses.length] as HTMLElement | undefined
    if (!row) return
    row.classList.remove('shake')
    void row.offsetWidth          // restart the animation
    row.classList.add('shake')
}

const addLetter = (letter: string): void => {
    if (!game || busy || game.over || Array.from(typed).length >= WORD_LENGTH) return
    typed += letter
    paintBoard()
}

const removeLetter = (): void => {
    if (!game || busy || game.over || !typed) return
    typed = Array.from(typed).slice(0, -1).join('')
    paintBoard()
}

const share = async (finished: IStoredGame): Promise<void> => {
    const text = shareText(finished, window.location.href.split('#')[0])
    try {
        if (navigator.share) {
            await navigator.share({ text })
            return
        }
        await navigator.clipboard.writeText(text)
        toast('Result copied')
    }
    catch {
        // the user closed the share sheet, or the clipboard is refused: nothing to say
    }
}

// RF5: the end of the game, its word (with the RAE link, D15) and the player's statistics.
const endSheet = (finished: IStoredGame): void => {
    const sheet = el('div', 'sheet')
    const panel = el('section', 'sheet-panel')
    panel.setAttribute('role', 'dialog')
    panel.appendChild(el('h2', undefined, finished.won ? (finished.guesses.length === 1 ? 'Unbelievable!' : 'Well done!') : 'Next time!'))
    if (finished.solution) {
        panel.appendChild(el('p', 'solution-label', 'The word was'))
        panel.appendChild(el('p', 'solution', finished.solution.display.toUpperCase()))
        const rae = el('a', 'rae', 'Look it up in the RAE dictionary')
        rae.href = finished.solution.raeUrl
        rae.target = '_blank'
        rae.rel = 'noopener noreferrer'
        panel.appendChild(rae)
    }
    panel.appendChild(statsBlock(loadStats(), finished.won ? finished.guesses.length : undefined))
    const actions = el('div', 'links')
    actions.appendChild(button('primary', 'SHARE', () => void share(finished)))
    actions.appendChild(button('secondary', 'Close', () => sheet.remove()))
    panel.appendChild(actions)
    panel.appendChild(el('p', 'game-of-the-day', 'A new word tomorrow.'))
    sheet.appendChild(panel)
    sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.remove() })
    document.body.appendChild(sheet)
}

const submit = async (): Promise<void> => {
    const playing = game
    if (!playing || busy || playing.over) return
    if (Array.from(typed).length < WORD_LENGTH) {
        toast('Not enough letters')
        shakeCurrentRow()
        return
    }
    const myRound = round
    busy = true
    try {
        const reply = await postGuess({ date: playing.date, guesses: [...playing.guesses, typed] })
        if (myRound !== round) return
        if (isError(reply)) {
            if (reply.error === EApiError.DAY_OVER) {
                toast('A new word is out!')
                busy = false
                await renderGame()
                return
            }
            toast(reply.message, 3000)
            return
        }
        if (!reply.accepted) {
            toast(reply.rejection ? REJECTION_TEXT[reply.rejection] : 'Not accepted')
            shakeCurrentRow()
            return
        }
        const row = playing.guesses.length
        playing.guesses.push(typed)
        playing.hints.push(reply.hints ?? [])
        typed = ''
        if (reply.over) {
            playing.over = true
            playing.won = reply.won
            playing.solution = reply.solution
            saveStats(withFinishedGame(loadStats(), playing))
        }
        saveGame(playing)
        paintBoard(row)
        // The keyboard and the end are told once the row has turned, not before.
        setTimeout(() => {
            if (myRound !== round) return
            paintKeyboard()
            if (!playing.over) return
            if (playing.won) toast(PRAISE[playing.guesses.length - 1] ?? 'Well done')
            setTimeout(() => { if (myRound === round) endSheet(playing) }, 900)
        }, FLIP_STEP_MS * (WORD_LENGTH - 1) + FLIP_MS)
    }
    catch {
        toast('Wordmaster cannot be reached. Check your connection.', 3000)
    }
    finally {
        if (myRound === round) busy = false
    }
}

const renderGame = async (): Promise<void> => {
    const myRound = ++round
    game = undefined
    typed = ''
    busy = false
    const shell = el('section', 'game')
    app.replaceChildren(header(TITLE), shell)
    let today: IToday
    try {
        const reply = await getToday()
        if (myRound !== round) return
        if (isError(reply)) {
            shell.replaceChildren(message(reply.message))
            return
        }
        today = reply
    }
    catch {
        shell.replaceChildren(message('Wordmaster cannot be reached. Check your connection.'))
        return
    }
    const title = app.querySelector('.bar h1')
    if (title) title.textContent = `${TITLE} #${today.number}`
    game = loadGame(today.date, today.number)
    shell.replaceChildren(board, keyboard)
    paintBoard()
    paintKeyboard()
    if (game.over) endSheet(game)
}

// The physical keyboard (RF3): letters (accented vowels and ñ included), Enter and Backspace.
document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (!game || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.sheet')) return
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

// ── Router ────────────────────────────────────────────────────────────────────────────────────────

const leaveGame = (): void => {
    round++
    game = undefined
}

const render = (): void => {
    document.querySelector('.sheet')?.remove()
    switch (screenOf(window.location.hash)) {
        case ESpaScreen.GAME:
            void renderGame()
            break
        case ESpaScreen.STATS:
            leaveGame()
            renderStats()
            break
        case ESpaScreen.HELP:
            leaveGame()
            renderHelp()
            break
        default:
            leaveGame()
            void renderLanding()
    }
}

window.addEventListener('hashchange', render)
render()
