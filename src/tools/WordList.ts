import { WORD_LENGTH } from '../common/WordmasterTypes'
import { normalizeWord } from '../common/Engine'
import { expand, parseAff, parseDic } from './Hunspell'

/*
    RLA-ES → Wordmaster's two lists (PRD D17):
    - solutions: the base forms (the stems of the .dic: no plurals, no conjugated verb), 5 letters once normalized;
    - guesses: every form of 5 letters (plurals, feminines, every conjugation), minus the solutions.
    Proper nouns and acronyms (a stem with a capital) are left out of both. A form is kept as written (lowercase,
    with its accents: the RAE link, D15); two forms that normalize to the same word keep the first one seen, and a
    solution's form wins over a guess's.

    Each list is the forms as written, one per line, sorted by their normalized word: the importer normalizes them
    again, as it does with any list (parseWordList).
*/
export const buildWordList = (dicText: string, affText: string): [string[], string[]] => {
    const affixes = parseAff(affText)
    const entries = parseDic(dicText).filter(e => e.stem === e.stem.toLowerCase())
    const solutions = new Map<string, string>()
    const guesses = new Map<string, string>()
    const keep = (target: Map<string, string>, form: string): void => {
        const word = normalizeWord(form)
        if (word && word.length === WORD_LENGTH && !target.has(word)) target.set(word, form.toLowerCase().normalize('NFC'))
    }
    /*
        The .dic also lists many inflected forms as entries of their own, without flags: irregular conjugations
        (darán, diera, estoy), imperatives with their pronouns (ámala, dadle, amaos), abbreviations (aprox, geogr).
        A stem is a base form only when it has flags of its own (a noun with its plural, a verb with its
        conjugations) and it is not a plural that another entry already gives. A heuristic: it also drops good
        invariable words (ahora, desde, atlas, enero, marzo), which stay as valid guesses.
    */
    const derivedFrom = new Map<string, string>()
    for (const entry of entries) {
        for (const form of expand(entry, affixes)) if (form !== entry.stem && !derivedFrom.has(form)) derivedFrom.set(form, entry.stem)
    }
    const flagsOf = new Map<string, string>()
    for (const entry of entries) flagsOf.set(entry.stem, (flagsOf.get(entry.stem) ?? '') + entry.flags)
    const isBaseForm = (stem: string): boolean => {
        if (!flagsOf.get(stem)) return false
        const source = derivedFrom.get(stem)
        if (source === undefined) return true
        return !(stem.endsWith('s') && !source.endsWith('s'))
    }
    for (const entry of entries) if (isBaseForm(entry.stem)) keep(solutions, entry.stem)
    for (const entry of entries) {
        for (const form of expand(entry, affixes)) {
            const word = normalizeWord(form)
            if (word && !solutions.has(word)) keep(guesses, form)
        }
    }
    const sorted = (m: Map<string, string>): string[] => [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, display]) => display)
    return [sorted(solutions), sorted(guesses)]
}
