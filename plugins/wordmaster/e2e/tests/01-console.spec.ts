import { test, expect, Page } from '@playwright/test'
import { readFileSync } from 'fs'
import { E2E_PREFIX, E2E_WORDS, openWordmaster } from './helpers'

/*
    E2E of the Wordmaster console (F4) against the running dev environment: PRD criteria 6 (the admin loads the
    dictionary and sees the calendar) and 7 (the statistics, the settings).

    ⛔ Non-destructive:
    - The dictionary: it imports its own nonsense words (E2E_WORDS) only if none is there, and deletes them; nothing
      of the user's is changed. They go in as valid guesses (not solutions), so the calendar can never draw one.
    - The calendar: no day is ever fixed (a fixed day cannot be undone); the pin dialog is only opened and cancelled.
    - The settings: the title is changed and given back exactly as it was READ; the rest are only edited and discarded.

    One page for the whole run (serial + beforeAll): opening the SPA is the slow part.
*/
test.describe.configure({ mode: 'serial' })

let page: Page
const pageErrors: string[] = []

// What the run created or changed, to give back in afterAll whatever a failure left half-way.
let importedWords = false
let originalTitle: string | undefined
let titleChanged = false

const word = (w: string) => page.getByTestId(`wordmaster-word-${w.toUpperCase()}`)
const search = () => page.getByPlaceholder('Search words…')
const yes = () => page.getByRole('button', { name: /^yes$/i })
const countOf = async (testId: string): Promise<number> => Number((await page.getByTestId(testId).innerText()).split(' ')[0])

const openMenuItem = async (item: string): Promise<void> => {
    await page.getByTestId('wordmaster-menu').click()
    await page.getByTestId(item).click()
}

const deleteWord = async (w: string): Promise<void> => {
    await page.getByTestId(`wordmaster-delete-${w.toUpperCase()}`).click()
    await yes().click()
    await expect(word(w)).toHaveCount(0, { timeout: 10000 })
}

const settingsDialog = () => page.getByTestId('wordmaster-settings-dialog')
const titleInput = () => settingsDialog().getByTestId('wordmaster-settings-title').locator('input')

// The public page's <title>, straight from the router (what a player's browser gets).
const publicTitle = async (url: string): Promise<string> => {
    const html = await (await page.request.get(url)).text()
    return html.match(/<title>([^<]*)<\/title>/)?.[1] ?? ''
}

const saveTitle = async (title: string): Promise<void> => {
    await openMenuItem('wordmaster-menu-settings')
    await titleInput().fill(title)
    await settingsDialog().getByRole('button', { name: 'Save' }).click()
    await expect(settingsDialog()).toHaveCount(0)
}

test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000)
    page = await browser.newPage()
    page.on('pageerror', err => { pageErrors.push(`${err.message}\n${err.stack ?? ''}`) })
    await openWordmaster(page)
})

test.afterEach(() => {
    const errors = pageErrors.splice(0)
    expect(errors, errors.join('\n---\n')).toEqual([])
})

test.afterAll(async () => {
    test.setTimeout(120_000)
    // Only what this run changed, and only if it got that far.
    if (titleChanged && originalTitle !== undefined) await saveTitle(originalTitle).catch(() => { })
    if (importedWords) {
        await search().fill(E2E_PREFIX).catch(() => { })
        for (const w of E2E_WORDS) {
            if (await word(w).count().catch(() => 0)) await deleteWord(w).catch(() => { })
        }
    }
    await page?.close()
})

test('stopped, it says so; started, the console opens on the dictionary with its counts', async () => {
    const notStarted = page.getByTestId('channel-not-started')
    await expect(notStarted).toContainText('Wordmaster not started')
    await notStarted.getByRole('button', { name: 'Start' }).click()
    await expect(page.getByTestId('wordmaster-tab-dictionary')).toHaveAttribute('aria-selected', 'true', { timeout: 20000 })
    await expect(page.getByTestId('wordmaster-count-words')).toContainText('words', { timeout: 15000 })
    await expect(page.getByTestId('wordmaster-tab-calendar')).toBeVisible()
    await expect(page.getByTestId('wordmaster-tab-statistics')).toBeVisible()
    // The settings are a dialog from the menu, never a tab.
    await expect(page.getByRole('tab', { name: 'Settings' })).toHaveCount(0)
})

test('dictionary: an import adds the words that are words, and says which lines are not (criterion 6)', async () => {
    await search().fill(E2E_PREFIX)
    await expect(page.getByTestId('wordmaster-words')).toContainText('No word matches the search.', { timeout: 10000 })
    const before = await countOf('wordmaster-count-words')

    await page.getByTestId('wordmaster-import').click()
    const dialog = page.getByTestId('wordmaster-import-dialog')
    await expect(dialog.getByRole('button', { name: 'Import' })).toBeDisabled()
    await dialog.getByTestId('wordmaster-import-text').locator('textarea').first().fill([...E2E_WORDS, 'ab1', 'toolong'].join('\n'))
    // as valid guesses only: the calendar never draws them
    await dialog.getByTestId('wordmaster-import-solutions').click()
    await dialog.getByRole('button', { name: 'Import' }).click()
    importedWords = true

    const result = page.getByRole('dialog').filter({ hasText: 'Import words' })
    await expect(result).toContainText('5 lines read, 3 words imported', { timeout: 15000 })
    await expect(result).toContainText('2 rejected')
    await expect(result).toContainText('ab1')
    await result.getByRole('button', { name: /^ok$/i }).click()

    await expect(page.getByTestId('wordmaster-count-words')).toHaveText(`${before + 3} words`, { timeout: 10000 })
    for (const w of E2E_WORDS) await expect(word(w)).toBeVisible({ timeout: 10000 })
    await expect(word(E2E_WORDS[0])).toContainText(E2E_WORDS[0].toUpperCase())
})

test('dictionary: a word marked as a solution counts as one, and the filter separates the solutions from the valid guesses', async () => {
    const before = await countOf('wordmaster-count-solutions')
    const box = page.getByTestId(`wordmaster-solution-${E2E_WORDS[0].toUpperCase()}`).locator('input')
    await expect(box).not.toBeChecked()
    const byHand = page.getByTestId(`wordmaster-manual-${E2E_WORDS[0].toUpperCase()}`)
    await expect(byHand).toHaveCount(0)
    // the word can be looked up in the RAE dictionary, in a new tab
    const rae = page.getByTestId(`wordmaster-rae-${E2E_WORDS[0].toUpperCase()}`)
    await expect(rae).toHaveAttribute('href', `https://dle.rae.es/${E2E_WORDS[0]}`)
    await expect(rae).toHaveAttribute('target', '_blank')
    // A controlled box: it shows what the back answered, so it changes when the answer comes (not on the click).
    await box.click()
    await expect(page.getByTestId('wordmaster-count-solutions')).toHaveText(`${before + 1} solutions`, { timeout: 10000 })
    await expect(box).toBeChecked()
    // marked here, by hand: what Regenerate, Load RAE and an import leave alone
    await expect(byHand).toHaveText('by hand')

    const filter = async (name: string) => {
        await page.getByTestId('wordmaster-words-filter').click()
        await page.getByRole('option', { name, exact: true }).click()
    }
    await filter('Solutions')
    await expect(word(E2E_WORDS[0])).toBeVisible({ timeout: 10000 })
    await expect(word(E2E_WORDS[1])).toHaveCount(0)
    await filter('Valid guesses')
    await expect(word(E2E_WORDS[1])).toBeVisible({ timeout: 10000 })
    await expect(word(E2E_WORDS[0])).toHaveCount(0)
    await filter('All words')
    await expect(word(E2E_WORDS[0])).toBeVisible({ timeout: 10000 })
    await expect(word(E2E_WORDS[1])).toBeVisible()

    // back to a valid guess: nothing of the run may be drawn by the calendar
    await page.getByTestId(`wordmaster-solution-${E2E_WORDS[0].toUpperCase()}`).locator('input').click()
    await expect(page.getByTestId('wordmaster-count-solutions')).toHaveText(`${before} solutions`, { timeout: 10000 })
    // unmarked by hand is by hand too
    await expect(byHand).toHaveText('by hand')
})

test('dictionary: the export downloads every word, one per line', async () => {
    const download = page.waitForEvent('download')
    await page.getByTestId('wordmaster-export').click()
    const file = await download
    expect(file.suggestedFilename()).toBe('wordmaster-words.txt')
    const lines = readFileSync(await file.path(), 'utf-8').split('\n')
    for (const w of E2E_WORDS) expect(lines).toContain(w)
})

test('dictionary: a word is deleted after confirming, and kept when the answer is no', async () => {
    await page.getByTestId(`wordmaster-delete-${E2E_WORDS[2].toUpperCase()}`).click()
    await page.getByRole('button', { name: /^no$/i }).click()
    await expect(word(E2E_WORDS[2])).toBeVisible()
    await deleteWord(E2E_WORDS[2])
})

test('calendar: the next 30 days apart from the played ones, today marked among the played; only a future day can be fixed (criterion 6)', async () => {
    await page.getByTestId('wordmaster-tab-calendar').click()
    const days = page.getByTestId('wordmaster-calendar-next').locator('[data-testid^="wordmaster-day-"]')
    await expect(days).toHaveCount(30, { timeout: 15000 })
    await expect(days.filter({ hasText: '(today)' })).toHaveCount(0)
    const played = page.getByTestId('wordmaster-calendar-played')
    const today = played.locator('[data-testid^="wordmaster-day-"]', { hasText: '(today)' })
    await expect(today).toHaveCount(1)
    const todayDate = ((await today.getAttribute('data-testid')) ?? '').replace('wordmaster-day-', '')
    // a played day (today included) can no longer be fixed: it has no button
    await expect(page.getByTestId(`wordmaster-pin-${todayDate}`)).toHaveCount(0)
    await expect(played.locator('[data-testid^="wordmaster-pin-"]')).toHaveCount(0)
    // the next days go up from tomorrow, the played ones down from today
    const nextDates = await days.evaluateAll(rows => rows.map(r => r.getAttribute('data-testid') ?? ''))
    expect(nextDates).toEqual([...nextDates].sort())
    expect(nextDates[0].replace('wordmaster-day-', '') > todayDate).toBe(true)
    const playedDates = await played.locator('[data-testid^="wordmaster-day-"]').evaluateAll(rows => rows.map(r => r.getAttribute('data-testid') ?? ''))
    expect(playedDates[0]).toBe(`wordmaster-day-${todayDate}`)
    expect(playedDates).toEqual([...playedDates].sort().reverse())

    // The last day of the range is in the future: its dialog checks the word, and is cancelled.
    const lastDate = ((await days.evaluateAll(rows => rows.map(r => r.getAttribute('data-testid') ?? '').sort().pop())) ?? '').replace('wordmaster-day-', '')
    await expect(page.getByTestId(`wordmaster-pin-${lastDate}`)).toBeEnabled()
    await page.getByTestId(`wordmaster-pin-${lastDate}`).click()
    const dialog = page.getByTestId('wordmaster-pin-dialog')
    await expect(dialog).toContainText(`Word of ${lastDate}`)
    await dialog.getByTestId('wordmaster-pin-word').locator('input').fill('ab1')
    await expect(dialog).toContainText("'ab1' is not a 5-letter word of the alphabet")
    await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
})

test('statistics: one row per day of the period, the chart, and a custom range that says what is wrong (criterion 7)', async () => {
    await page.getByTestId('wordmaster-tab-statistics').click()
    const rows = page.locator('[data-testid^="wordmaster-stats-2"]')
    await expect(rows).toHaveCount(30, { timeout: 15000 })
    // every day says its word, or that it was not played
    await expect(page.locator('[data-testid^="wordmaster-stats-word-"]')).toHaveCount(30)
    await expect(page.getByTestId('wordmaster-stats-chart').locator('.recharts-line')).toHaveCount(3)
    await expect(page.getByTestId('wordmaster-stats-from')).toBeDisabled()

    await page.getByTestId('wordmaster-stats-period').click()
    await page.getByRole('option', { name: 'Last 7 days' }).click()
    await expect(rows).toHaveCount(7, { timeout: 15000 })

    await page.getByTestId('wordmaster-stats-period').click()
    await page.getByRole('option', { name: 'Custom' }).click()
    await expect(page.getByTestId('wordmaster-stats-from')).toBeEnabled()
    // Custom starts from the range shown; a start after the end is refused, and said.
    const to = await page.getByTestId('wordmaster-stats-to').inputValue()
    await page.getByTestId('wordmaster-stats-from').fill(`${Number(to.slice(0, 4)) + 1}${to.slice(4)}`)
    await expect(page.getByTestId('wordmaster-stats-error')).toHaveText('The range starts after it ends')
    await expect(rows).toHaveCount(7)
})

test('menu: Settings, Public page, API docs and Exit; the pages open the public URLs', async () => {
    await page.getByTestId('wordmaster-menu').click()
    for (const item of ['settings', 'public', 'docs', 'exit']) await expect(page.getByTestId(`wordmaster-menu-${item}`)).toBeVisible()
    const popup = page.waitForEvent('popup')
    await page.getByTestId('wordmaster-menu-public').click()
    const opened = await popup
    expect(opened.url()).toMatch(/\/channel\/wordmaster\/$/)
    await opened.close()
})

test('settings: the URLs, a risky change warns in its own field, and Cancel offers to discard', async () => {
    await openMenuItem('wordmaster-menu-settings')
    const dialog = settingsDialog()
    await expect(dialog.getByTestId('wordmaster-url-page')).toHaveText(/\/channel\/wordmaster\/$/)
    await expect(dialog.getByTestId('wordmaster-url-docs')).toHaveText(/\/channel\/wordmaster\/api\/v1\/docs\/$/)

    const zone = dialog.getByTestId('wordmaster-settings-timezone')
    await expect(zone).toContainText('When the day changes for every player')
    await zone.locator('input').fill('America/New_York')
    await expect(zone).toContainText('Moves when the day changes')

    await zone.locator('input').fill('Not/AZone')
    await expect(dialog).toContainText("'Not/AZone' is not a time zone")
    await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled()

    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toContainText('Discard your changes?')
    await dialog.getByRole('button', { name: 'Discard' }).click()
    await expect(dialog).toHaveCount(0)
})

test('settings: a new page title reaches the public page at once, and is given back (criterion 7)', async () => {
    await openMenuItem('wordmaster-menu-settings')
    const url = await settingsDialog().getByTestId('wordmaster-url-page').innerText()
    originalTitle = await titleInput().inputValue()
    await settingsDialog().getByRole('button', { name: 'Cancel' }).click()

    titleChanged = true
    await saveTitle('Wordmaster e2e')
    await expect.poll(() => publicTitle(url), { timeout: 10000 }).toBe('Wordmaster e2e')

    await saveTitle(originalTitle)
    titleChanged = false
    await expect.poll(() => publicTitle(url), { timeout: 10000 }).toBe(originalTitle)
})

test('dictionary: the run leaves no word of its own', async () => {
    await page.getByTestId('wordmaster-tab-dictionary').click()
    await search().fill(E2E_PREFIX)
    for (const w of E2E_WORDS) {
        if (await word(w).count()) await deleteWord(w)
    }
    importedWords = false
    await expect(page.getByTestId('wordmaster-words')).toContainText('No word matches the search.', { timeout: 10000 })
})
