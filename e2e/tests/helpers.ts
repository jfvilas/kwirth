import { Page, expect } from '@playwright/test'

export const USER = process.env.WM_E2E_USER ?? 'admin'
export const PASS = process.env.WM_E2E_PASS ?? ''
export const CLUSTER = process.env.WM_E2E_CLUSTER ?? 'inCluster'
export const CHANNEL = 'wordmaster'

/*
    The words this e2e owns: nonsense, so that no dictionary of the user's has them. The run imports them, works
    with them and deletes them; if one is already there when it starts, the run stops (it never touches a word it
    did not create).
*/
export const E2E_PREFIX = 'qxzw'
export const E2E_WORDS = ['qxzwj', 'qxzwk', 'qxzwv']
// The party's (02): the words its players propose and guess, as valid guesses only.
export const E2E_PARTY_WORDS = ['qxzwb', 'qxzwc', 'qxzwd', 'qxzwf']

export async function login(page: Page): Promise<void> {
    await page.goto('/')
    const userField = page.getByLabel('User')
    const combo = page.getByRole('combobox').first()
    await Promise.race([
        userField.waitFor({ state: 'visible', timeout: 90000 }).catch(() => { }),
        combo.waitFor({ state: 'visible', timeout: 90000 }).catch(() => { })
    ])
    if (await userField.isVisible().catch(() => false)) {
        await userField.fill(USER)
        await page.getByLabel('Password').fill(PASS)
        await page.getByRole('button', { name: 'OK' }).click()
    }
    await expect(combo).toBeVisible({ timeout: 60000 })
    // The plugins' front bundles load after the login, and the core computes the channel list when the cluster is
    // chosen: wait for this one first.
    await page.waitForFunction((id) => Boolean((window as unknown as { __kwirth_plugins__?: Record<string, unknown> }).__kwirth_plugins__?.[id]), CHANNEL, { timeout: 90000 })
    await page.waitForTimeout(1000)
}

async function pickCombo(page: Page, index: number, option: string): Promise<void> {
    await page.getByRole('combobox').nth(index).click()
    await page.getByRole('listbox').waitFor({ state: 'visible', timeout: 5000 })
    await page.getByRole('option', { name: option, exact: true }).click()
    await page.waitForTimeout(600)
}

/** Cluster → View=cluster → channel wordmaster → ADD. Left added and NOT started. */
export async function openWordmaster(page: Page): Promise<void> {
    await login(page)
    await pickCombo(page, 0, CLUSTER)
    await pickCombo(page, 1, 'cluster')
    const count = await page.getByRole('combobox').count()
    await page.getByRole('combobox').nth(count - 1).click()
    await page.getByRole('listbox').waitFor({ state: 'visible', timeout: 5000 })
    await page.getByRole('option', { name: CHANNEL, exact: true }).click()
    // The listbox is still closing: an ADD clicked through it adds nothing.
    await page.waitForTimeout(400)
    await page.getByRole('button', { name: 'ADD', exact: true }).click({ force: true })
    await page.waitForTimeout(1500)
}
