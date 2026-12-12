import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { setupPgTest } from './pg-setup'
import { ensureSchemaOnce } from '../src/back/db/Schema'
import { getWord, upsertWords, countWords } from '../src/back/db/WordRepository'
import { drawDay, getDay, pinDay, listDays } from '../src/back/db/CalendarRepository'
import { getStats } from '../src/back/db/StatsRepository'
import { getSettings, saveSettings } from '../src/back/db/SettingsRepository'
import { answerGuess, answerSolution, answerToday, forgetSettings } from '../src/back/api/Answers'
import { addDays, todayIn } from '../src/common/Days'
import { normalizeWord } from '../src/common/Engine'
import { EApiError, EDleStatus, EGuessRejection, EHint, IApiErrorBody, IGuessResponse, IRevealedWord, IToday, IWordmasterWord } from '../src/common/WordmasterTypes'

/*
    F2 against a throwaway Postgres database (RF10–RF12, D4–D6). On Linux: KWIRTH_SQL_PORT=5433 npm test.
    Every answer is asked with the same 'now', so that a run across midnight cannot split the day.
*/

const pg = setupPgTest('api')
const logs: string[] = []
const log = (text: string): void => { logs.push(text) }
const NOW = new Date()
let today = ''

const word = (display: string, isSolution: boolean): IWordmasterWord =>
    ({ word: normalizeWord(display) ?? '', display, isSolution })

before(async () => {
    await ensureSchemaOnce()
    today = todayIn((await getSettings(NOW)).timeZone, NOW)
})
after(async () => { await pg.cleanup() })

// The word of the day must never be in an answer before the game is over (D4).
const leaks = (body: unknown, solution: string): boolean => JSON.stringify(body).toLowerCase().includes(solution.toLowerCase())

test('no solutions in the dictionary: today is NOT_READY, and so is a guess', async () => {
    const reply = await answerToday(log, NOW)
    assert.equal(reply.status, 503)
    assert.equal((reply.body as IApiErrorBody).error, EApiError.NOT_READY)
    const guess = await answerGuess(log, { date: today, guesses: ['ropas'] }, NOW)
    assert.equal(guess.status, 503)
})

test('dictionary: words load, and loading the guesses list after the solutions does not demote them', async () => {
    await upsertWords(['duque', 'árbol', 'niños'].map(d => word(d, true)))
    await upsertWords(['duque', 'ropas', 'dente', 'deuda', 'pacos', 'perro', 'gatos', 'lunes'].map(d => word(d, false)))
    assert.deepEqual(await getWord('DUQUE'), { word: 'DUQUE', display: 'duque', isSolution: true, dleStatus: EDleStatus.PENDING })
    assert.deepEqual(await getWord('ARBOL'), { word: 'ARBOL', display: 'árbol', isSolution: true, dleStatus: EDleStatus.PENDING })
    assert.deepEqual(await getWord('NIÑOS'), { word: 'NIÑOS', display: 'niños', isSolution: true, dleStatus: EDleStatus.PENDING })
    assert.deepEqual(await countWords(), { words: 10, solutions: 3 })
})

test('today: the game of the day, never its word', async () => {
    await pinDay(today, 'DUQUE')
    const reply = await answerToday(log, NOW)
    assert.equal(reply.status, 200)
    const body = reply.body as IToday
    assert.equal(body.date, today)
    assert.equal(body.length, 5)
    assert.equal(body.maxAttempts, 6)
    assert.equal(body.number, 1)            // the first read of the settings made today game #1
    assert.equal(leaks(body, 'duque'), false)
})

test('guess: scored letter by letter, no solution while the game goes on', async () => {
    const reply = await answerGuess(log, { date: today, guesses: ['ROPAS'] }, NOW)
    assert.equal(reply.status, 200)
    const body = reply.body as IGuessResponse
    assert.equal(body.accepted, true)
    assert.deepEqual(body.hints, [EHint.ABSENT, EHint.ABSENT, EHint.ABSENT, EHint.ABSENT, EHint.ABSENT])
    assert.equal(body.over, false)
    assert.equal(body.solution, undefined)
    assert.equal(leaks(body, 'duque'), false)
    assert.equal((await getStats(today))?.started, 1)
})

test('guess: rejections use no attempt and count nothing', async () => {
    const cases: [string, EGuessRejection][] = [['perrr', EGuessRejection.NOT_A_WORD], ['duq', EGuessRejection.LENGTH], ['duques', EGuessRejection.LENGTH], ['du1ue', EGuessRejection.ALPHABET], ['straße', EGuessRejection.ALPHABET]]
    for (const [guess, rejection] of cases) {
        const reply = await answerGuess(log, { date: today, guesses: [guess] }, NOW)
        const body = reply.body as IGuessResponse
        assert.equal(reply.status, 200, guess)
        assert.equal(body.accepted, false, guess)
        assert.equal(body.rejection, rejection, guess)
        assert.equal(body.hints, undefined, guess)
        assert.equal(leaks(body, 'duque'), false, guess)
    }
    assert.equal((await getStats(today))?.started, 1)
})

test('guess: accents and case of the player do not matter', async () => {
    const body = (await answerGuess(log, { date: today, guesses: ['Dúque'] }, NOW)).body as IGuessResponse
    assert.equal(body.accepted, true)
    assert.equal(body.won, true)
})

test('guess: a win reveals the word, with its accents and its RAE link, and is counted', async () => {
    const reply = await answerGuess(log, { date: today, guesses: ['ropas', 'dente', 'deuda', 'duque'] }, NOW)
    const body = reply.body as IGuessResponse
    assert.equal(body.accepted, true)
    assert.deepEqual(body.hints, [EHint.CORRECT, EHint.CORRECT, EHint.CORRECT, EHint.CORRECT, EHint.CORRECT])
    assert.equal(body.over, true)
    assert.equal(body.won, true)
    assert.deepEqual(body.solution, { date: today, number: 1, word: 'DUQUE', display: 'duque', raeUrl: 'https://dle.rae.es/duque' })
    const stats = await getStats(today)
    assert.equal(stats?.won, 2)             // 'Dúque' at the first attempt, and this one at the fourth
    assert.deepEqual(stats?.distribution, [1, 0, 0, 1, 0, 0])
})

test('guess: the screenshot game is scored as the screenshot', async () => {
    const body = (await answerGuess(log, { date: today, guesses: ['ropas', 'dente', 'deuda'] }, NOW)).body as IGuessResponse
    assert.deepEqual(body.hints, [EHint.CORRECT, EHint.PRESENT, EHint.PRESENT, EHint.ABSENT, EHint.ABSENT])
})

test('guess: six misses end the game, reveal the word and count a loss', async () => {
    const before = await getStats(today)
    const body = (await answerGuess(log, { date: today, guesses: ['ropas', 'dente', 'deuda', 'pacos', 'perro', 'gatos'] }, NOW)).body as IGuessResponse
    assert.equal(body.over, true)
    assert.equal(body.won, false)
    assert.equal(body.solution?.word, 'DUQUE')
    const stats = await getStats(today)
    assert.equal(stats?.finished, (before?.finished ?? 0) + 1)
    assert.equal(stats?.won, before?.won)
})

test('guess: a rejected sixth guess does not end the game nor reveal the word', async () => {
    const body = (await answerGuess(log, { date: today, guesses: ['ropas', 'dente', 'deuda', 'pacos', 'perro', 'zzzzz'] }, NOW)).body as IGuessResponse
    assert.equal(body.accepted, false)
    assert.equal(body.over, false)
    assert.equal(body.solution, undefined)
})

test('guess: what a client cannot send', async () => {
    const bad = async (body: unknown, status: number, error: EApiError): Promise<void> => {
        const reply = await answerGuess(log, body, NOW)
        assert.equal(reply.status, status, JSON.stringify(body))
        assert.equal((reply.body as IApiErrorBody).error, error, JSON.stringify(body))
        assert.equal(leaks(reply.body, 'duque'), false)
    }
    await bad(undefined, 400, EApiError.BAD_REQUEST)
    await bad('duque', 400, EApiError.BAD_REQUEST)
    await bad({ guesses: ['ropas'] }, 400, EApiError.BAD_REQUEST)
    await bad({ date: '2026-02-30', guesses: ['ropas'] }, 400, EApiError.BAD_REQUEST)
    await bad({ date: today, guesses: [] }, 400, EApiError.BAD_REQUEST)
    await bad({ date: today, guesses: [1, 2] }, 400, EApiError.BAD_REQUEST)
    await bad({ date: today, guesses: ['ropas', 'dente', 'deuda', 'pacos', 'perro', 'gatos', 'lunes'] }, 400, EApiError.BAD_REQUEST)
    // an earlier guess that was never accepted, and a game already won
    await bad({ date: today, guesses: ['zzzzz', 'ropas'] }, 400, EApiError.BAD_REQUEST)
    await bad({ date: today, guesses: ['duque', 'ropas'] }, 400, EApiError.BAD_REQUEST)
    // a game of another day
    await bad({ date: addDays(today, -1), guesses: ['ropas'] }, 409, EApiError.DAY_OVER)
    await bad({ date: addDays(today, 1), guesses: ['ropas'] }, 409, EApiError.DAY_OVER)
})

test('solution: only of a day already past', async () => {
    const forbidden = await answerSolution(log, today, NOW)
    assert.equal(forbidden.status, 403)
    assert.equal(leaks(forbidden.body, 'duque'), false)
    assert.equal((await answerSolution(log, addDays(today, 3), NOW)).status, 403)
    assert.equal((await answerSolution(log, addDays(today, -1), NOW)).status, 404)
    assert.equal((await answerSolution(log, 'yesterday', NOW)).status, 400)

    await pinDay(addDays(today, -1), 'ARBOL')
    const reply = await answerSolution(log, addDays(today, -1), NOW)
    assert.equal(reply.status, 200)
    assert.deepEqual(reply.body as IRevealedWord, { date: addDays(today, -1), number: 0, word: 'ARBOL', display: 'árbol', raeUrl: 'https://dle.rae.es/%C3%A1rbol' })
})

test('calendar: a draw takes a solution never used, keeps it, and runs out (D5)', async () => {
    const tomorrow = addDays(today, 1)
    const drawn = await drawDay(tomorrow)
    assert.equal(drawn?.word, 'NIÑOS')      // DUQUE is today's and ARBOL yesterday's
    assert.equal(drawn?.pinned, false)
    assert.deepEqual(await drawDay(tomorrow), drawn)
    assert.equal(await drawDay(addDays(today, 2)), undefined)
    assert.equal((await listDays(addDays(today, -1), tomorrow)).map(d => d.word).join(','), 'ARBOL,DUQUE,NIÑOS')
})

test('calendar: requests drawing the same day at once all get the same word', async () => {
    await upsertWords(['manos', 'pisos', 'lápiz', 'ratón', 'cejas', 'nubes'].map(d => word(d, true)))
    const day = addDays(today, 10)
    const draws = await Promise.all(Array.from({ length: 8 }, () => drawDay(day)))
    const words = new Set(draws.map(d => d?.word))
    assert.equal(words.size, 1)
    assert.equal((await getDay(day))?.word, draws[0]?.word)
})

test('calendar: a word is never two days\' word', async () => {
    await assert.rejects(pinDay(addDays(today, 20), 'DUQUE'))
})

test('switched off: the API answers DISABLED (RF18)', async () => {
    const settings = await getSettings(NOW)
    await saveSettings({ ...settings, publicEnabled: false }, 'test')
    forgetSettings()
    try {
        for (const reply of [await answerToday(log, NOW), await answerGuess(log, { date: today, guesses: ['ropas'] }, NOW), await answerSolution(log, addDays(today, -1), NOW)]) {
            assert.equal(reply.status, 503)
            assert.equal((reply.body as IApiErrorBody).error, EApiError.DISABLED)
        }
    }
    finally {
        await saveSettings(settings, 'test')
        forgetSettings()
    }
    assert.equal((await answerToday(log, NOW)).status, 200)
})
