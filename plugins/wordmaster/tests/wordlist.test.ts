import { test } from 'node:test'
import assert from 'node:assert/strict'
import { expand, parseAff, parseDic } from '../src/tools/Hunspell'
import { buildWordList } from '../src/tools/WordList'
import { buildWiktionaryGuesses, solutionLemmas, verbFormsOnly, wordsOfEntry } from '../src/tools/Wiktionary'
import { decodeMsgpack, zipfTable } from '../src/tools/Frequency'

/*
    F5: the hunspell reader and the RLA-ES → lists heuristic, on a tiny .aff/.dic written the way es_ES's are.
*/

const AFF = [
    'SET UTF-8',
    'FLAG UTF-8',
    '# plural: -s after a vowel, -es after a consonant',
    'SFX S Y 2',
    'SFX S 0 s [aeiouáéó]',
    'SFX S 0 es [^aeiouáéó]',
    '# feminine, which takes the plural on top',
    'SFX G Y 1',
    'SFX G o a/S o',
    '# a verb in -ar: two forms',
    'SFX R Y 2',
    'SFX R ar o ar',
    'SFX R ar amos ar',
    '# a prefix that crosses with the suffixes',
    'PFX D Y 1',
    'PFX D 0 des .',
    ''
].join('\n')

const DIC = [
    '12',
    'gato/GS',
    'gatos',
    'papel/S',
    'atar/RD',
    'darán',
    'Lucas',
    'ONU',
    'atlas',
    'cenas/S',
    'cena/S',
    'mesa/S',
    'mesas/S'
].join('\n')

test('aff: suffixes and prefixes, with strip, add, continuation and condition', () => {
    const affixes = parseAff(AFF)
    assert.equal(affixes.size, 4)
    assert.equal(affixes.get('S')?.rules.length, 2)
    assert.equal(affixes.get('G')?.rules[0].continuation, 'S')
    assert.equal(affixes.get('D')?.prefix, true)
    assert.equal(affixes.get('D')?.cross, true)
    assert.equal(affixes.get('R')?.rules[0].strip, 'ar')
})

test('dic: the count line skipped, stems with and without flags', () => {
    const entries = parseDic(DIC)
    assert.equal(entries.length, 12)
    assert.deepEqual(entries[0], { stem: 'gato', flags: 'GS' })
    assert.deepEqual(entries[1], { stem: 'gatos', flags: '' })
})

test('expand: plural, feminine plus its plural, conjugation, a prefix crossing with them', () => {
    const affixes = parseAff(AFF)
    assert.deepEqual(expand({ stem: 'gato', flags: 'GS' }, affixes).sort(), ['gata', 'gatas', 'gato', 'gatos'])
    assert.deepEqual(expand({ stem: 'papel', flags: 'S' }, affixes).sort(), ['papel', 'papeles'])
    assert.deepEqual(expand({ stem: 'atar', flags: 'RD' }, affixes).sort(), ['atamos', 'atar', 'ato', 'desatamos', 'desatar', 'desato'])
})

test('lists: base forms as solutions, the other forms of 5 letters as guesses', () => {
    const [solutions, guesses] = buildWordList(DIC, AFF)
    // gatos, cenas, mesas: plurals that another entry gives; darán, atlas: no flags (a loose conjugation, an
    // invariable word); Lucas, ONU: a proper noun, an acronym; gato, cena, mesa, atar: not 5 letters
    assert.deepEqual(solutions, ['papel'])
    assert.ok(guesses.includes('gatas'))
    assert.ok(guesses.includes('gatos'))
    assert.ok(guesses.includes('darán'))
    assert.ok(guesses.includes('atlas'))
    assert.ok(guesses.includes('cenas'))
    assert.ok(guesses.includes('mesas'))
    assert.ok(!guesses.includes('lucas'))
    assert.ok(!guesses.includes('papel'), 'a solution is not repeated as a guess')
})

test('lists: a plural with an entry of its own is never a solution; a singular in -s that looks like one is', () => {
    // meses: the plural of mes, which no plural rule gives; revés: a singular, though revé is an entry too (with
    // no plural of its own, as in es_ES)
    const [solutions, guesses] = buildWordList([DIC, 'mes', 'meses/S', 'revé', 'revés/S', 'galés/S', 'gal/S'].join('\n'), AFF)
    assert.ok(!solutions.includes('meses') && guesses.includes('meses'), 'meses: a valid guess, not a solution')
    assert.ok(solutions.includes('revés'), 'revés stays a solution')
    assert.ok(solutions.includes('galés'), 'galés is not the plural of gal')
})

test('lists: no verb conjugation — of a verb its infinitive; loose forms named as verb forms are dropped', () => {
    // R (-o, -amos) is a conjugation: every rule from an infinitive, none going on with a plural
    const [solutions, guesses] = buildWordList([DIC, 'llamar/R', 'cantar/R', 'canto/S'].join('\n'), AFF, new Set(['darán']))
    assert.ok(!guesses.includes('llamo') && !solutions.includes('llamo'), 'llamo: a conjugation, gone')
    assert.ok(solutions.includes('canto'), 'canto stays: a noun of its own, though cantar conjugates to it too')
    assert.ok(!guesses.includes('darán'), 'a loose conjugation that the other source names goes')
    assert.ok(guesses.includes('atlas'), 'a loose word that is no verb form stays')
})

// Lines the way kaikki.org's extraction of the Spanish Wiktionary writes them (fields cut down to what is read).
const WIKTIONARY = [
    { word: 'pesto', pos: 'noun', lang_code: 'es', senses: [{ glosses: ['Salsa'] }], forms: [{ form: 'pestos', tags: ['plural'] }] },
    { word: 'pestos', pos: 'noun', lang_code: 'es', tags: ['form-of'], senses: [{ tags: ['form-of'], form_of: [{ word: 'pesto' }] }] },
    { word: 'yurta', pos: 'noun', lang_code: 'es', forms: [{ form: 'yurtas' }] },
    { word: 'vapear', pos: 'verb', lang_code: 'es', forms: [{ form: 'vapeo' }, { form: 'vapeé' }] },
    { word: 'cazar', pos: 'verb', lang_code: 'es', senses: [{ glosses: ['Perseguir'] }] },
    { word: 'logué', pos: 'verb', lang_code: 'es', senses: [{ tags: ['form-of'], form_of: [{ word: 'loguear' }] }] },
    { word: 'plegá', pos: 'verb', lang_code: 'es', tags: ['form-of'], senses: [{ glosses: ['Segunda persona'] }] },
    { word: 'amado', pos: 'participle', lang_code: 'es' },
    { word: 'Lucas', pos: 'name', lang_code: 'es' },
    { word: 'lucas', pos: 'name', lang_code: 'es' },
    { word: 'aprox', pos: 'abbrev', lang_code: 'es' },
    { word: 'bimbo', pos: 'noun', lang_code: 'it' },
    { word: 'papel', pos: 'noun', lang_code: 'es' },
    { word: 'biota', pos: 'noun', lang_code: 'es', forms: [{ form: 'Biota' }] }
].map(o => JSON.stringify(o))

test('Wiktionary: Spanish words of 5 letters, no conjugations, no proper nouns, none RLA-ES already has', () => {
    const guesses = buildWiktionaryGuesses([...WIKTIONARY, 'not json'], new Set(['PAPEL']))
    assert.deepEqual(guesses, ['biota', 'cazar', 'pesto', 'yurta'])
})

test('Wiktionary: the words that are only ever a verb form', () => {
    const extra = [
        { word: 'darán', pos: 'verb', lang_code: 'es', senses: [{ tags: ['form-of'] }] },
        { word: 'canto', pos: 'verb', lang_code: 'es', senses: [{ tags: ['form-of'] }] },
        { word: 'canto', pos: 'noun', lang_code: 'es' }
    ].map(o => JSON.stringify(o))
    // darán, logué, plegá, amado: verb forms only; canto is a noun too; vapeé is in a verb's own table only
    assert.deepEqual([...verbFormsOnly([...WIKTIONARY, ...extra])].sort(), ['amado', 'darán', 'logué', 'plegá'])
})

test('Wiktionary: the words that may be a solution — what it titles a lemma, and never the plural of another', () => {
    const lines = [
        { word: 'avena', pos: 'noun', pos_title: 'Sustantivo femenino', lang_code: 'es', senses: [{ glosses: ['Planta'] }] },
        // a verb form too: the noun page makes it a lemma
        { word: 'vuelo', pos: 'noun', pos_title: 'Sustantivo masculino', lang_code: 'es', senses: [{ glosses: ['Acción de volar'] }] },
        { word: 'vuelo', pos: 'verb', pos_title: 'Forma verbal', lang_code: 'es', senses: [{ glosses: ['Primera persona'], tags: ['form-of'] }] },
        { word: 'desde', pos: 'prep', pos_title: 'Preposición', lang_code: 'es', senses: [{ glosses: ['Origen'] }] },
        { word: 'cazar', pos: 'verb', pos_title: 'Verbo transitivo', lang_code: 'es', senses: [{ glosses: ['Buscar'] }] },
        // a noun page, but Wiktionary also says it is a plural
        { word: 'paños', pos: 'noun', pos_title: 'Sustantivo masculino', lang_code: 'es', senses: [{ glosses: ['Vestiduras'] }] },
        { word: 'paños', pos: 'noun', pos_title: 'Forma sustantiva', lang_code: 'es', senses: [{ glosses: ['Forma del plural de paño.'] }] },
        { word: 'dando', pos: 'verb', pos_title: 'Forma verbal', lang_code: 'es', senses: [{ glosses: ['Gerundio de dar.'] }] },
        { word: 'miami', pos: 'name', pos_title: 'Sustantivo propio', lang_code: 'es', senses: [{ glosses: ['Ciudad'] }] },
        { word: 'Lunes', pos: 'noun', pos_title: 'Sustantivo masculino', lang_code: 'es' },
        { word: 'house', pos: 'noun', pos_title: 'Sustantivo', lang_code: 'en' },
        '{'
    ].map(o => typeof o === 'string' ? o : JSON.stringify(o))
    assert.deepEqual([...solutionLemmas(lines)].sort(), ['avena', 'cazar', 'desde', 'vuelo'])
})

test('frequency: msgpack of wordfreq and the Zipf scale', () => {
    // [header {"format":"cB"}, bucket 0 ['de'], bucket 1 [], bucket 2 ['casa']] in msgpack
    const bytes = new Uint8Array([0x94, 0x81, 0xa6, ...Buffer.from('format'), 0xa2, ...Buffer.from('cB'), 0x91, 0xa2, ...Buffer.from('de'), 0x90, 0x91, 0xa4, ...Buffer.from('casa')])
    const decoded = decodeMsgpack(bytes)
    assert.ok(Array.isArray(decoded))
    const zipf = zipfTable((decoded as unknown[]).slice(1))
    assert.equal(zipf.get('de'), 9)
    assert.equal(zipf.get('casa'), 8.98)
    assert.throws(() => decodeMsgpack(new Uint8Array([0xc1])), /not supported/)
})

test('Wiktionary: a verb gives its infinitive only; a noun its forms', () => {
    assert.deepEqual(wordsOfEntry(WIKTIONARY[3]), ['vapear'])
    assert.deepEqual(wordsOfEntry(WIKTIONARY[0]), ['pesto', 'pestos'])
    assert.deepEqual(wordsOfEntry(WIKTIONARY[5]), [])
    assert.deepEqual(wordsOfEntry(WIKTIONARY[6]), [])
    assert.deepEqual(wordsOfEntry(WIKTIONARY[7]), [])
    assert.deepEqual(wordsOfEntry('{'), [])
})
