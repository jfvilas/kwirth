import { EGuessRejection, EHint, MAX_ATTEMPTS, WORD_LENGTH } from '../common/WordmasterTypes'

/*
    What the game of the day (main.ts) and the party rooms (Party.ts) draw alike: the DOM helpers, the toast, the
    board and the keyboard.
*/

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined) node.textContent = text
    return node
}

export const button = (className: string, text: string, onClick: () => void, label?: string): HTMLButtonElement => {
    const b = el('button', className, text)
    b.type = 'button'
    if (label) b.setAttribute('aria-label', label)
    b.addEventListener('click', onClick)
    return b
}

/*
    The icons of the buttons: the paths of MUI's icons (Material Icons, Apache-2.0), drawn on a 24×24 box, so that
    the page looks like Kwirth's console without carrying MUI.
*/
export const ICON_BACK = 'M17.77 3.77 16 2 6 12l10 10 1.77-1.77L9.54 12z'                                    // ArrowBackIosNew
export const ICON_HELP = 'M11 18h2v-2h-2zm1-16C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2m0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8m0-14c-2.21 0-4 1.79-4 4h2c0-1.1.9-2 2-2s2 .9 2 2c0 2-3 1.75-3 5h2c0-2.25 3-2.5 3-5 0-2.21-1.79-4-4-4'  // HelpOutline
export const ICON_STATS = 'M4 9h4v11H4zm12 4h4v7h-4zm-6-9h4v16h-4z'                                         // BarChart
export const ICON_CLOSE = 'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z'  // Close

const SVG_NS = 'http://www.w3.org/2000/svg'

export const iconButton = (path: string, onClick: () => void, label: string): HTMLButtonElement => {
    const b = button('icon-button', '', onClick, label)
    const svg = document.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('focusable', 'false')
    const shape = document.createElementNS(SVG_NS, 'path')
    shape.setAttribute('d', path)
    svg.appendChild(shape)
    b.appendChild(svg)
    return b
}

let toastTimer: ReturnType<typeof setTimeout> | undefined
export const toast = (text: string, ms = 1800): void => {
    document.querySelector('.toast')?.remove()
    if (toastTimer) clearTimeout(toastTimer)
    const node = el('div', 'toast', text)
    node.setAttribute('role', 'status')
    document.body.appendChild(node)
    toastTimer = setTimeout(() => node.remove(), ms)
}

// The keyboard of the Spanish layout (RF2): enter at the left of the bottom row, delete at its right.
export const ENTER = 'ENTER'
export const DELETE = 'DELETE'
const KEY_ROWS: string[][] = [
    ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
    ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'Ñ'],
    [ENTER, 'Z', 'X', 'C', 'V', 'B', 'N', 'M', DELETE]
]

export const REJECTION_TEXT: Record<EGuessRejection, string> = {
    [EGuessRejection.NOT_A_WORD]: 'Not in the word list',
    [EGuessRejection.LENGTH]: `Words of ${WORD_LENGTH} letters`,
    [EGuessRejection.ALPHABET]: 'Letters only'
}

// How long the flip of a revealed row takes, letter after letter (keep in step with styles.css).
export const FLIP_MS = 300
export const FLIP_STEP_MS = 250

// A game as the board draws it: the accepted guesses, their hints, and whether it is over.
export interface IBoardGame {
    guesses: string[]
    hints: EHint[][]
    over: boolean
}

const tileClass = (hint: EHint | undefined, letter: string): string =>
    `tile${hint ? ` ${hint}` : letter ? ' filled' : ''}`

/*
    The row being typed: a letter or '' per tile, and the cursor, the tile the next letter goes to (WORD_LENGTH: none,
    the row is full). The player may touch a tile of the row to move the cursor there and write that letter.
*/
export const emptyRow = (): string[] => new Array<string>(WORD_LENGTH).fill('')

export const rowComplete = (row: string[]): boolean => row.every(letter => letter !== '')

// The first empty tile after 'from', else the first one before it; WORD_LENGTH if the row is full.
const nextEmpty = (row: string[], from: number): number => {
    const after = row.findIndex((letter, i) => i > from && letter === '')
    if (after >= 0) return after
    const before = row.findIndex(letter => letter === '')
    return before >= 0 ? before : WORD_LENGTH
}

// A letter at the cursor; the new cursor. A full row (no cursor) takes none.
export const typeLetter = (row: string[], cursor: number, letter: string): number => {
    if (cursor < 0 || cursor >= WORD_LENGTH) return cursor
    row[cursor] = letter
    return nextEmpty(row, cursor)
}

// Delete: the cursor's letter, or else the one at its left, where the cursor goes; the new cursor.
export const eraseLetter = (row: string[], cursor: number): number => {
    if (cursor < WORD_LENGTH && row[cursor]) {
        row[cursor] = ''
        return cursor
    }
    if (cursor <= 0) return cursor
    row[cursor - 1] = ''
    return cursor - 1
}

/*
    The 6×5 board; 'reveal' is the row that flips now. 'attempts': the rows of the board (a party round may have fewer
    than the day's game). 'typed' and 'cursor': the row being typed (above); 'pick': a tile of it touched.
*/
export const paintBoardOf = (board: HTMLElement, game: IBoardGame, typed: string[], reveal?: number, attempts: number = MAX_ATTEMPTS, cursor = -1, pick?: (tile: number) => void): void => {
    const rows: HTMLElement[] = []
    for (let r = 0; r < attempts; r++) {
        const row = el('div', 'row')
        const done = r < game.guesses.length
        const current = r === game.guesses.length && !game.over
        const letters = done ? Array.from(game.guesses[r]) : current ? typed : []
        for (let i = 0; i < WORD_LENGTH; i++) {
            const letter = letters[i] ?? ''
            const tile = el('div', tileClass(done ? game.hints[r][i] : undefined, letter), letter)
            if (current && i === cursor) tile.classList.add('active')
            if (current && pick) {
                tile.classList.add('pickable')
                tile.addEventListener('click', () => pick(i))
            }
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

// The best hint each letter has had: what the keyboard paints (CORRECT beats PRESENT beats ABSENT).
const RANK: Record<EHint, number> = { [EHint.ABSENT]: 1, [EHint.PRESENT]: 2, [EHint.CORRECT]: 3 }

export const letterHints = (game: Pick<IBoardGame, 'guesses' | 'hints'>): Map<string, EHint> => {
    const best = new Map<string, EHint>()
    game.guesses.forEach((guess, row) => {
        Array.from(guess).forEach((letter, i) => {
            const hint = game.hints[row]?.[i]
            if (!hint) return
            const current = best.get(letter)
            if (!current || RANK[hint] > RANK[current]) best.set(letter, hint)
        })
    })
    return best
}

export interface IKeyHandlers {
    letter: (letter: string) => void
    enter: () => void
    remove: () => void
}

export const paintKeyboardOf = (keyboard: HTMLElement, game: Pick<IBoardGame, 'guesses' | 'hints'>, on: IKeyHandlers): void => {
    const hints = letterHints(game)
    const rows = KEY_ROWS.map(keys => {
        const row = el('div', 'key-row')
        for (const key of keys) {
            switch (key) {
                case ENTER:
                    row.appendChild(button('key wide', '✓', on.enter, 'Enter'))
                    break
                case DELETE:
                    row.appendChild(button('key wide', '⌫', on.remove, 'Delete'))
                    break
                default: {
                    const hint = hints.get(key)
                    row.appendChild(button(`key${hint ? ` ${hint}` : ''}`, key, () => on.letter(key)))
                }
            }
        }
        return row
    })
    keyboard.replaceChildren(...rows)
}

export const shakeRow = (board: HTMLElement, index: number): void => {
    const row = board.children[index] as HTMLElement | undefined
    if (!row) return
    row.classList.remove('shake')
    void row.offsetWidth          // restart the animation
    row.classList.add('shake')
}
