import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { setupPgTest } from './pg-setup'
import { seedDictionary } from '../src/back/Console'
import { countWords, getWord, setSolution } from '../src/back/db/WordRepository'

/*
    At start, an empty dictionary gets the bundled lists (RLA-ES and Wiktionary); one with words is left as it is.
    Its own throwaway database: it starts empty.
*/

const pg = setupPgTest('seed')
after(async () => { await pg.cleanup() })

test('seed: an empty dictionary gets RLA-ES and Wiktionary; a second start leaves it as it is', async () => {
    assert.equal(await seedDictionary(), true)
    const loaded = await countWords()
    // the default frequency (Zipf 2): some 2 000 solutions
    assert.ok(loaded.solutions > 1800, `solutions: ${loaded.solutions}`)
    // RLA-ES's guesses and Wiktionary's (pesto is only in Wiktionary, never a solution)
    assert.ok(loaded.words > 7000, `words: ${loaded.words}`)
    assert.equal((await getWord('PESTO'))?.isSolution, false)
    // an admin's change survives the next start
    await setSolution('CAMPO', false)
    assert.equal(await seedDictionary(), false)
    assert.deepEqual(await countWords(), { words: loaded.words, solutions: loaded.solutions - 1 })
    assert.equal((await getWord('CAMPO'))?.isSolution, false)
})
