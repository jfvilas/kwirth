import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addDays, daysBetween, gameNumber, isValidDate, isValidTimeZone, todayIn } from '../src/common/Days'
import { defaultSettings, settingsProblem } from '../src/common/Settings'

test('today: the day changes at midnight of the time zone, not of UTC', () => {
    // 23:30 UTC on 31 Dec is already 1 Jan in Madrid (UTC+1), still 31 Dec in New York
    const now = new Date('2026-12-31T23:30:00Z')
    assert.equal(todayIn('Europe/Madrid', now), '2027-01-01')
    assert.equal(todayIn('UTC', now), '2026-12-31')
    assert.equal(todayIn('America/New_York', now), '2026-12-31')
})

test('today: summer time is honoured (Madrid is UTC+2 in July)', () => {
    assert.equal(todayIn('Europe/Madrid', new Date('2026-07-10T22:30:00Z')), '2026-07-11')
    assert.equal(todayIn('Europe/Madrid', new Date('2026-07-10T21:30:00Z')), '2026-07-10')
})

test('dates: real calendar dates only', () => {
    assert.equal(isValidDate('2026-12-12'), true)
    assert.equal(isValidDate('2028-02-29'), true)
    for (const bad of ['2026-02-30', '2027-02-29', '2026-13-01', '26-12-12', '2026-1-1', 'today', '']) assert.equal(isValidDate(bad), false, bad)
})

test('time zones: IANA names', () => {
    assert.equal(isValidTimeZone('Europe/Madrid'), true)
    assert.equal(isValidTimeZone('Atlantic/Canary'), true)
    assert.equal(isValidTimeZone('Mars/Olympus'), false)
})

test('game number: the start date is #1, across months, years and a DST change', () => {
    assert.equal(gameNumber('2026-12-12', '2026-12-12'), 1)
    assert.equal(gameNumber('2026-12-12', '2027-01-01'), 21)
    assert.equal(gameNumber('2026-03-28', '2026-03-30'), 3)      // the night the clocks go forward
    assert.equal(daysBetween('2026-12-12', '2026-12-10'), -2)
    assert.equal(addDays('2026-12-31', 1), '2027-01-01')
    assert.equal(addDays('2026-03-01', -1), '2026-02-28')
})

test('settings: the defaults are valid and start today in Madrid', () => {
    const settings = defaultSettings(new Date('2026-12-12T10:00:00Z'))
    assert.equal(settings.startDate, '2026-12-12')
    assert.equal(settings.timeZone, 'Europe/Madrid')
    assert.equal(settingsProblem(settings), undefined)
})

test('settings: each wrong field is named', () => {
    const ok = defaultSettings()
    assert.match(settingsProblem({ ...ok, timeZone: 'Nowhere/Here' }) ?? '', /time zone/)
    assert.match(settingsProblem({ ...ok, startDate: '2026-02-30' }) ?? '', /not a date/)
    assert.match(settingsProblem({ ...ok, pageTitle: '   ' }) ?? '', /title/)
    assert.match(settingsProblem({ ...ok, pageTitle: 'x'.repeat(61) }) ?? '', /title/)
    assert.match(settingsProblem({ ...ok, rateLimitPerMinute: 0 }) ?? '', /rate limit/)
    assert.match(settingsProblem({ ...ok, rateLimitPerMinute: 1.5 }) ?? '', /rate limit/)
})
