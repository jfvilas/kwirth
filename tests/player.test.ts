import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyStats, newGame, shareText, withFinishedGame } from '../src/public/Player'
import { letterHints } from '../src/public/Ui'
import { EHint } from '../src/common/WordmasterTypes'
import { IStoredGame } from '../src/public/Types'

const C = EHint.CORRECT
const P = EHint.PRESENT
const A = EHint.ABSENT

const finished = (date: string, won: boolean, attempts: number): IStoredGame => ({
    ...newGame(date, 1),
    guesses: new Array(attempts).fill('ROPAS'),
    hints: new Array(attempts).fill([A, A, A, A, A]),
    over: true,
    won
})

test('stats: a win counts, with its attempts, and starts a streak', () => {
    const stats = withFinishedGame(emptyStats(), finished('2026-12-12', true, 4))
    assert.equal(stats.played, 1)
    assert.equal(stats.won, 1)
    assert.deepEqual(stats.distribution, [0, 0, 0, 1, 0, 0])
    assert.equal(stats.currentStreak, 1)
    assert.equal(stats.maxStreak, 1)
})

test('stats: the same day never counts twice (a reload, two tabs)', () => {
    const once = withFinishedGame(emptyStats(), finished('2026-12-12', true, 3))
    assert.deepEqual(withFinishedGame(once, finished('2026-12-12', true, 3)), once)
})

test('stats: a game still going counts nothing', () => {
    const stats = emptyStats()
    assert.equal(withFinishedGame(stats, newGame('2026-12-12', 1)), stats)
})

test('stats: consecutive wins make the streak, a loss or a skipped day breaks it, the best is kept', () => {
    let stats = emptyStats()
    stats = withFinishedGame(stats, finished('2026-12-30', true, 2))
    stats = withFinishedGame(stats, finished('2026-12-31', true, 2))
    stats = withFinishedGame(stats, finished('2027-01-01', true, 5))     // across the year
    assert.equal(stats.currentStreak, 3)
    stats = withFinishedGame(stats, finished('2027-01-02', false, 6))
    assert.equal(stats.currentStreak, 0)
    assert.equal(stats.maxStreak, 3)
    stats = withFinishedGame(stats, finished('2027-01-03', true, 1))
    stats = withFinishedGame(stats, finished('2027-01-05', true, 1))     // a day skipped
    assert.equal(stats.currentStreak, 1)
    assert.equal(stats.played, 6)
    assert.equal(stats.won, 5)
    assert.deepEqual(stats.distribution, [2, 2, 0, 0, 1, 0])
})

test('keyboard: each letter takes the best hint it ever had', () => {
    const game: IStoredGame = {
        ...newGame('2026-12-12', 1),
        guesses: ['ROPAS', 'DENTE', 'DEUDA'],
        hints: [[A, A, A, A, A], [C, A, A, A, C], [C, P, P, A, A]]
    }
    const hints = letterHints(game)
    assert.equal(hints.get('D'), C)
    assert.equal(hints.get('E'), C)         // PRESENT at DEUDA, but CORRECT at DENTE's end
    assert.equal(hints.get('U'), P)
    assert.equal(hints.get('R'), A)
    assert.equal(hints.get('Q'), undefined)
})

test('share: the score and the grid, never a letter', () => {
    const game: IStoredGame = {
        ...newGame('2026-12-12', 7),
        guesses: ['ROPAS', 'DEUDA', 'DUQUE'],
        hints: [[A, A, A, A, A], [C, P, P, A, A], [C, C, C, C, C]],
        over: true,
        won: true
    }
    const text = shareText(game, 'https://example.org/channel/wordmaster/')
    assert.equal(text, 'Wordmaster #7 3/6\n\n⬛⬛⬛⬛⬛\n🟩🟨🟨⬛⬛\n🟩🟩🟩🟩🟩\n\nhttps://example.org/channel/wordmaster/')
    assert.equal(/DUQUE|ROPAS|DEUDA/i.test(text), false)
    assert.match(shareText({ ...game, won: false }, ''), /^Wordmaster #7 X\/6/)
})
