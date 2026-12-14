import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { Server } from 'http'
import { AddressInfo } from 'net'
import { setupPgTest } from './pg-setup'
import { ensureSchemaOnce } from '../src/back/db/Schema'
import { upsertWords } from '../src/back/db/WordRepository'
import { pinDay } from '../src/back/db/CalendarRepository'
import { getSettings, saveSettings } from '../src/back/db/SettingsRepository'
import { forgetSettings } from '../src/back/api/Answers'
import { buildDelegatingRouter, buildRouter, registerRouter } from '../src/back/api/Router'
import { todayIn } from '../src/common/Days'
import { API_DOCS, API_V1, EApiError, PLAYER_HEADER, SWAGGER_UI_DCE, WORDMASTER_ROUTER_ALIAS } from '../src/common/WordmasterTypes'
import { DCE_REGISTRY, EDceState } from '@kwirthmagnify/kwirth-common'
import type { ISwaggerUiOptions } from '@kwirthmagnify/kwirth-dce-swagger-ui'

/*
    The router over real HTTP, mounted the way the core mounts it (<root>/channel/<alias>, no authentication), with
    the delegating router in front so that the hot-reload path is the one tested.
*/

const pg = setupPgTest('router')
let server: Server
let base = ''

before(async () => {
    await ensureSchemaOnce()
    await upsertWords([
        { word: 'DUQUE', display: 'duque', isSolution: true, manualSolution: false },
        { word: 'ROPAS', display: 'ropas', isSolution: false, manualSolution: false }
    ])
    const settings = await getSettings()
    await pinDay(todayIn(settings.timeZone), 'DUQUE')
    const app = express()
    app.use(`/channel/${WORDMASTER_ROUTER_ALIAS}`, buildDelegatingRouter())
    registerRouter(buildRouter(() => {}, '9.9.9'))
    server = app.listen(0)
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/channel/${WORDMASTER_ROUTER_ALIAS}`
})
after(async () => {
    server.close()
    await pg.cleanup()
})

test('health: public, with the version', async () => {
    const res = await fetch(`${base}/health`)
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { ok: true, version: '9.9.9' })
})

test('today and a guess over HTTP, never cached', async () => {
    const today = await fetch(`${base}${API_V1}/today`)
    assert.equal(today.status, 200)
    assert.equal(today.headers.get('cache-control'), 'no-store')
    const { date } = await today.json() as { date: string }
    const guess = await fetch(`${base}${API_V1}/guess`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date, guesses: ['ropas'] }) })
    assert.equal(guess.status, 200)
    assert.equal((await guess.json() as { accepted: boolean }).accepted, true)
})

test('a body that is not JSON is the API\'s 400 in JSON, not express\'s HTML', async () => {
    const res = await fetch(`${base}${API_V1}/guess`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not json' })
    assert.equal(res.status, 400)
    assert.equal((await res.json() as { error: string }).error, EApiError.BAD_REQUEST)
})

test('an unknown API route is the API\'s 404 in JSON', async () => {
    const res = await fetch(`${base}${API_V1}/nothing`)
    assert.equal(res.status, 404)
    assert.equal((await res.json() as { error: string }).error, EApiError.NOT_FOUND)
})

test('openapi: the contract, with this server', async () => {
    const res = await fetch(`${base}${API_V1}/openapi.json`)
    assert.equal(res.status, 200)
    const doc = await res.json() as { openapi: string, servers: { url: string }[], paths: Record<string, unknown> }
    assert.equal(doc.openapi, '3.0.3')
    assert.equal(doc.servers[0].url, `/channel/${WORDMASTER_ROUTER_ALIAS}${API_V1}`)
    assert.deepEqual(Object.keys(doc.paths), [
        '/today', '/guess', '/solution/{date}',
        '/rooms', '/rooms/join', '/rooms/{token}', '/rooms/{token}/events', '/rooms/{token}/matches',
        '/rooms/{token}/matches/current/cancel', '/rooms/{token}/propose', '/rooms/{token}/rounds/{round}/guess',
        '/rooms/{token}/remove', '/rooms/{token}/leave', '/rooms/{token}/close'
    ])
})

test('rooms over HTTP: create, the player header, the live stream', async () => {
    const created = await fetch(`${base}${API_V1}/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Ana' }) })
    assert.equal(created.status, 201)
    const entry = await created.json() as { playerId: string, room: { token: string } }
    const token = entry.room.token
    assert.equal((await fetch(`${base}${API_V1}/rooms/${token}`)).status, 403)
    const mine = await fetch(`${base}${API_V1}/rooms/${token}`, { headers: { [PLAYER_HEADER]: entry.playerId } })
    assert.equal(mine.status, 200)
    assert.equal((await fetch(`${base}${API_V1}/rooms/${token}/events?player=nobody`)).status, 404)

    const controller = new AbortController()
    const stream = await fetch(`${base}${API_V1}/rooms/${token}/events?player=${entry.playerId}`, { signal: controller.signal })
    assert.equal(stream.status, 200)
    assert.match(stream.headers.get('content-type') ?? '', /^text\/event-stream/)
    const reader = (stream.body as ReadableStream<Uint8Array>).getReader()
    const first = new TextDecoder().decode((await reader.read()).value)
    assert.match(first, /^event: room\ndata: \{.*"name":"Ana"/)
    // a change is pushed
    const joined = await fetch(`${base}${API_V1}/rooms/join`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ room: token, name: 'Bea' }) })
    assert.equal(joined.status, 201)
    const second = new TextDecoder().decode((await reader.read()).value)
    assert.match(second, /"name":"Bea"/)
    controller.abort()
})

test('docs: without the swagger-ui DCE, a page that says so and links the document', async () => {
    const res = await fetch(`${base}${API_V1}${API_DOCS}`)
    assert.equal(res.status, 503)
    assert.match(res.headers.get('content-type') ?? '', /^text\/html/)
    const html = await res.text()
    assert.match(html, /swagger-ui/)
    assert.ok(html.includes(`href="/channel/${WORDMASTER_ROUTER_ALIAS}${API_V1}/openapi.json"`))
})

test('docs: with the swagger-ui DCE loaded, its handler answers, pointed at the document', async () => {
    const registry = globalThis as unknown as Record<string, unknown>
    const previous = registry[DCE_REGISTRY]
    let seen: ISwaggerUiOptions | undefined
    registry[DCE_REGISTRY] = {
        [SWAGGER_UI_DCE]: {
            state: EDceState.LOADED,
            instance: { id: SWAGGER_UI_DCE, swaggerUiVersion: '5.0.0', handler: (options: ISwaggerUiOptions) => (_req: unknown, res: { send: (t: string) => void }) => { seen = options; res.send('swagger page') } }
        }
    }
    try {
        const res = await fetch(`${base}${API_V1}${API_DOCS}/`)
        assert.equal(res.status, 200)
        assert.equal(await res.text(), 'swagger page')
        assert.deepEqual(seen, { specUrl: '../openapi.json', title: 'Wordmaster API' })
    }
    finally {
        registry[DCE_REGISTRY] = previous
    }
})

test('rate limit: past the limit of the settings, 429 (RF14)', async () => {
    const settings = await getSettings()
    await saveSettings({ ...settings, rateLimitPerMinute: 3 }, 'test')
    forgetSettings()
    // a fresh router: a fresh window, not the requests of the tests above
    registerRouter(buildRouter(() => {}, '9.9.9'))
    try {
        const statuses: number[] = []
        for (let i = 0; i < 5; i++) statuses.push((await fetch(`${base}${API_V1}/today`)).status)
        assert.deepEqual(statuses, [200, 200, 200, 429, 429])
        // health is not part of the API and is not limited
        assert.equal((await fetch(`${base}/health`)).status, 200)
    }
    finally {
        await saveSettings(settings, 'test')
        forgetSettings()
    }
})

test('page: the SPA, which no other site may frame (D16)', async () => {
    const res = await fetch(`${base}/`)
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-type') ?? '', /text\/html/)
    assert.equal(res.headers.get('x-frame-options'), 'DENY')
    assert.match(res.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/)
    const html = await res.text()
    // Named by their content, not by the version: a CDN that caches them for hours never serves an old app.js.
    const jsStamp = (html.match(/<script src="app\.js\?v=([0-9a-f]+)"/) ?? [])[1]
    const cssStamp = (html.match(/<link rel="stylesheet" href="app\.css\?v=([0-9a-f]+)"/) ?? [])[1]
    assert.match(jsStamp ?? '', /^[0-9a-f]{12}$/)
    assert.match(cssStamp ?? '', /^[0-9a-f]{12}$/)
    assert.notEqual(jsStamp, cssStamp)
    assert.match(html, /<title>Wordmaster<\/title>/)
    assert.equal(/duque/i.test(html), false)
})

test('page: without its trailing slash, redirected to it (relative URLs)', async () => {
    const res = await fetch(base, { redirect: 'manual' })
    assert.equal(res.status, 301)
    assert.equal(res.headers.get('location'), `/channel/${WORDMASTER_ROUTER_ALIAS}/`)
})

test('page: the title is the settings\' one, escaped', async () => {
    const settings = await getSettings()
    await saveSettings({ ...settings, pageTitle: 'Palabra <del> día' }, 'test')
    forgetSettings()
    try {
        assert.match(await (await fetch(`${base}/`)).text(), /<title>Palabra &lt;del&gt; día<\/title>/)
    }
    finally {
        await saveSettings(settings, 'test')
        forgetSettings()
    }
})

test('page: the script, the styles and the artwork, with their types', async () => {
    for (const [file, type] of [['app.js', 'application/javascript'], ['app.css', 'text/css'], ['landing.svg', 'image/svg+xml'], ['favicon.svg', 'image/svg+xml']]) {
        const res = await fetch(`${base}/${file}`)
        assert.equal(res.status, 200, file)
        assert.ok((res.headers.get('content-type') ?? '').startsWith(type), file)
        assert.ok((await res.text()).length > 100, file)
    }
})

test('page: switched off, 503 (RF18)', async () => {
    const settings = await getSettings()
    await saveSettings({ ...settings, publicEnabled: false }, 'test')
    forgetSettings()
    try {
        const res = await fetch(`${base}/`)
        assert.equal(res.status, 503)
        assert.match(await res.text(), /switched off/)
    }
    finally {
        await saveSettings(settings, 'test')
        forgetSettings()
    }
})

test('hot reload: the mounted router serves the latest registered one', async () => {
    registerRouter(buildRouter(() => {}, '10.0.0'))
    assert.deepEqual(await (await fetch(`${base}/health`)).json(), { ok: true, version: '10.0.0' })
})
