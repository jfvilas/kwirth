import { test, expect, Page, Browser } from '@playwright/test'
import { E2E_PARTY_WORDS, E2E_PREFIX, openWordmaster } from './helpers'

/*
    E2E of the party rooms (F6, PRD §11) and of the game of the day (F3) on the public page, against the running dev
    environment. Three players, each in their own browser context (their own localStorage): the host creates the
    room, one joins by the shared URL (?room=<token>), one by typing the short code.

    ⛔ Non-destructive:
    - The dictionary: its own nonsense words (E2E_PARTY_WORDS) go in as valid guesses (never solutions: the
      calendar cannot draw them) only if none is there, and are deleted at the end.
    - The rooms it creates stay in the database as finished or cancelled (the console has no delete): the
      retention (D24) removes them after the configured days. A room left in the lobby by a failure is cancelled.
    - The settings: the limits per address (requests a minute, rooms a day) go up for the run and get back the
      values they had.
    - The game of the day: opening the public page draws today's word if it was not drawn yet, as any visitor's
      first visit does (D5). Its test plays only if the day has a word; without one it is skipped and says why.
*/
test.describe.configure({ mode: 'serial' })

let admin: Page
let publicUrl = ''
let importedWords = false
const players: Page[] = []
const pageErrors: string[] = []
let lobbyToken: string | undefined
let lobbyHost: Page | undefined
/*
    The three players and the runs before this one come from the same address: the limits per address (requests a
    minute, rooms a day) go up for the run and get back the values read at its start.
*/
const RUN_LIMITS: [string, string][] = [
    ['wordmaster-settings-ratelimit', '10000'],
    ['wordmaster-settings-party-daily', '1000']
]
let savedLimits: [string, string][] | undefined

const setLimits = async (limits: [string, string][]): Promise<[string, string][]> => {
    await admin.getByTestId('wordmaster-menu').click()
    await admin.getByTestId('wordmaster-menu-settings').click()
    const dialog = admin.getByTestId('wordmaster-settings-dialog')
    const before: [string, string][] = []
    for (const [testId, value] of limits) {
        const input = dialog.getByTestId(testId).locator('input')
        before.push([testId, await input.inputValue()])
        await input.fill(value)
    }
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog, `the limits could not be saved: ${JSON.stringify(limits)}`).toHaveCount(0)
    return before
}

const word = (w: string) => admin.getByTestId(`wordmaster-word-${w.toUpperCase()}`)
const search = () => admin.getByPlaceholder('Search words…')

const newPlayer = async (browser: Browser): Promise<Page> => {
    const context = await browser.newContext({ viewport: { width: 420, height: 900 } })
    const page = await context.newPage()
    page.on('pageerror', err => { pageErrors.push(`${err.message}\n${err.stack ?? ''}`) })
    players.push(page)
    return page
}

const typeName = async (page: Page, name: string): Promise<void> => {
    await page.getByTestId('party-name').fill(name)
}

const roomOf = (page: Page) => page.getByTestId('party-room')
const STREAM_URL = /\/rooms\/[^/]+\/events\?player=/

// A rejected guess stays typed, as in the game of the day: the player deletes it.
const erase = async (page: Page): Promise<void> => {
    for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace')
}

test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000)
    admin = await browser.newPage()
    admin.on('pageerror', err => { pageErrors.push(`${err.message}\n${err.stack ?? ''}`) })
    await openWordmaster(admin)
    await admin.getByTestId('channel-not-started').getByRole('button', { name: 'Start' }).click()
    await expect(admin.getByTestId('wordmaster-count-words')).toContainText('words', { timeout: 20000 })

    // the public page's address, as the settings show it
    await admin.getByTestId('wordmaster-menu').click()
    await admin.getByTestId('wordmaster-menu-settings').click()
    const dialog = admin.getByTestId('wordmaster-settings-dialog')
    publicUrl = await dialog.getByTestId('wordmaster-url-page').innerText()
    expect(publicUrl).toMatch(/\/channel\/wordmaster\/$/)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    savedLimits = await setLimits(RUN_LIMITS)

    // the run's words: never one that is already there
    await search().fill(E2E_PREFIX)
    await expect(admin.getByTestId('wordmaster-words')).toBeVisible()
    await admin.waitForTimeout(800)
    for (const w of E2E_PARTY_WORDS) expect(await word(w).count(), `'${w}' is already in the dictionary: the run does not touch it`).toBe(0)
    await admin.getByTestId('wordmaster-import').click()
    const importDialog = admin.getByTestId('wordmaster-import-dialog')
    await importDialog.getByTestId('wordmaster-import-text').locator('textarea').first().fill(E2E_PARTY_WORDS.join('\n'))
    await importDialog.getByTestId('wordmaster-import-solutions').click()
    await importDialog.getByRole('button', { name: 'Import' }).click()
    importedWords = true
    const result = admin.getByRole('dialog').filter({ hasText: 'Import words' })
    await expect(result).toContainText(`${E2E_PARTY_WORDS.length} words imported`, { timeout: 15000 })
    await result.getByRole('button', { name: /^ok$/i }).click()
})

test.afterEach(() => {
    const errors = pageErrors.splice(0)
    expect(errors, errors.join('\n---\n')).toEqual([])
})

test.afterAll(async () => {
    test.setTimeout(120_000)
    // a room this run left in the lobby is cancelled by its host
    if (lobbyHost && lobbyToken) {
        await lobbyHost.evaluate(async (token) => {
            const seats = JSON.parse(localStorage.getItem('wordmaster.rooms') ?? '{}') as Record<string, string>
            await fetch(`./api/v1/rooms/${token}/cancel`, { method: 'POST', headers: { 'x-wordmaster-player': seats[token] ?? '' } })
        }, lobbyToken).catch(() => { })
    }
    if (importedWords) {
        // the tests leave the console on another tab: the words are on the dictionary's
        await admin.getByTestId('wordmaster-tab-dictionary').click().catch(() => { })
        await search().fill(E2E_PREFIX).catch(() => { })
        for (const w of E2E_PARTY_WORDS) {
            if (await word(w).count().catch(() => 0)) {
                await admin.getByTestId(`wordmaster-delete-${w.toUpperCase()}`).click().catch(() => { })
                await admin.getByRole('button', { name: /^yes$/i }).click().catch(() => { })
            }
        }
        // a word left behind is said, never kept quiet
        for (const w of E2E_PARTY_WORDS) await expect(word(w), `'${w}' could not be deleted`).toHaveCount(0, { timeout: 10000 })
    }
    if (savedLimits) await setLimits(savedLimits)
    for (const p of players) await p.context().close().catch(() => { })
    await admin?.close()
})

test('a room: the host creates it, one joins by the link, one types the code; everybody sees everybody live', async ({ browser }) => {
    const host = await newPlayer(browser)
    await host.goto(publicUrl)
    await host.getByTestId('landing-party').click()
    await typeName(host, 'Ana e2e')
    await host.getByTestId('party-mode-together').click()
    await host.getByTestId('party-create').click()
    await expect(roomOf(host)).toHaveAttribute('data-status', 'lobby', { timeout: 15000 })
    const code = (await host.getByTestId('party-room-code').innerText()).trim()
    const token = (await host.getByTestId('party-token').innerText()).trim()
    expect(code).toMatch(/^[A-HJ-NP-Z]{6}$/)
    expect(token).toMatch(/^[0-9a-f-]{36}$/)
    lobbyHost = host
    lobbyToken = token
    await expect(host.getByTestId('party-start')).toBeDisabled()

    // by the link: the token is already there
    const bea = await newPlayer(browser)
    await bea.goto(`${publicUrl}?room=${token}`)
    await expect(bea.getByTestId('party-code')).toHaveValue(token)
    await typeName(bea, 'Bea e2e')
    await bea.getByTestId('party-join').click()
    await expect(roomOf(bea)).toHaveAttribute('data-status', 'lobby', { timeout: 15000 })

    // by the code, typed (lowercase: it is the same code)
    const carlos = await newPlayer(browser)
    await carlos.goto(publicUrl)
    await carlos.getByTestId('landing-party').click()
    await typeName(carlos, 'Bea e2e')
    await carlos.getByTestId('party-code').fill(code.toLowerCase())
    await carlos.getByTestId('party-join').click()
    await expect(carlos.locator('.toast')).toContainText('already in the room')
    await typeName(carlos, 'Carlos e2e')
    await carlos.getByTestId('party-join').click()
    await expect(roomOf(carlos)).toHaveAttribute('data-status', 'lobby', { timeout: 15000 })

    // the host's list grows by itself (server-sent events)
    for (const p of [host, bea, carlos]) await expect(p.getByTestId('party-players').locator('li')).toHaveCount(3, { timeout: 15000 })
    // a reload keeps the player in the room (their id in localStorage)
    await bea.reload()
    await expect(roomOf(bea)).toHaveAttribute('data-status', 'lobby', { timeout: 15000 })
    await expect(bea.getByTestId('party-players')).toContainText('Bea e2e · you')
})

test('the rounds: in turns, each proposes a word the others guess; the standings at the end', async () => {
    test.setTimeout(180_000)
    const [host, bea, carlos] = players
    await host.getByTestId('party-start').click()
    for (const p of players) await expect(roomOf(p)).toHaveAttribute('data-status', 'playing', { timeout: 15000 })
    await expect(host.getByTestId('party-room-code')).toHaveCount(0)
    lobbyHost = undefined

    for (let round = 1; round <= 3; round++) {
        // who proposes now: the one whose page asks for a word
        let proposer: Page | undefined
        await expect.poll(async () => {
            for (const p of [host, bea, carlos]) if (await p.getByTestId('party-propose').isVisible()) { proposer = p; return true }
            return false
        }, { timeout: 20000 }).toBe(true)
        const secret = E2E_PARTY_WORDS[round - 1]
        const decoy = E2E_PARTY_WORDS[3]
        const guessers = [host, bea, carlos].filter(p => p !== proposer)
        for (const g of guessers) await expect(g.getByText(/is choosing a word/)).toBeVisible({ timeout: 10000 })

        // mobile: one player's stream dies with an error answer (a proxy, a phone asleep) and the browser gives it up
        const cut = guessers[guessers.length - 1]
        if (round === 1) {
            await cut.route(STREAM_URL, r => r.fulfill({ status: 503, body: '' }))
            await cut.reload()
            await expect(cut.getByText(/is choosing a word/)).toBeVisible({ timeout: 10000 })
        }

        await proposer?.getByTestId('party-propose-word').fill('zzzzz')
        await proposer?.getByTestId('party-propose-send').click()
        await expect(proposer!.locator('.toast')).toContainText('not in the word list')
        await proposer?.getByTestId('party-propose-word').fill(secret.toUpperCase())
        await proposer?.getByTestId('party-propose-send').click()

        if (round === 1) {
            // with no stream the word that opened never arrives…
            await expect(guessers[0].getByTestId('party-board')).toBeVisible({ timeout: 15000 })
            await cut.waitForTimeout(1500)
            await expect(cut.getByTestId('party-board')).toHaveCount(0)
            // …until the phone wakes up: the room is read again
            await cut.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
            await expect(cut.getByTestId('party-board')).toBeVisible({ timeout: 10000 })
            // and once the way is clear the stream comes back by itself: the rest of the room is live again
            await cut.unroute(STREAM_URL)
        }

        for (const [i, g] of guessers.entries()) {
            await expect(g.getByTestId('party-board')).toBeVisible({ timeout: 15000 })
            // a guess that is not a word uses no try
            await g.keyboard.type('ZZZZZ')
            await g.keyboard.press('Enter')
            await expect(g.locator('.toast')).toContainText('Not in the word list')
            await erase(g)
            // the first one misses once; both get it
            if (i === 0) {
                await g.keyboard.type(decoy.toUpperCase())
                await g.keyboard.press('Enter')
                await expect(g.getByTestId('party-board').locator('.row').nth(0).locator('.tile.absent, .tile.present, .tile.correct')).toHaveCount(5, { timeout: 10000 })
                // the stream may paint the row before the guess's own answer arrives: until then the word is still
                // typed (next row) and a new letter is not taken
                await expect(g.getByTestId('party-board').locator('.row').nth(1)).toHaveText('', { timeout: 10000 })
            }
            await g.keyboard.type(secret.toUpperCase())
            await g.keyboard.press('Enter')
            await expect(g.getByTestId('party-board')).toHaveCount(0, { timeout: 15000 })
        }
        // closed: everybody sees the word and the points
        for (const p of [host, bea, carlos]) {
            const card = p.getByTestId(`party-round-${round}`)
            await expect(card).toContainText(secret.toUpperCase(), { timeout: 15000 })
            await expect(card).toContainText('+2')
            await expect(card).toContainText('+1')
        }
    }
    for (const p of [host, bea, carlos]) {
        await expect(roomOf(p)).toHaveAttribute('data-status', 'finished', { timeout: 20000 })
        await expect(p.getByTestId('party-standings').locator('li')).toHaveCount(3)
    }
    // every round gave 3 points: 9 in all
    const points = await host.getByTestId('party-standings').locator('li strong').allInnerTexts()
    expect(points.map(Number).reduce((a, b) => a + b, 0)).toBe(9)
})

test('console (RF27): the room is listed as finished; an admin cancels a room that waits, and its players see it', async ({ browser }) => {
    await admin.getByTestId('wordmaster-tab-rooms').click()
    await expect(admin.getByTestId('wordmaster-rooms')).toContainText('Ana e2e', { timeout: 15000 })
    const finished = admin.getByTestId('wordmaster-rooms').locator('tr', { hasText: 'Ana e2e' }).first()
    await expect(finished).toContainText('finished')

    const host = await newPlayer(browser)
    await host.goto(publicUrl)
    await host.getByTestId('landing-party').click()
    await typeName(host, 'Dani e2e')
    await host.getByTestId('party-mode-fewest').click()
    await host.getByTestId('party-create').click()
    await expect(roomOf(host)).toHaveAttribute('data-status', 'lobby', { timeout: 15000 })
    lobbyToken = (await host.getByTestId('party-token').innerText()).trim()
    lobbyHost = host

    await admin.getByTestId('wordmaster-rooms-refresh').click()
    await admin.getByTestId(`wordmaster-room-cancel-${lobbyToken}`).click()
    await admin.getByRole('button', { name: /^yes$/i }).click()
    await expect(admin.getByTestId(`wordmaster-room-${lobbyToken}`)).toContainText('cancelled', { timeout: 15000 })
    await expect(roomOf(host)).toHaveAttribute('data-status', 'cancelled', { timeout: 15000 })
    await expect(host.getByText('The room was cancelled')).toBeVisible()
    lobbyHost = undefined
})

test('the game of the day (F3): an invalid guess, a wrong one, a reload half-way, the right one, the share', async ({ browser }) => {
    const player = await newPlayer(browser)
    await player.goto(publicUrl)
    const subtitle = player.locator('.game-of-the-day')
    await expect(subtitle).not.toHaveText(/Guess the word of the day/, { timeout: 15000 })
    const text = await subtitle.innerText()
    // today's word is drawn on the first visit of the day: if there is nothing to draw from, the run does not do it
    test.skip(!/^Game #\d+/.test(text), `No game today on this environment: "${text}"`)

    // today's word, from the console (an admin sees the calendar)
    await admin.getByTestId('wordmaster-tab-calendar').click()
    const today = admin.locator('[data-testid^="wordmaster-day-"]', { hasText: '(today)' })
    await expect(today).toBeVisible({ timeout: 15000 })
    const secret = (await today.locator('td').nth(2).innerText()).trim()
    test.skip(!secret || secret === 'not played', 'Today has no word yet')
    // a game already played in this browser? a fresh context, so no
    await player.getByRole('button', { name: 'PLAY' }).click()
    await expect(player.locator('.board')).toBeVisible()
    await player.keyboard.type('ZZZZZ')
    await player.keyboard.press('Enter')
    await expect(player.locator('.toast')).toContainText('Not in the word list')
    await erase(player)
    await player.keyboard.type(E2E_PARTY_WORDS[3].toUpperCase())
    await player.keyboard.press('Enter')
    await expect(player.locator('.board .row').nth(0).locator('.tile.absent, .tile.present, .tile.correct')).toHaveCount(5, { timeout: 10000 })
    await player.reload()
    await expect(player.locator('.board .row').nth(0).locator('.tile.absent, .tile.present, .tile.correct')).toHaveCount(5, { timeout: 10000 })
    await player.keyboard.type(secret.toUpperCase())
    await player.keyboard.press('Enter')
    const sheet = player.locator('.sheet-panel')
    await expect(sheet).toBeVisible({ timeout: 10000 })
    await expect(sheet).toContainText(secret.toUpperCase())
    await expect(sheet.locator('a.rae')).toHaveAttribute('href', /^https:\/\/dle\.rae\.es\//)
})
