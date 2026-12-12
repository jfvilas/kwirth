import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRateLimiter } from '../src/back/api/RateLimit'

test('rate limit: N per minute per client, then refused until the window passes', () => {
    const allowed = createRateLimiter(() => 3)
    const t0 = 1_000_000
    assert.equal(allowed('a', t0), true)
    assert.equal(allowed('a', t0 + 1), true)
    assert.equal(allowed('a', t0 + 2), true)
    assert.equal(allowed('a', t0 + 3), false)
    // another client has its own window
    assert.equal(allowed('b', t0 + 3), true)
    // a minute later the first one may come back
    assert.equal(allowed('a', t0 + 60_000), true)
})

test('rate limit: the limit is read on every call (settings change without a restart)', () => {
    let limit = 1
    const allowed = createRateLimiter(() => limit)
    assert.equal(allowed('a', 0), true)
    assert.equal(allowed('a', 1), false)
    limit = 5
    assert.equal(allowed('a', 2), true)
})

test('rate limit: forgotten clients are swept and come back with a fresh window', () => {
    const allowed = createRateLimiter(() => 1)
    assert.equal(allowed('old', 0), true)
    for (let i = 0; i < 1000; i++) allowed(`ip${i}`, 120_000)
    assert.equal(allowed('old', 120_001), true)
})
