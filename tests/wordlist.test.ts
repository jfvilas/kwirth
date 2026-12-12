import { test } from 'node:test'
import assert from 'node:assert/strict'
import { expand, parseAff, parseDic } from '../src/tools/Hunspell'
import { buildWordList } from '../src/tools/WordList'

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
