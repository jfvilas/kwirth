import { WORD_LENGTH } from '../common/WordmasterTypes'
import { normalizeWord } from '../common/Engine'

/*
    Wiktionary → Wordmaster's second list: VALID GUESSES ONLY (the user's decision, 2026-12-13). The daily word keeps
    coming from RLA-ES's solutions; Wiktionary only widens what a player may type (pesto, biota, pibes…).

    The input is the Spanish Wiktionary as wiktextract extracts it (kaikki.org/eswiktionary, one JSON object per
    line). Kept: the Spanish entries (lang_code 'es') that are not a proper noun, an abbreviation, an affix, a symbol
    or a phrase, written in lowercase; the entry's word and every form it lists (plurals, feminines).
    ⛔ No verb conjugations (the user, 2026-12-13: «no valen»): of a verb only its infinitive (the lemma) is kept; a
    page that is a conjugated form of a verb, a participle and the forms a verb lists (its conjugation) are left out.
    A form is kept as written (lowercase, with its accents: the RAE link, D15) when it has 5 letters once normalized;
    two forms that normalize to the same word keep the first one seen. The words already given by RLA-ES are left
    out: they are in its lists, with its own marks.

    The list is the forms as written, one per line, sorted by their normalized word: the importer normalizes them
    again, as it does with any list (parseWordList).
*/

// The parts of speech that are not common words: what a player could type but should not be told is Spanish.
// A participle is a verb form too.
const EXCLUDED_POS = new Set(['name', 'abbrev', 'phrase', 'proverb', 'prefix', 'suffix', 'infix', 'interfix', 'affix',
    'symbol', 'character', 'punct', 'unknown', 'participle'])
const VERB_POS = 'verb'
const FORM_OF_TAG = 'form-of'

const fieldOf = (value: unknown, key: string): unknown =>
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined

const textOf = (value: unknown, key: string): string | undefined => {
    const field = fieldOf(value, key)
    return typeof field === 'string' ? field : undefined
}

// One line of the extraction, parsed; a line that is no JSON is nothing.
const entryOf = (line: string): unknown => {
    try {
        return JSON.parse(line)
    }
    catch {
        return undefined
    }
}

const hasFormOfTag =(value: unknown): boolean => {
    const tags = fieldOf(value, 'tags')
    return Array.isArray(tags) && tags.includes(FORM_OF_TAG)
}

// A page that is a form of another word (a plural, a conjugation): tagged so itself, or in any of its senses.
const isFormOf = (entry: unknown): boolean => {
    const senses = fieldOf(entry, 'senses')
    return hasFormOfTag(entry) || (Array.isArray(senses) && senses.some(hasFormOfTag))
}

// The words of one line of the extraction: its own and those of its forms. None when the line is not kept.
export const wordsOfEntry = (line: string): string[] => {
    let entry: unknown
    try {
        entry = JSON.parse(line)
    }
    catch {
        return []
    }
    if (textOf(entry, 'lang_code') !== 'es') return []
    const pos = textOf(entry, 'pos') ?? 'unknown'
    if (EXCLUDED_POS.has(pos)) return []
    const word = textOf(entry, 'word')
    if (!word || word !== word.toLowerCase()) return []
    if (pos === VERB_POS) return isFormOf(entry) ? [] : [word]
    const forms = fieldOf(entry, 'forms')
    const formWords = Array.isArray(forms) ? forms.map(f => textOf(f, 'form')).filter((f): f is string => !!f && f === f.toLowerCase()) : []
    return [word, ...formWords]
}

// A Spanish page that is a conjugated form of a verb, or a participle: its word as written (lowercase, NFC).
const verbFormOfEntry = (line: string): string | undefined => {
    const entry = entryOf(line)
    if (textOf(entry, 'lang_code') !== 'es') return undefined
    const pos = textOf(entry, 'pos')
    if (!(pos === 'participle' || (pos === VERB_POS && isFormOf(entry)))) return undefined
    const word = (textOf(entry, 'word') ?? '').toLowerCase().normalize('NFC')
    return word || undefined
}

/*
    The words that are only ever a verb form: a page of a conjugated form or a participle, and no other page of a
    kept word (a noun, an adjective, an infinitive…) nor a form one lists. For RLA-ES's loose entries (WordList.ts).
    Words as written, accents included: the form desdé does not take desde away.
*/
export const verbFormsOnly = (lines: Iterable<string>): Set<string> => {
    const verbForms = new Set<string>()
    const others = new Set<string>()
    for (const line of lines) {
        const verbForm = verbFormOfEntry(line)
        if (verbForm) verbForms.add(verbForm)
        for (const form of wordsOfEntry(line)) others.add(form.toLowerCase().normalize('NFC'))
    }
    return new Set([...verbForms].filter(word => !others.has(word)))
}

// A Spanish page that is a lemma (no form of another word) of a common part of speech, or an infinitive.
const LEMMA_POS = new Set(['noun', 'adj', 'adv', 'prep', 'conj', 'pron', 'intj', 'num', 'det', 'article'])
const INFINITIVE = /(ar|er|ir|ír)$/

// The tags of a sense that is not standard Spanish: a register, or a region (Wiktionary writes them capitalized).
const MARKED_TAGS = new Set(['colloquial', 'outdated', 'obsolete', 'archaic', 'dated', 'rare', 'slang', 'vulgar', 'derogatory', 'Lunfardo', 'no-gloss'])
const STANDARD_REGIONS = new Set(['Spain'])
const isStandardSense = (sense: unknown): boolean => {
    const tags = fieldOf(sense, 'tags')
    if (!Array.isArray(tags)) return true
    return !tags.some(tag => typeof tag === 'string' && (MARKED_TAGS.has(tag) || (/^[A-Z]/.test(tag) && !STANDARD_REGIONS.has(tag))))
}

/*
    The words that are a lemma and never a form of another word: a page of a lemma (a noun, an adverb, a
    preposition…, or an infinitive) with at least one sense of standard Spanish, and no page of a form (a plural, a
    conjugation, a participle). RLA-ES's loose entries (ahora, desde, enero) may be a solution only when they are one
    of these (tools/rla-es.mjs): vamos, genes and darse (forms), depto and aprox (colloquial only) are not.
    Words as written, lowercase, accents included: desdé (a form) is not desde.
*/
export const lemmasOnly = (lines: Iterable<string>): Set<string> => {
    const lemmas = new Set<string>()
    const forms = new Set<string>()
    for (const line of lines) {
        const entry = entryOf(line)
        if (textOf(entry, 'lang_code') !== 'es') continue
        const word = (textOf(entry, 'word') ?? '').normalize('NFC')
        if (!word || word !== word.toLowerCase()) continue
        const pos = textOf(entry, 'pos') ?? 'unknown'
        const senses = fieldOf(entry, 'senses')
        const standard = !Array.isArray(senses) || senses.length === 0 || senses.some(isStandardSense)
        if (isFormOf(entry) || pos === 'participle') forms.add(word)
        else if (standard && (LEMMA_POS.has(pos) || (pos === VERB_POS && INFINITIVE.test(word)))) lemmas.add(word)
    }
    return new Set([...lemmas].filter(word => !forms.has(word)))
}

export const buildWiktionaryGuesses = (lines: Iterable<string>, known: Set<string>): string[] => {
    const guesses = new Map<string, string>()
    for (const line of lines) {
        for (const form of wordsOfEntry(line)) {
            const word = normalizeWord(form)
            if (word && word.length === WORD_LENGTH && !known.has(word) && !guesses.has(word)) guesses.set(word, form.toLowerCase().normalize('NFC'))
        }
    }
    return [...guesses.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, display]) => display)
}
