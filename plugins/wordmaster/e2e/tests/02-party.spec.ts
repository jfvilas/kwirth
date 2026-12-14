import { test, expect, Page, Browser } from '@playwright/test'
import { E2E_PARTY_WORDS, E2E_PREFIX, openWordmaster } from './helpers'

/*
    E2E of the party rooms (F6, PRD §11, F6b) and of the game of the day (F3) on the public page, against the running
    dev environment. Three players, each in their own browser context (their own localStorage): the host creates the
    room, one joins by the shared URL (?room=<token>), one by typing the short code. The host sets up a match (one
    Base round, then one Your word) and launches it: the first round's word is the platform's, unknown to the run, so one
    player uses all their tries, is shown the word (D26) and the others type it; the second is proposed.

    ⛔ Non-destructive:
    - The dictionary: its own nonsense words (E2E_PARTY_WORDS) go in as valid guesses (never solutions: neither the
      calendar nor a match can draw them) only if none is there, and are deleted at the end. A match draws its
      words from the solutions already there: it needs some (the dictionary loaded), and changes none.
    - The rooms it creates are closed (the console has no delete): the retention (D24) removes them after the
      configured days. A room left open by a failure is closed by its host.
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
let openToken: string | undefined
let openHost: Page | undefined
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

/*
    A word as a player types it. A drawn word may have accents (they do not count) or Ñ: the keyboard of a desktop
    has no key for them (Playwright would only insert the text, with no key event), so the accents go and the Ñ is
    the one of the page's own keyboard, as on a phone.
*/
const typeWord = async (page: Page, text: string): Promise<void> => {
    for (const letter of Array.from(text.toUpperCase())) {
        if (letter === 'Ñ') await page.locator('.keyboard').getByRole('button', { name: 'Ñ', exact: true }).click()
        else await page.keyboard.press(letter.normalize('NFD').replace(/\p{M}/gu, ''))
    }
}

/*
    A guess on the board: its row painted with its hints, and its answer processed (the stream may paint the row
    before the guess's own answer arrives: until then the word is still typed in the next row and a letter is not
    taken). The last one of a game is not waited for: the board goes.
*/
const guess = async (page: Page, text: string, row: number, last = false): Promise<void> => {
    await typeWord(page, text)
    await page.keyboard.press('Enter')
    if (last) return
    const board = page.getByTestId('party-board')
    await expect(board.locator('.row').nth(row).locator('.tile.absent, .tile.present, .tile.correct')).toHaveCount(5, { timeout: 10000 })
    await expect(board.locator('.row').nth(row + 1)).toHaveText('', { timeout: 10000 })
}

const pointsOf = async (page: Page): Promise<number[]> => (await page.getByTestId('party-standings').locator('li strong').allInnerTexts()).map(Number)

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
    // a room this run left open is closed by its host
    if (openHost && openToken) {
        await openHost.evaluate(async (token) => {
            const seats = JSON.parse(localStorage.getItem('wordmaster.rooms') ?? '{}') as Record<string, string>
            await fetch(`./api/v1/rooms/${token}/close`, { method: 'POST', headers: { 'x-wordmaster-player': seats[token] ?? '' } })
        }, openToken).catch(() => { })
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
    await host.getByTestId('party-create').click()
    await expect(roomOf(host)).toHaveAttribute('data-status', 'open', { timeout: 15000 })
    await expect(roomOf(host)).toHaveAttribute('data-match', 'none')
    const code = (await host.getByTestId('party-room-code').innerText()).trim()
    const token = (await host.getByTestId('party-token').innerText()).trim()
    expect(code).toMatch(/^[A-HJ-NP-Z]{6}$/)
    expect(token).toMatch(/^[0-9a-f-]{36}$/)
    openHost = host
    openToken = token
    // alone, the host may launch a match and play it alone, but with no Your word rounds
    await expect(host.getByTestId('party-setup')).toBeVisible()
    await expect(host.getByTestId('party-launch')).toBeEnabled()
    await expect(host.getByTestId('party-rounds-proposed-more')).toBeDisabled()
    await expect(host.getByTestId('party-mode-proposed')).toContainText('With two players at least')
    // nothing played yet: the room cannot be closed by its host
    await expect(host.getByRole('button', { name: 'CLOSE THE ROOM' })).toHaveCount(0)

    // by the link: the token is already there
    const bea = await newPlayer(browser)
    await bea.goto(`${publicUrl}?room=${token}`)
    await expect(bea.getByTestId('party-code')).toHaveValue(token)
    await typeName(bea, 'Bea e2e')
    await bea.getByTestId('party-join').click()
    await expect(roomOf(bea)).toHaveAttribute('data-status', 'open', { timeout: 15000 })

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
    await expect(roomOf(carlos)).toHaveAttribute('data-status', 'open', { timeout: 15000 })

    // the host's list grows by itself (server-sent events)
    for (const p of [host, bea, carlos]) await expect(p.getByTestId('party-players').locator('li')).toHaveCount(3, { timeout: 15000 })
    await expect(host.getByTestId('party-rounds-proposed-more')).toBeEnabled()
    // only the host sets up matches
    for (const p of [bea, carlos]) {
        await expect(p.getByTestId('party-setup')).toHaveCount(0)
        await expect(p.getByText('Waiting for the host to launch a match')).toBeVisible()
    }
    // a reload keeps the player in the room (their id in localStorage)
    await bea.reload()
    await expect(roomOf(bea)).toHaveAttribute('data-status', 'open', { timeout: 15000 })
    await expect(bea.getByTestId('party-players')).toContainText('Bea e2e · you')
    // the party screen lists the player's open rooms: back to this one from there
    await bea.goto(`${publicUrl}#/party`)
    const mine = bea.getByTestId(`party-my-room-${token}`)
    await expect(mine).toContainText(code, { timeout: 15000 })
    await expect(mine).toContainText('host Ana e2e · 3 players')
    await bea.getByTestId(`party-my-room-open-${token}`).click()
    await expect(roomOf(bea)).toHaveAttribute('data-status', 'open', { timeout: 15000 })
    await expect(bea.getByTestId('party-players')).toContainText('Bea e2e · you')
})

test('a match: set up and launched by the host; a platform round, the standings in the pause, a proposed round, the end', async () => {
    test.setTimeout(240_000)
    const [host, bea, carlos] = players

    // the set-up: 5 Base to begin with, down to 1, and 1 Your word; a pause long enough to look at it
    await expect(host.getByTestId('party-rounds-base')).toHaveText('5')
    await expect(host.getByTestId('party-propose-seconds')).toBeHidden()
    for (let i = 0; i < 4; i++) await host.getByTestId('party-rounds-base-less').click()
    await host.getByTestId('party-rounds-proposed-more').click()
    await expect(host.getByTestId('party-propose-seconds')).toBeVisible()
    await expect(host.getByTestId('party-rounds-base')).toHaveText('1')
    await expect(host.getByTestId('party-rounds-proposed')).toHaveText('1')
    await host.getByTestId('party-pause-seconds').fill('8')
    await host.getByTestId('party-launch').click()
    for (const p of players) await expect(roomOf(p)).toHaveAttribute('data-match', 'playing', { timeout: 15000 })

    // round 1, Base: the platform's word. Carlos uses his six tries on the run's words and is shown it (D26)
    for (const p of players) await expect(p.getByTestId('party-board')).toBeVisible({ timeout: 15000 })
    await expect(host.getByTestId('party-board')).toContainText('Round 1 · Base')
    for (let i = 0; i < 6; i++) await guess(carlos, E2E_PARTY_WORDS[i % E2E_PARTY_WORDS.length], i, i === 5)
    await expect(carlos.getByTestId('party-board')).toHaveCount(0, { timeout: 15000 })
    const shown = carlos.getByTestId('party-round-1').locator('a.rae')
    await expect(shown).toBeVisible({ timeout: 15000 })
    const secret = (await shown.innerText()).trim()
    expect(secret).toMatch(/^\S{5}$/)
    // still playing, the others do not see it
    await expect(bea.getByTestId('party-board')).toBeVisible()
    await expect(bea.locator('a.rae')).toHaveCount(0)
    for (const p of [host, bea]) {
        await guess(p, secret, 0, true)
        await expect(p.getByTestId('party-board')).toHaveCount(0, { timeout: 15000 })
    }
    // the pause: the round's word and points, the standings (Base: 3 to each winner), the next round's countdown
    for (const p of players) {
        await expect(p.getByTestId('party-pause')).toBeVisible({ timeout: 15000 })
        await expect(p.getByTestId('party-round-1')).toContainText(secret.toUpperCase())
        expect((await pointsOf(p)).sort()).toEqual([0, 3, 3])
    }

    // round 2, Your word: who proposes now is the one whose page asks for a word
    let proposer: Page | undefined
    await expect.poll(async () => {
        for (const p of players) if (await p.getByTestId('party-propose').isVisible()) { proposer = p; return true }
        return false
    }, { timeout: 20000 }).toBe(true)
    const guessers = players.filter(p => p !== proposer)
    for (const g of guessers) await expect(g.getByText(/is choosing a word/)).toBeVisible({ timeout: 10000 })

    // mobile: one player's stream dies with an error answer (a proxy, a phone asleep) and the browser gives it up
    const cut = guessers[1]
    await cut.route(STREAM_URL, r => r.fulfill({ status: 503, body: '' }))
    await cut.reload()
    await expect(cut.getByText(/is choosing a word/)).toBeVisible({ timeout: 10000 })

    const mine = E2E_PARTY_WORDS[0]
    await proposer?.getByTestId('party-propose-word').fill('zzzzz')
    await proposer?.getByTestId('party-propose-send').click()
    await expect(proposer!.locator('.toast')).toContainText('not in the word list')
    await proposer?.getByTestId('party-propose-word').fill(mine.toUpperCase())
    await proposer?.getByTestId('party-propose-send').click()

    // with no stream the word that opened never arrives…
    await expect(guessers[0].getByTestId('party-board')).toBeVisible({ timeout: 15000 })
    await cut.waitForTimeout(1500)
    await expect(cut.getByTestId('party-board')).toHaveCount(0)
    // …until the phone wakes up: the room is read again
    await cut.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(cut.getByTestId('party-board')).toBeVisible({ timeout: 10000 })
    // and once the way is clear the stream comes back by itself: the rest of the match is live again
    await cut.unroute(STREAM_URL)

    // the first misses once (a word not in the list uses no try), the second gets it at once
    const [first, second] = guessers
    await first.keyboard.type('ZZZZZ')
    await first.keyboard.press('Enter')
    await expect(first.locator('.toast')).toContainText('Not in the word list')
    await erase(first)
    await guess(first, E2E_PARTY_WORDS[3], 0)
    await guess(first, mine, 1, true)
    await guess(second, mine, 0, true)

    // the end: the final standings (Base gave 3 + 3, Your word 2 + 2, as Base: 10 in all), the room waits for another match
    for (const p of players) {
        await expect(roomOf(p)).toHaveAttribute('data-match', 'none', { timeout: 20000 })
        await expect(p.getByTestId('party-final')).toContainText('Match 1: final standings')
        await expect(p.getByTestId('party-round-2')).toContainText(mine.toUpperCase())
        expect((await pointsOf(p)).reduce((a, b) => a + b, 0)).toBe(10)
        await expect(p.getByTestId('party-history')).toContainText('Match 1')
    }
    // the next match's set-up starts as the last one was
    await expect(host.getByTestId('party-rounds-base')).toHaveText('1')
    await expect(host.getByTestId('party-rounds-proposed')).toHaveText('1')
    await expect(host.getByTestId('party-rounds-fewest')).toHaveText('0')
    // a match played: now the host may close the room (only the host)
    await expect(host.getByRole('button', { name: 'CLOSE THE ROOM' })).toBeVisible()
    await expect(bea.getByRole('button', { name: 'CLOSE THE ROOM' })).toHaveCount(0)
})

test('console (RF27): the room listed with its match; another launched; an admin closes the room and its players see it', async () => {
    const [host, bea] = players
    await admin.getByTestId('wordmaster-tab-rooms').click()
    const row = admin.getByTestId(`wordmaster-room-${openToken}`)
    await expect(row).toContainText('Ana e2e', { timeout: 15000 })
    await expect(row).toContainText('open')

    // a match needs a round: none chosen, no launch
    await host.getByTestId('party-rounds-base-less').click()
    await host.getByTestId('party-rounds-proposed-less').click()
    await expect(host.getByTestId('party-rounds-base-less')).toBeDisabled()
    await expect(host.getByTestId('party-propose-seconds')).toBeHidden()
    await expect(host.getByTestId('party-launch')).toBeDisabled()
    // shrinking's tries: marked, a launch again; unmarked, none
    await host.getByTestId('party-shrinking-3').click()
    await expect(host.getByTestId('party-shrinking-3')).toHaveAttribute('aria-pressed', 'true')
    await expect(host.getByTestId('party-launch')).toBeEnabled()
    await host.getByTestId('party-shrinking-3').click()
    await expect(host.getByTestId('party-shrinking-3')).toHaveAttribute('aria-pressed', 'false')
    await expect(host.getByTestId('party-launch')).toBeDisabled()
    // a second match, Your word only: it is on when the admin closes the room
    await host.getByTestId('party-rounds-proposed-more').click()
    await host.getByTestId('party-launch').click()
    for (const p of players.slice(0, 3)) await expect(roomOf(p)).toHaveAttribute('data-match', 'playing', { timeout: 15000 })

    await admin.getByTestId('wordmaster-rooms-refresh').click()
    await expect(row).toContainText('playing', { timeout: 15000 })
    await admin.getByTestId(`wordmaster-room-close-${openToken}`).click()
    await admin.getByRole('button', { name: /^yes$/i }).click()
    await expect(row).toContainText('closed', { timeout: 15000 })
    for (const p of [host, bea]) {
        await expect(roomOf(p)).toHaveAttribute('data-status', 'closed', { timeout: 15000 })
        await expect(p.getByText('The room is closed')).toBeVisible()
        await expect(p.getByTestId('party-final')).toContainText('Match 2 was stopped')
    }
    openHost = undefined
})

test('Your rooms: a guest leaves a room from their list; its host closes it from there', async () => {
    const [host, bea] = players
    // a room of its own for this test (the closed one is not listed)
    await host.goto(`${publicUrl}#/party`)
    await host.getByTestId('party-create').click()
    await expect(roomOf(host)).toHaveAttribute('data-status', 'open', { timeout: 15000 })
    const token = (await host.getByTestId('party-token').innerText()).trim()
    openHost = host
    openToken = token
    await bea.goto(`${publicUrl}?room=${token}#/party`)
    await bea.getByTestId('party-join').click()
    await expect(roomOf(bea)).toHaveAttribute('data-status', 'open', { timeout: 15000 })

    // the guest leaves: off their list, and out of the room (which stays open)
    await bea.goto(`${publicUrl}#/party`)
    await expect(bea.getByTestId(`party-my-room-${token}`)).toContainText('host Ana e2e', { timeout: 15000 })
    bea.once('dialog', d => void d.accept())
    await bea.getByTestId(`party-my-room-close-${token}`).click()
    await expect(bea.getByTestId(`party-my-room-${token}`)).toHaveCount(0)
    await bea.reload()
    await expect(bea.getByTestId('party-name')).toBeVisible()
    await expect(bea.getByTestId(`party-my-room-${token}`)).toHaveCount(0)

    // the host: closed for everybody
    await host.goto(`${publicUrl}#/party`)
    await expect(host.getByTestId(`party-my-room-${token}`)).toContainText('you host · 1 player', { timeout: 15000 })
    host.once('dialog', d => void d.accept())
    await host.getByTestId(`party-my-room-close-${token}`).click()
    await expect(host.getByTestId(`party-my-room-${token}`)).toHaveCount(0, { timeout: 15000 })
    await admin.getByTestId('wordmaster-rooms-refresh').click()
    await expect(admin.getByTestId(`wordmaster-room-${token}`)).toContainText('closed', { timeout: 15000 })
    openHost = undefined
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
    await player.getByRole('button', { name: 'PLAY', exact: true }).click()
    await expect(player.locator('.board')).toBeVisible()
    await player.keyboard.type('ZZZZZ')
    await player.keyboard.press('Enter')
    await expect(player.locator('.toast')).toContainText('Not in the word list')
    await erase(player)
    // a tile of the row touched takes the next letter, which goes on to the next empty tile; an arrow moves back
    const tiles = player.locator('.board .row').nth(0).locator('.tile')
    await player.keyboard.type('AB')
    await tiles.nth(3).click()
    await expect(tiles.nth(3)).toHaveClass(/active/)
    await player.keyboard.type('C')
    await expect(tiles).toHaveText(['A', 'B', '', 'C', ''])
    await expect(tiles.nth(4)).toHaveClass(/active/)
    await player.keyboard.type('D')
    await expect(tiles.nth(2)).toHaveClass(/active/)
    await player.keyboard.press('ArrowLeft')
    await expect(tiles.nth(1)).toHaveClass(/active/)
    await player.keyboard.press('Enter')
    await expect(player.locator('.toast')).toContainText('Not enough letters')
    // from the last tile, delete empties the row
    for (let i = 0; i < 4; i++) await player.keyboard.press('ArrowRight')
    await expect(tiles.nth(4)).toHaveClass(/active/)
    await erase(player)
    await expect(tiles).toHaveText(['', '', '', '', ''])
    await player.keyboard.type(E2E_PARTY_WORDS[3].toUpperCase())
    await player.keyboard.press('Enter')
    await expect(player.locator('.board .row').nth(0).locator('.tile.absent, .tile.present, .tile.correct')).toHaveCount(5, { timeout: 10000 })
    await player.reload()
    await expect(player.locator('.board .row').nth(0).locator('.tile.absent, .tile.present, .tile.correct')).toHaveCount(5, { timeout: 10000 })
    await typeWord(player, secret)
    await player.keyboard.press('Enter')
    const sheet = player.locator('.sheet-panel')
    await expect(sheet).toBeVisible({ timeout: 10000 })
    await expect(sheet).toContainText(secret.toUpperCase())
    await expect(sheet.locator('a.rae')).toHaveAttribute('href', /^https:\/\/dle\.rae\.es\//)
})
