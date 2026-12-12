import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isPlayableWord, normalizeWord, raeUrl, scoreGuess } from '../src/common/Engine'
import { EHint } from '../src/common/WordmasterTypes'

const C = EHint.CORRECT
const P = EHint.PRESENT
const A = EHint.ABSENT

// ── normalizeWord (D3) ────────────────────────────────────────────────────────────────────────────────

test('normalize: uppercase and trimmed', () => {
    assert.equal(normalizeWord('  duque '), 'DUQUE')
    assert.equal(normalizeWord('DuQuE'), 'DUQUE')
})

test('normalize: accents and diaeresis dropped from vowels', () => {
    assert.equal(normalizeWord('árbol'), 'ARBOL')
    assert.equal(normalizeWord('cigüeña'), 'CIGUEÑA')
    assert.equal(normalizeWord('ÉXITO'), 'EXITO')
    assert.equal(normalizeWord('ìòù'), 'IOU')
})

test('normalize: Ñ is a letter of its own, in either case and either Unicode form', () => {
    assert.equal(normalizeWord('niño'), 'NIÑO')
    assert.equal(normalizeWord('NIÑO'), 'NIÑO')
    assert.equal(normalizeWord('niño'), 'NIÑO')     // n + combining tilde (NFD)
    assert.notEqual(normalizeWord('niño'), normalizeWord('nino'))
})

test('normalize: K and W are letters of the alphabet', () => {
    assert.equal(normalizeWord('kiwis'), 'KIWIS')
})

test('normalize: anything outside the 27 letters is not a word', () => {
    for (const bad of ['', '   ', 'due que', 'duqu3', 'ça va', 'garçon', 'cliché!', 'x-ray', 'ŝ', 'ß']) {
        assert.equal(normalizeWord(bad), undefined, `'${bad}'`)
    }
})

test('playable: normalized and of five letters', () => {
    assert.equal(isPlayableWord('DUQUE'), true)
    assert.equal(isPlayableWord('duque'), false)
    assert.equal(isPlayableWord('ÁRBOL'), false)
    assert.equal(isPlayableWord('DUQUES'), false)
    assert.equal(isPlayableWord('NIÑOS'), true)
})

// ── scoreGuess (D1) ───────────────────────────────────────────────────────────────────────────────────

test('score: the whole word right', () => {
    assert.deepEqual(scoreGuess('DUQUE', 'DUQUE'), [C, C, C, C, C])
})

test('score: nothing in common', () => {
    assert.deepEqual(scoreGuess('ROPAS', 'DUQUE'), [A, A, A, A, A])
})

test('score: the screenshot games against DUQUE', () => {
    assert.deepEqual(scoreGuess('DENTE', 'DUQUE'), [C, A, A, A, C])
    // DEUDA: the first D is in place; DUQUE has only one D, so the second is ABSENT. E and U are elsewhere.
    assert.deepEqual(scoreGuess('DEUDA', 'DUQUE'), [C, P, P, A, A])
})

test('score: a letter repeated in the guess and once in the solution, none in place', () => {
    // solution has one A (position 2): only the first A of the guess is PRESENT
    assert.deepEqual(scoreGuess('AAXYZ', 'BCADE'), [P, A, A, A, A])
})

test('score: a repeated letter with one in place takes precedence over an earlier misplaced one', () => {
    // solution LLAMA has A at 2 and 4; the guess has A at 0, 1 and 4: the A at 4 is CORRECT, one A is left for 0
    assert.deepEqual(scoreGuess('AAXYA', 'LLAMA'), [P, A, A, A, C])
})

test('score: repeated letters in the solution too', () => {
    assert.deepEqual(scoreGuess('LLAMA', 'LLAMA'), [C, C, C, C, C])
    // ALALA / LLAMA: L, A and A in place; the solution's other L is left for the L at 3; the A at 0 finds none left
    assert.deepEqual(scoreGuess('ALALA', 'LLAMA'), [A, C, C, P, C])
})

test('score: Ñ and N are different letters', () => {
    assert.deepEqual(scoreGuess('NIÑOS', 'NIÑOS'), [C, C, C, C, C])
    assert.deepEqual(scoreGuess('NINOS', 'NIÑOS'), [C, C, A, C, C])
    assert.deepEqual(scoreGuess('ÑANDU', 'NADAS'), [A, C, P, P, A])
})

test('score: words of different length are a programming error', () => {
    assert.throws(() => scoreGuess('DUQUES', 'DUQUE'))
})

// ── raeUrl (D15) ──────────────────────────────────────────────────────────────────────────────────────

test('rae: the entry as written, accents included, encoded', () => {
    assert.equal(raeUrl('árbol'), 'https://dle.rae.es/%C3%A1rbol')
    assert.equal(raeUrl('Duque'), 'https://dle.rae.es/duque')
})
