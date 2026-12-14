import { EHint, WORD_LENGTH } from './WordmasterTypes'

/*
    The game's rules, pure: the back scores with them, the tests prove them, and the SPA may use them to paint
    (never to know the solution, which it does not have).
*/

const VOWELS = 'AEIOU'
const LETTER = /^[A-ZÑ]$/

/*
    D3: Spanish alphabet of 27 letters. Accents and the diaeresis are dropped (Á→A, Ü→U), Ñ stays a letter of its
    own, everything uppercase. Anything else (a digit, a space inside, Ç, a mark on a consonant) is not a word of
    this game: undefined. Surrounding blanks are forgiven.
*/
export const normalizeWord = (raw: string): string | undefined => {
    const text = raw.trim().normalize('NFC')
    if (text.length === 0) return undefined
    let out = ''
    for (const original of text) {
        // Letter by letter: uppercasing the whole text would turn ß into SS and smuggle in a letter it never had.
        const char = original.toUpperCase()
        if (char.length !== 1) return undefined
        if (char === 'Ñ') {
            out += char
            continue
        }
        const decomposed = char.normalize('NFD')
        const base = decomposed[0]
        // A mark is only forgiven on a vowel: á, é, í, ó, ú, ü (and their grave/circumflex cousins, harmless).
        if (decomposed.length > 1 && !VOWELS.includes(base)) return undefined
        if (!LETTER.test(base)) return undefined
        out += base
    }
    return out
}

/*
    D1: the usual rule for repeated letters. First every letter in its place is CORRECT; then each remaining letter
    is PRESENT only as many times as it is still unmatched in the solution, ABSENT after that.
    Both words must be normalized and of the same length.
*/
export const scoreGuess = (guess: string, solution: string): EHint[] => {
    if (guess.length !== solution.length) throw new Error(`Cannot score '${guess}' against a word of ${solution.length} letters`)
    const hints: EHint[] = new Array(guess.length).fill(EHint.ABSENT)
    const unmatched = new Map<string, number>()
    for (let i = 0; i < guess.length; i++) {
        if (guess[i] === solution[i]) {
            hints[i] = EHint.CORRECT
        }
        else {
            unmatched.set(solution[i], (unmatched.get(solution[i]) ?? 0) + 1)
        }
    }
    for (let i = 0; i < guess.length; i++) {
        if (hints[i] === EHint.CORRECT) continue
        const left = unmatched.get(guess[i]) ?? 0
        if (left > 0) {
            hints[i] = EHint.PRESENT
            unmatched.set(guess[i], left - 1)
        }
    }
    return hints
}

export const isPlayableWord = (word: string): boolean => normalizeWord(word) === word && word.length === WORD_LENGTH

// D15: the DLE entry of a word, as written (accents included) so that the dictionary finds it.
export const raeUrl = (display: string): string => `https://dle.rae.es/${encodeURIComponent(display.toLowerCase())}`
