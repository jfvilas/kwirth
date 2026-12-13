import { WORD_LENGTH } from '../common/WordmasterTypes'
import { normalizeWord } from '../common/Engine'
import { IAffix, expand, parseAff, parseDic } from './Hunspell'

/*
    RLA-ES → Wordmaster's two lists (PRD D17):
    - solutions: the base forms (the stems of the .dic: no plurals, no conjugated verb), 5 letters once normalized;
    - guesses: every form of 5 letters (plurals, feminines), minus the solutions.
    Proper nouns and acronyms (a stem with a capital) are left out of both. A form is kept as written (lowercase,
    with its accents: the RAE link, D15); two forms that normalize to the same word keep the first one seen, and a
    solution's form wins over a guess's.
    ⛔ No verb conjugations (the user, 2026-12-13: «no valen»): of a verb only its infinitive. See isConjugation and
    the loose forms below.

    Each list is the forms as written, one per line, sorted by their normalized word: the importer normalizes them
    again, as it does with any list (parseWordList).
*/

/*
    A suffix flag of the verbs: every rule starts from an infinitive (its condition ends in 'r') and it does not make
    words that take a plural. That is the conjugation (R, E, I, X), the participle (D) and the forms with pronouns
    on (À…ú: ámala, dándome); and not the nouns and adjectives made from a verb (A -ción, B -dura, P -miento,
    Q -ión, T -ble), whose every rule goes on with the plural.
*/
const isConjugation = (affix: IAffix): boolean =>
    !affix.prefix && affix.rules.length > 0
    && affix.rules.every(rule => /r\]?\$$/.test(rule.condition.source))
    && affix.rules.some(rule => !rule.continuation)

/*
    verbFormsOnly: the words that are only ever a conjugated form of a verb, from another source (the Spanish
    Wiktionary: tools/rla-es.mjs). The .dic lists many such forms as loose entries without flags (darán, diera,
    estoy, andan), among good invariable words without flags (ahora, desde, atlas): only that source tells them apart.
*/
// The .dic's loose entries: a stem with no flags at all, in lowercase (ahora, desde, atlas, darán, aprox).
export const looseEntries = (dicText: string): Set<string> => {
    const flagged = new Set(parseDic(dicText).filter(e => e.flags).map(e => e.stem))
    return new Set(parseDic(dicText).filter(e => !e.flags && e.stem === e.stem.toLowerCase() && !flagged.has(e.stem)).map(e => e.stem))
}

export const buildWordList =(dicText: string, affText: string, verbFormsOnly: Set<string> = new Set()): [string[], string[]] => {
    const affixes = parseAff(affText)
    const conjugations = new Set([...affixes.entries()].filter(([, affix]) => isConjugation(affix)).map(([flag]) => flag))
    const all = parseDic(dicText).filter(e => e.stem === e.stem.toLowerCase())
    // the flags, as the .dic gives them, say whether a stem is a base form (an infinitive has its conjugation flags)
    const flagsOf = new Map<string, string>()
    for (const entry of all) flagsOf.set(entry.stem, (flagsOf.get(entry.stem) ?? '') + entry.flags)
    const entries = all
        .filter(e => e.flags || !verbFormsOnly.has(e.stem.normalize('NFC')))
        .map(e => ({ stem: e.stem, flags: Array.from(e.flags).filter(flag => !conjugations.has(flag)).join('') }))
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
        invariable words (ahora, desde, atlas, enero, marzo), which stay as valid guesses. The loose conjugations
        that verbFormsOnly names are gone already; the rest stay as valid guesses.
    */
    const derivedFrom = new Map<string, string>()
    for (const entry of entries) {
        for (const form of expand(entry, affixes)) if (form !== entry.stem && !derivedFrom.has(form)) derivedFrom.set(form, entry.stem)
    }
    /*
        ⛔ A plural is never a solution (the user, 2026-12-13). Some plurals are entries of their own, with flags of
        their own, which no plural rule gives (the plural of a word in -s: buses, meses): a stem in -es or -s whose
        singular, without it, is another entry is one; -s only after an unaccented vowel (casa → casas). Exact
        letters: galés and danés are not gal and dan, and revés is not revé.
    */
    const isPluralOfEntry = (stem: string): boolean =>
        (stem.endsWith('es') && flagsOf.has(stem.slice(0, -2))) || (/[aeiou]s$/.test(stem) && flagsOf.has(stem.slice(0, -1)))
    const isBaseForm = (stem: string): boolean => {
        if (!flagsOf.get(stem) || isPluralOfEntry(stem)) return false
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
