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

// The 6×5 board; 'reveal' is the row that flips now.
// 'attempts': the rows of the board (a party round may have fewer than the day's game).
export const paintBoardOf = (board: HTMLElement, game: IBoardGame, typed: string, reveal?: number, attempts: number = MAX_ATTEMPTS): void => {
    const rows: HTMLElement[] = []
    for (let r = 0; r < attempts; r++) {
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
