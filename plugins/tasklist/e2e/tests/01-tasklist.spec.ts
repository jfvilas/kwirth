import { test, expect, Page } from '@playwright/test'
import { execFileSync, spawn } from 'child_process'
import {
    createFixture, deleteFixture, dialog, exists, headers, LOGOFF_NAMESPACE, menu, NAMESPACE, namespaceAlive, nodeNames, openTasklist, podsOf,
    historyLimitOf, root, row, USER, rows, tab, uidOf, editorReplace, waitForRow, win
} from './helpers'

/*
    E2E of the Task Manager, the PRD acceptance criteria against the running dev environment.

    ⛔ Non-destructive: it creates its own namespaces (tasklist-e2e, tasklist-e2e-logoff) and deletes them at the
    end. Everything it ends, creates or logs off is its own. Shut Down is only opened and cancelled: no node is
    ever cordoned or drained.

    One page for the whole run (serial + beforeAll): opening the SPA is the slow part.
*/
test.describe.configure({ mode: 'serial' })

const SHOTS = '../docs/screenshots'   // relative to plugins/tasklist/e2e (Playwright's cwd)

let page: Page

const processes = () => win(page).getByTestId('tl-processes')
const applications = () => win(page).getByTestId('tl-applications')

/*
    A README capture of the window. The dev cluster has other people's namespaces in it: for the Processes and Users
    captures the rows that are not the fixture's are taken out of the DOM first (they are only hidden from the
    picture; the next snapshot paints them back).
*/
const shot = async (name: string, onlyFixture = false, wholeDesktop = false): Promise<void> => {
    if (onlyFixture) {
        await page.evaluate((ns) => {
            const lists = ['tl-processes', 'tl-applications', 'tl-users'].map(id => `[data-testid="${id}"] tbody tr`).join(', ')
            for (const tr of Array.from(document.querySelectorAll(lists))) {
                if (!tr.textContent?.includes(ns)) (tr as HTMLElement).style.display = 'none'
            }
        }, NAMESPACE)
    }
    await page.waitForTimeout(300)
    await (wholeDesktop ? root(page) : win(page)).screenshot({ path: `${SHOTS}/${name}.png` })
}

/*
    A browser pod's Chromium DevTools, through a port-forward: its pages, and a script run in one of them (with a user
    gesture, as a click would be). For what a page does by itself and the e2e cannot click (window.open, window.close).
*/
const podDevtools = async (pod: string) => {
    const port = 19400 + Math.floor(Math.random() * 400)
    const forward = spawn('kubectl', ['port-forward', '-n', 'kubernetesxp-browsers', `pod/${pod}`, `${port}:9222`])
    await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('port-forward did not start')), 15000)
        forward.stdout.on('data', d => { if (String(d).includes('Forwarding')) { clearTimeout(timer); resolve() } })
    })
    const local = (url: string) => url.replace('127.0.0.1:9222', `127.0.0.1:${port}`)
    return {
        pages: async () => ((await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[])
            .filter(p => p.type === 'page').map(p => ({ ...p, webSocketDebuggerUrl: local(p.webSocketDebuggerUrl) })),
        evaluate: (wsUrl: string, expression: string) => new Promise<unknown>((resolve, reject) => {
            const ws = new WebSocket(wsUrl)
            ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, userGesture: true, returnByValue: true } }))
            ws.onmessage = e => { const m = JSON.parse(String(e.data)); if (m.id === 1) { ws.close(); resolve(m.result) } }
            ws.onerror = () => reject(new Error('DevTools refused'))
        }),
        close: () => { forward.kill() }
    }
}

/*
    The Web Browser and the PWA run in the user's remote Chromium (D33): they load public pages (example.com,
    example.org, google.com), which the browser pod reaches through the internet — it reaches nothing else.
*/
test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000)
    createFixture()
    page = await browser.newPage()
    // an exception in the page (a handler that throws) fails the run, with what it said
    page.on('pageerror', err => { pageErrors.push(`${err.message}\n${err.stack ?? ''}`) })
    await openTasklist(page)
})

const pageErrors: string[] = []

test.afterEach(() => {
    const errors = pageErrors.splice(0)
    expect(errors, errors.join('\n---\n')).toEqual([])
})

test.afterAll(async () => {
    await page?.goto('about:blank').catch(() => { })
    await page?.close()
    deleteFixture()
})

test('stopped, it says so; started, the desktop is empty; start → Task Manager opens it on Processes', async () => {
    const notStarted = page.getByTestId('channel-not-started')
    await expect(notStarted).toContainText('KubernetesXP not started')
    await notStarted.getByRole('button', { name: 'Start' }).click()
    // the desktop and its taskbar, and no window on it (D24)
    const bar = page.getByTestId('tl-taskbar')
    await expect(bar).toBeVisible({ timeout: 20000 })
    await expect(win(page)).toHaveCount(0)
    await expect(bar.getByTestId('tl-task-taskmanager')).toHaveCount(0)
    await expect(bar.getByTestId('tl-tray-cpu')).toHaveCount(0)
    /*
        The Recycle Bin, on the desktop — in its bottom right corner, or where the user left it (the e2e's user is a
        real one, whose preferences it reads): a click selects it, a click on the desktop drops it
    */
    const bin = root(page).getByTestId('tl-recycle-bin')
    await expect(bin).toContainText('Recycle Bin')
    const desk = (await root(page).getByTestId('tl-desktop').boundingBox())!
    const b = (await bin.boundingBox())!
    expect(b.x).toBeGreaterThanOrEqual(desk.x)
    expect(b.y).toBeGreaterThanOrEqual(desk.y)
    expect(b.x + b.width).toBeLessThanOrEqual(desk.x + desk.width + 1)
    expect(b.y + b.height).toBeLessThanOrEqual(desk.y + desk.height + 1)
    await bin.click()
    await expect(bin).toHaveClass(/tl-selected/)
    // on the desktop, away from the icon: the other half
    await page.mouse.click(b.x > desk.x + desk.width / 2 ? desk.x + 40 : desk.x + desk.width - 40, desk.y + 40)
    await expect(bin).not.toHaveClass(/tl-selected/)
    await bar.getByTestId('tl-start').dispatchEvent('mousedown')
    // the one snapshot taken on connecting tells the Start menu what the key may do
    await expect(root(page).getByTestId('tl-start-menu').getByRole('menuitem', { name: 'Run...' })).not.toHaveAttribute('aria-disabled', 'true', { timeout: 15000 })
    await root(page).getByTestId('tl-start-menu').getByRole('menuitem', { name: 'Task Manager', exact: true }).click()
    await expect(win(page)).toBeVisible({ timeout: 20000 })
    await expect(win(page).locator('.tl-title-text').first()).toHaveText('Task Manager')
    await expect(win(page).getByRole('tab', { name: 'Processes' })).toHaveAttribute('aria-selected', 'true')
    await expect(win(page).getByRole('menubar')).toContainText('FileOptionsViewShut DownHelp')
    await expect.poll(() => page.evaluate(() => document.fonts.check('11px KwirthTahoma')), { timeout: 20000 }).toBe(true)
})

test('Processes: the four XP columns, the fixture pods as processes of the user tasklist-e2e; the system users hidden', async () => {
    expect(await headers(processes())).toEqual(['Image Name', 'User Name', 'CPU', 'Mem Usage'])
    for (const name of podsOf('demo')) await waitForRow(processes(), name)
    await waitForRow(processes(), 'lonely')
    expect((await row(processes(), 'lonely').locator('td').allTextContents())[1]).toBe(NAMESPACE)
    expect((await rows(processes())).some(r => r[1]?.startsWith('kube-'))).toBe(false)
    await expect(win(page).getByTestId('tl-status')).toContainText(/Processes: \d+/)
    await expect(win(page).getByTestId('tl-status')).toContainText(/Commit Charge: \d+M \/ \d+M/)
})

test('Show processes from all users: the system users appear, and the System Idle Process once the CPU is known', async () => {
    await win(page).getByTestId('tl-all-users').click()
    await expect.poll(async () => (await rows(processes())).some(r => r[1]?.startsWith('kube-')), { timeout: 15000 }).toBe(true)
    await waitForRow(processes(), 'System Idle Process', 60000)
    expect((await row(processes(), 'System Idle Process').locator('td').allTextContents())[1]).toBe('SYSTEM')
    await win(page).getByTestId('tl-all-users').click()
    await expect.poll(async () => (await rows(processes())).some(r => r[1]?.startsWith('kube-')), { timeout: 15000 }).toBe(false)
})

test('a click on a header sorts by it, a second turns it round; CPU and memory figures are XP\'s', async () => {
    await processes().locator('thead th', { hasText: 'Image Name' }).click()
    const names = (await rows(processes())).map(r => r[0])
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })))
    await processes().locator('thead th', { hasText: 'Image Name' }).click()
    const reversed = (await rows(processes())).map(r => r[0])
    expect(reversed[0].localeCompare(reversed[reversed.length - 1], undefined, { sensitivity: 'base' })).toBeGreaterThanOrEqual(0)
    await expect.poll(async () => (await row(processes(), 'lonely').locator('td').allTextContents())[3], { timeout: 60000 }).toMatch(/^[\d,]+ K$/)
    // the CPU needs two readings of the metrics provider: it may take one interval more than the memory
    await expect.poll(async () => (await row(processes(), 'lonely').locator('td').allTextContents())[2], { timeout: 60000 }).toMatch(/^\d\d$/)
})

test('View → Select Columns adds PID and Threads; a pod of demo has two threads', async () => {
    await menu(page, 'View', 'Select Columns...')
    const d = dialog(page, 'tl-select-columns')
    await expect(d).toBeVisible()
    await expect(d.getByRole('checkbox', { name: 'Image Name' })).toHaveAttribute('aria-disabled', 'true')
    await d.getByRole('checkbox', { name: 'PID (Process Identifier)' }).click()
    await d.getByRole('checkbox', { name: 'Thread Count' }).click()
    await d.getByRole('button', { name: 'OK' }).click()
    expect(await headers(processes())).toEqual(['Image Name', 'PID', 'User Name', 'CPU', 'Mem Usage', 'Threads'])
    const demo = (await row(processes(), podsOf('demo')[0]).locator('td').allTextContents())
    expect(Number(demo[1]) % 4).toBe(0)
    expect(demo[5]).toBe('2')
    await shot('processes', true)
})

test('Properties of a process: its user, computer and parent; its containers on their own tab', async () => {
    const name = podsOf('demo')[0]
    await row(processes(), name).click({ button: 'right' })
    await root(page).getByTestId('tl-context-menu').getByRole('menuitem', { name: 'Properties' }).click()
    const d = dialog(page, 'tl-properties')
    await expect(d).toBeVisible()
    await expect(d).toContainText(`${name} Properties`)
    await expect(d).toContainText(NAMESPACE)
    await expect(d).toContainText('Deployment demo')
    await d.getByRole('tab', { name: 'Containers' }).dispatchEvent('mousedown')
    const containers = await rows(d.getByTestId('tl-containers'))
    expect(containers.map(c => c[0]).sort()).toEqual(['app', 'sidecar'])
    expect(containers.every(c => c[2] === 'Running')).toBe(true)
    await shot('properties', true)
    await d.getByRole('button', { name: 'OK' }).click()
    await expect(d).toBeHidden()
})

test('View Log: the container\'s last lines in Notepad, read only, from the end; Word Wrap', async () => {
    await row(processes(), 'lonely').click({ button: 'right' })
    await root(page).getByTestId('tl-context-menu').getByRole('menuitem', { name: 'View Log' }).click()
    const n = dialog(page, 'tl-notepad')
    await expect(n).toBeVisible({ timeout: 15000 })
    await expect(n).toContainText('lonely-alone.log - Notepad')
    await expect(n.locator('.cm-content')).toContainText('tasklist-e2e lonely tick')
    await expect(n.locator('.cm-content')).toHaveAttribute('contenteditable', 'false')
    await n.getByRole('menuitem', { name: 'Format', exact: true }).dispatchEvent('mousedown')
    await n.getByRole('menu').getByRole('menuitem', { name: 'Word Wrap' }).click()
    await expect(n.locator('.cm-lineWrapping')).toHaveCount(1)
    await expect(n.getByRole('menuitem', { name: 'File', exact: true })).toBeVisible()
    await n.getByRole('menuitem', { name: 'File', exact: true }).dispatchEvent('mousedown')
    await expect(n.getByRole('menu').getByRole('menuitem', { name: 'Save' })).toHaveAttribute('aria-disabled', 'true')
    await n.getByRole('menu').getByRole('menuitem', { name: 'Exit' }).click()
    await expect(n).toBeHidden()
    // a pod of several threads: the submenu names its containers
    await row(processes(), podsOf('demo')[0]).click({ button: 'right' })
    await root(page).getByTestId('tl-context-menu').getByRole('menuitem', { name: 'View Log' }).hover()
    await expect(root(page).getByTestId('tl-context-menu').getByRole('menuitem', { name: 'sidecar' })).toBeVisible()
    await page.mouse.click(5, 5)
})

test('Restart of a bare process: deleted and created again, the same name with another identity', async () => {
    const before = uidOf('lonely')
    await row(processes(), 'lonely').click({ button: 'right' })
    await root(page).getByTestId('tl-context-menu').getByRole('menuitem', { name: 'Restart' }).click()
    const w = dialog(page, 'tl-warning')
    await expect(w).toContainText('has no controller: it will be deleted and created again')
    await w.getByRole('button', { name: 'Yes' }).click()
    await expect.poll(() => { try { return uidOf('lonely') } catch { return '' } }, { timeout: 60000 }).not.toMatch(new RegExp(`^(${before})?$`))
    execFileSync('kubectl', ['-n', NAMESPACE, 'wait', '--for=condition=Ready', 'pod/lonely', '--timeout=60s'])
})

test('Edit: an application\'s YAML in Notepad; Save applies it, and what Kubernetes refuses is said', async () => {
    await tab(page, 'Applications')
    await waitForRow(applications(), `store - ${NAMESPACE}`)
    expect((await row(applications(), `store - ${NAMESPACE}`).locator('td').allTextContents())[1]).toBe('StatefulSet')
    expect((await row(applications(), `demo - ${NAMESPACE}`).locator('td').allTextContents())[1]).toBe('Deployment')

    await row(applications(), `demo - ${NAMESPACE}`).click({ button: 'right' })
    await root(page).getByTestId('tl-context-menu').getByRole('menuitem', { name: 'Edit...' }).click()
    const n = dialog(page, 'tl-notepad')
    await expect(n).toContainText('demo.yaml - Notepad', { timeout: 15000 })
    await expect(n.locator('.cm-content')).toContainText('kind: Deployment')
    await expect(n.locator('.cm-content')).not.toContainText('managedFields')
    await editorReplace(page, 'revisionHistoryLimit: 10', 'revisionHistoryLimit: 5')
    await shot('edit', true, true)
    await n.locator('.cm-content').press('Control+s')
    await expect.poll(() => historyLimitOf('demo'), { timeout: 15000 }).toBe('5')

    // another object under the same window is refused, and the text stays to be put right
    await editorReplace(page, 'name: demo\n', 'name: other\n')
    await n.getByRole('menuitem', { name: 'File', exact: true }).dispatchEvent('mousedown')
    await n.getByRole('menu').getByRole('menuitem', { name: 'Save' }).click()
    const e = dialog(page, 'tl-notepad-error')
    await expect(e).toContainText(`must still be the Deployment ${NAMESPACE}/demo`)
    await e.getByRole('button', { name: 'OK' }).click()
    // leaving with changes asks; No leaves them unsaved
    await n.getByRole('button', { name: 'Close' }).click()
    await expect(dialog(page, 'tl-notepad-ask')).toContainText('Do you want to save the changes?')
    await dialog(page, 'tl-notepad-ask').getByRole('button', { name: 'No' }).click()
    await expect(n).toBeHidden()
    await tab(page, 'Processes')
})

test('End Process on the System Idle Process: Unable to Terminate Process, Access is denied', async () => {
    await win(page).getByTestId('tl-all-users').click()
    await waitForRow(processes(), 'System Idle Process', 60000)
    await row(processes(), 'System Idle Process').click()
    await win(page).getByTestId('tl-end-process').click()
    const e = dialog(page, 'tl-error')
    await expect(e).toContainText('Unable to Terminate Process')
    await expect(e).toContainText('Access is denied.')
    await e.getByRole('button', { name: 'OK' }).click()
    await win(page).getByTestId('tl-all-users').click()
})

test('End Process: the XP warning, No keeps it, Yes deletes the pod', async () => {
    await row(processes(), 'lonely').click()
    await win(page).getByTestId('tl-end-process').click()
    const w = dialog(page, 'tl-warning')
    await expect(w).toContainText('WARNING: Terminating a process can cause undesired results')
    await expect(w).toContainText(`The pod ${NAMESPACE}/lonely will be deleted`)
    await shot('end-process', true)
    await w.getByRole('button', { name: 'No' }).click()
    await expect(w).toBeHidden()
    expect(exists('pod', 'lonely')).toBe(true)
    await row(processes(), 'lonely').click()
    await processes().press('Delete')
    await dialog(page, 'tl-warning').getByRole('button', { name: 'Yes' }).click()
    await expect.poll(() => exists('pod', 'lonely'), { timeout: 30000 }).toBe(false)
    await expect(row(processes(), 'lonely')).toHaveCount(0, { timeout: 30000 })
})

test('End Process Tree: the pod\'s Deployment goes, with its pods', async () => {
    const leaf = podsOf('tree')[0]
    await row(processes(), leaf).click({ button: 'right' })
    await root(page).getByTestId('tl-context-menu').getByRole('menuitem', { name: 'End Process Tree' }).click()
    const w = dialog(page, 'tl-warning')
    await expect(w).toContainText(`The Deployment ${NAMESPACE}/tree will be deleted`)
    await w.getByRole('button', { name: 'Yes' }).click()
    await expect.poll(() => exists('deployment', 'tree'), { timeout: 30000 }).toBe(false)
})

test('Applications: the Deployments, Running or Not Responding; Go To Process selects its processes', async () => {
    await tab(page, 'Applications')
    await waitForRow(applications(), `demo - ${NAMESPACE}`)
    await expect.poll(async () => (await row(applications(), `demo - ${NAMESPACE}`).locator('td').allTextContents())[2], { timeout: 30000 }).toBe('Running')
    await expect.poll(async () => (await row(applications(), `broken - ${NAMESPACE}`).locator('td').allTextContents())[2], { timeout: 30000 }).toBe('Not Responding')
    await expect(win(page).getByRole('menubar')).toContainText('Windows')
    await shot('applications', true)
    await row(applications(), `demo - ${NAMESPACE}`).click({ button: 'right' })
    await root(page).getByTestId('tl-context-menu').getByRole('menuitem', { name: 'Go To Process' }).click()
    await expect(win(page).getByRole('tab', { name: 'Processes' })).toHaveAttribute('aria-selected', 'true')
    const selected = await processes().locator('tbody tr[aria-selected="true"] td:first-child').allTextContents()
    expect(selected.sort()).toEqual(podsOf('demo').sort())
})

test('End Task: the warning, and the Deployment is deleted', async () => {
    await tab(page, 'Applications')
    await row(applications(), `broken - ${NAMESPACE}`).click()
    await win(page).getByTestId('tl-end-task').click()
    const w = dialog(page, 'tl-warning')
    await expect(w).toContainText(`The Deployment ${NAMESPACE}/broken will be deleted`)
    await w.getByRole('button', { name: 'Yes' }).click()
    await expect.poll(() => exists('deployment', 'broken'), { timeout: 30000 }).toBe(false)
    await expect(row(applications(), `broken - ${NAMESPACE}`)).toHaveCount(0, { timeout: 30000 })
})

test('Recycle Bin: full with what was deleted here; its window lists it; Empty Recycle Bin asks, and empties it', async () => {
    const bin = root(page).getByTestId('tl-recycle-bin')
    await expect(bin).toHaveAttribute('data-full', 'true')
    await bin.dblclick()
    const rb = root(page).getByTestId('tl-recycle-bin-window')
    await expect(rb.locator('.tl-title-text')).toHaveText('Recycle Bin')
    await expect(page.getByTestId('tl-taskbar').getByRole('button', { name: 'Recycle Bin' })).toBeVisible()
    // the newest first: End Task's Deployment, End Process Tree's, End Process's pod
    const list = rb.getByTestId('tl-recycle-bin-list')
    await expect.poll(async () => (await list.locator('tbody tr').all()).length).toBe(3)
    const cells = async (i: number) => (await list.locator('tbody tr').nth(i).locator('td').allTextContents()).map(t => t.trim())
    expect((await cells(0))).toEqual(expect.arrayContaining(['broken', NAMESPACE, 'Deployment']))
    expect((await cells(1))).toEqual(expect.arrayContaining(['tree', NAMESPACE, 'Deployment']))
    expect((await cells(2))).toEqual(expect.arrayContaining(['lonely', NAMESPACE, 'Pod']))
    await expect(rb.getByTestId('tl-recycle-bin-status')).toHaveText('3 objects')
    await shot('recycle-bin', true, true)
    // Restore is never there; Empty Recycle Bin asks first, No keeps it
    await rb.getByRole('menubar').getByText('File', { exact: true }).click()
    await expect(root(page).getByRole('menuitem', { name: 'Restore' })).toHaveAttribute('aria-disabled', 'true')
    await root(page).getByRole('menuitem', { name: 'Empty Recycle Bin' }).click()
    const w = dialog(page, 'tl-warning')
    await expect(w).toContainText('Are you sure you want to delete these 3 items?')
    await w.getByRole('button', { name: 'No' }).click()
    await expect(bin).toHaveAttribute('data-full', 'true')
    // from the icon's context menu, Yes empties it
    await bin.click({ button: 'right' })
    await root(page).getByTestId('tl-context-menu').getByRole('menuitem', { name: 'Empty Recycle Bin' }).click()
    await dialog(page, 'tl-warning').getByRole('button', { name: 'Yes' }).click()
    await expect(bin).toHaveAttribute('data-full', 'false')
    await expect(list.locator('tbody tr')).toHaveCount(0)
    await expect(rb.getByTestId('tl-recycle-bin-status')).toHaveText('0 objects')
    await rb.locator('.tl-title').getByRole('button', { name: 'Close' }).click()
    await expect(rb).toHaveCount(0)
})

test('New Task: Create New Task runs an image as a pod of the chosen user', async () => {
    await win(page).getByTestId('tl-new-task-button').click()
    const d = dialog(page, 'tl-new-task')
    await expect(d).toBeVisible()
    await expect(d.getByRole('button', { name: 'Browse...' })).toBeDisabled()
    await d.getByLabel('Open').fill('busybox:1.36')
    await d.getByLabel('Name').fill('e2e-task')
    await d.getByLabel('User').selectOption(NAMESPACE)
    await shot('new-task', true)
    await d.getByRole('button', { name: 'OK' }).click()
    await expect.poll(() => exists('pod', 'e2e-task'), { timeout: 30000 }).toBe(true)
    // a bad name is refused with the API's reason, in an error box
    await menu(page, 'File', 'New Task (Run...)')
    await dialog(page, 'tl-new-task').getByLabel('Open').fill('busybox:1.36')
    await dialog(page, 'tl-new-task').getByLabel('Name').fill('Bad_Name')
    await dialog(page, 'tl-new-task').getByLabel('User').selectOption(NAMESPACE)
    await dialog(page, 'tl-new-task').getByRole('button', { name: 'OK' }).click()
    await expect(dialog(page, 'tl-error')).toContainText('is not a valid name')
    await dialog(page, 'tl-error').getByRole('button', { name: 'OK' }).click()
})

test('Performance: the meters, the histories, the four boxes; One Graph Per CPU draws one per node', async () => {
    await tab(page, 'Performance')
    await expect(win(page).getByTestId('tl-cpu-meter')).toBeVisible()
    await expect(win(page).getByTestId('tl-pf-history')).toBeVisible()
    await expect(win(page).getByTestId('tl-processes-total')).toContainText(/Processes\d+/)
    await expect(win(page).getByTestId('tl-physical-total')).toContainText(/Total[\d,]+/)
    await expect.poll(() => win(page).getByTestId('tl-cpu-meter').textContent(), { timeout: 60000 }).toMatch(/^\d+%$/)
    await page.waitForTimeout(6000)
    await shot('performance')
    await menu(page, 'View', 'CPU History', 'One Graph Per CPU')
    await expect(win(page).getByTestId('tl-cpu-graphs').locator('canvas')).toHaveCount(nodeNames().length)
    await menu(page, 'View', 'CPU History', 'One Graph, All CPUs')
    await expect(win(page).getByTestId('tl-cpu-history')).toBeVisible()
})

test('Networking: one adapter per node, Operational, at a nominal gigabit', async () => {
    await tab(page, 'Networking')
    const adapters = await rows(win(page).getByTestId('tl-adapters'))
    expect(adapters.map(a => a[0]).sort()).toEqual(nodeNames())
    for (const a of adapters) {
        expect(a[1]).toMatch(/ %$/)
        expect(a[2]).toBe('1 Gbps')
        expect(a[3]).toBe('Operational')
    }
    await expect(win(page).getByTestId('tl-network-graphs').locator('canvas')).toHaveCount(nodeNames().length)
    await page.waitForTimeout(4000)
    await shot('networking')
})

test('Users: the namespaces; Log Off deletes one after the warning', async () => {
    await tab(page, 'Users')
    const users = win(page).getByTestId('tl-users')
    await waitForRow(users, NAMESPACE)
    await waitForRow(users, LOGOFF_NAMESPACE)
    expect((await row(users, new RegExp(`^${NAMESPACE}$`)).locator('td').allTextContents())[2]).toBe('Active')
    await shot('users', true)
    await row(users, LOGOFF_NAMESPACE).click()
    await win(page).getByTestId('tl-logoff').click()
    const w = dialog(page, 'tl-warning')
    await expect(w).toContainText(`Logging off ${LOGOFF_NAMESPACE} deletes the namespace`)
    await w.getByRole('button', { name: 'Yes' }).click()
    await expect.poll(() => namespaceAlive(LOGOFF_NAMESPACE), { timeout: 30000 }).toBe(false)
})

test('Shut Down: Stand By asks which computer (node), and Cancel leaves it alone', async () => {
    await menu(page, 'Shut Down', 'Stand By')
    const d = dialog(page, 'tl-shut-down')
    await expect(d).toContainText('will be cordoned')
    const options = (await d.getByLabel('Computer').locator('option').allTextContents()).map(o => o.replace(' (cordoned)', '')).sort()
    expect(options).toEqual(nodeNames())
    await d.getByRole('button', { name: 'Cancel' }).click()
    await expect(d).toBeHidden()
    await expect(root(page).getByRole('menu')).toHaveCount(0)
})

test('View → Update Speed → Paused freezes the window; Refresh Now and Normal bring it back', async () => {
    await tab(page, 'Processes')
    await menu(page, 'View', 'Update Speed', 'Paused')
    await page.waitForTimeout(2500)
    // while paused, a process that appears in the cluster does not appear in the window
    const before = (await rows(processes())).map(r => r[0])
    execFileSync('kubectl', ['-n', NAMESPACE, 'run', 'paused-probe', '--image=busybox:1.36', '--restart=Never', '--', 'sleep', '600'])
    await page.waitForTimeout(5000)
    expect((await rows(processes())).map(r => r[0])).toEqual(before)
    await menu(page, 'View', 'Refresh Now')
    await waitForRow(processes(), 'paused-probe', 10000)
    await menu(page, 'View', 'Update Speed', 'Normal')
    const view = win(page).getByRole('menubar').getByRole('menuitem', { name: 'View', exact: true })
    await view.dispatchEvent('mousedown')
    await root(page).getByRole('menu').getByRole('menuitem', { name: 'Update Speed', exact: true }).hover()
    await expect(root(page).getByRole('menu').getByRole('menuitem', { name: 'Normal', exact: true })).toHaveAttribute('aria-checked', 'true')
    await view.dispatchEvent('mousedown')
    await expect(root(page).getByRole('menu')).toHaveCount(0)
})

test('menus are readable: items in black, disabled ones in grey, in submenus too', async () => {
    const colourOf = (name: string) => root(page).getByRole('menu').getByRole('menuitem', { name, exact: true }).evaluate(el => getComputedStyle(el).color)
    const BLACK = 'rgb(0, 0, 0)'
    const GREY = 'rgb(172, 168, 153)'
    // the pointer away from where the menus open: a hovered item is white on blue, as it should
    await page.mouse.move(5, 5)
    await win(page).getByRole('menubar').getByRole('menuitem', { name: 'View', exact: true }).dispatchEvent('mousedown')
    expect(await colourOf('Refresh Now')).toBe(BLACK)
    expect(await colourOf('Update Speed')).toBe(BLACK)
    await root(page).getByRole('menu').getByRole('menuitem', { name: 'Update Speed', exact: true }).hover()
    expect(await colourOf('Low')).toBe(BLACK)
    await win(page).getByRole('menubar').getByRole('menuitem', { name: 'View', exact: true }).dispatchEvent('mousedown')
    await win(page).getByRole('menubar').getByRole('menuitem', { name: 'Options', exact: true }).dispatchEvent('mousedown')
    expect(await colourOf('Hide When Minimized')).toBe(GREY)
    await win(page).getByRole('menubar').getByRole('menuitem', { name: 'Options', exact: true }).dispatchEvent('mousedown')
    await expect(root(page).getByRole('menu')).toHaveCount(0)
})

test('Kwirth\'s full screen and the window\'s Maximize are independent', async () => {
    const normal = (await win(page).boundingBox())!
    await win(page).click({ position: { x: 100, y: 15 } })
    await page.keyboard.press('Control+Shift+Enter')
    await expect.poll(async () => (await root(page).boundingBox())!.height, { timeout: 5000 }).toBeGreaterThan(normal.height + 100)
    // the tab is full screen, the window is not maximised: still the normal window, and Maximize still offered
    expect((await win(page).boundingBox())!.width).toBeCloseTo(normal.width, 0)
    await expect(win(page).getByRole('button', { name: 'Maximize' })).toBeVisible()
    await win(page).getByRole('button', { name: 'Maximize' }).click()
    expect((await win(page).boundingBox())!.width).toBeGreaterThan(normal.width)
    await win(page).getByRole('button', { name: 'Restore' }).click()
    await page.keyboard.press('Control+Shift+Enter')
    await expect.poll(async () => (await root(page).boundingBox())!.height, { timeout: 5000 }).toBeLessThan((await page.viewportSize())!.height - 50)
})

test('the window moves by its title bar and resizes by its edges, inside the tab; the close button is disabled', async () => {
    const box = async () => (await win(page).boundingBox())!
    const desk = (await page.getByTestId('tl-desktop').boundingBox())!
    const start = await box()

    // dragged by the title bar
    await page.mouse.move(start.x + 150, start.y + 12)
    await page.mouse.down()
    await page.mouse.move(start.x + 50, start.y - 40, { steps: 8 })
    await page.mouse.up()
    let now = await box()
    expect(now.x).toBeCloseTo(start.x - 100, 0)
    expect(now.y).toBeCloseTo(Math.max(desk.y, start.y - 52), 0)
    expect(now.width).toBeCloseTo(start.width, 0)

    // never out of the desktop
    await page.mouse.move(now.x + 150, now.y + 12)
    await page.mouse.down()
    await page.mouse.move(now.x - 3000, now.y - 3000, { steps: 8 })
    await page.mouse.up()
    now = await box()
    expect(now.x).toBeCloseTo(desk.x, 0)
    expect(now.y).toBeCloseTo(desk.y, 0)

    // the bottom-right corner makes it bigger
    const se = (await win(page).getByTestId('tl-resize-se').boundingBox())!
    await page.mouse.move(se.x + se.width / 2, se.y + se.height / 2)
    await page.mouse.down()
    await page.mouse.move(se.x + se.width / 2 + 120, se.y + se.height / 2 + 60, { steps: 8 })
    await page.mouse.up()
    const bigger = await box()
    expect(bigger.width).toBeCloseTo(now.width + 120, -1)
    expect(bigger.height).toBeCloseTo(now.height + 60, -1)
    expect(bigger.x).toBeCloseTo(now.x, 0)

    // the left edge keeps the right one where it is
    await page.mouse.move(bigger.x + 300, bigger.y + 12)
    await page.mouse.down()
    await page.mouse.move(bigger.x + 500, bigger.y + 112, { steps: 8 })
    await page.mouse.up()
    const moved = await box()
    const w = (await win(page).getByTestId('tl-resize-w').boundingBox())!
    await page.mouse.move(w.x + w.width / 2, w.y + w.height / 2)
    await page.mouse.down()
    await page.mouse.move(w.x + w.width / 2 - 80, w.y + w.height / 2, { steps: 8 })
    await page.mouse.up()
    const wider = await box()
    expect(wider.width).toBeCloseTo(moved.width + 80, -1)
    expect(wider.x + wider.width).toBeCloseTo(moved.x + moved.width, -1)

    // where it was left survives a switch of the window's tabs
    await tab(page, 'Performance')
    await tab(page, 'Processes')
    expect((await box()).x).toBeCloseTo(wider.x, 0)

    // maximised: no edges to resize by, and the title bar does not drag it
    await win(page).getByRole('button', { name: 'Maximize' }).click()
    await expect(win(page).getByTestId('tl-resize-se')).toHaveCount(0)
    await win(page).getByRole('button', { name: 'Restore' }).click()
    await expect(win(page).getByTestId('tl-resize-se')).toHaveCount(1)
    expect((await box()).x).toBeCloseTo(wider.x, 0)

    // closed: off the desktop, the taskbar and the tray; Start → Task Manager brings it back where it was, on its tab
    const bar = page.getByTestId('tl-taskbar')
    await win(page).getByRole('button', { name: 'Close' }).click()
    await expect(win(page)).toHaveCount(0)
    await expect(bar.getByTestId('tl-task-taskmanager')).toHaveCount(0)
    await expect(bar.getByTestId('tl-tray-cpu')).toHaveCount(0)
    await bar.getByTestId('tl-start').dispatchEvent('mousedown')
    await root(page).getByTestId('tl-start-menu').getByRole('menuitem', { name: 'Task Manager', exact: true }).click()
    await expect(win(page)).toBeVisible()
    expect((await box()).x).toBeCloseTo(wider.x, 0)
    await expect(win(page).getByRole('tab', { name: 'Processes' })).toHaveAttribute('aria-selected', 'true')
    await expect(bar.getByTestId('tl-task-taskmanager')).toHaveAttribute('aria-pressed', 'true')
    await expect(bar.getByTestId('tl-tray-cpu')).toBeVisible()
    // File → Exit Task Manager closes it too
    await menu(page, 'File', 'Exit Task Manager')
    await expect(win(page)).toHaveCount(0)
    await bar.getByTestId('tl-start').dispatchEvent('mousedown')
    await root(page).getByTestId('tl-start-menu').getByRole('menuitem', { name: 'Task Manager', exact: true }).click()
    await expect(win(page)).toBeVisible()
})

test('the taskbar: Start with its menu, the window\'s button minimises and restores it, the tray; Maximize leaves the taskbar visible', async () => {
    const bar = page.getByTestId('tl-taskbar')
    await expect(bar.getByTestId('tl-start')).toContainText('start')
    await expect(bar.getByTestId('tl-task-taskmanager')).toHaveAttribute('aria-pressed', 'true')
    await expect(bar.locator('.tl-clock')).toHaveText(/\d{1,2}:\d\d/)

    // the minimise button hides it; its taskbar button brings it back; a second click minimises it again
    await win(page).getByRole('button', { name: 'Minimize' }).click()
    await expect(win(page)).toBeHidden()
    await expect(bar.getByTestId('tl-task-taskmanager')).toHaveAttribute('aria-pressed', 'false')
    await bar.getByTestId('tl-task-taskmanager').click()
    await expect(win(page)).toBeVisible()
    await bar.getByTestId('tl-task-taskmanager').click()
    await expect(win(page)).toBeHidden()

    // Start → Task Manager brings it back too
    await bar.getByTestId('tl-start').dispatchEvent('mousedown')
    const menu = root(page).getByTestId('tl-start-menu')
    await expect(menu).toBeVisible()
    await expect(menu.getByRole('button', { name: 'Log Off' })).toHaveAttribute('aria-disabled', 'true')
    await menu.getByRole('menuitem', { name: 'Task Manager', exact: true }).click()
    await expect(win(page)).toBeVisible()
    await expect(menu).toBeHidden()

    // the whole desktop, the window and the taskbar under it, for the README
    await tab(page, 'Performance')
    await shot('desktop', true, true)
    await tab(page, 'Processes')

    // maximised, the window fills the desktop and stops at the taskbar
    await win(page).getByRole('button', { name: 'Maximize' }).click()
    const max = (await win(page).boundingBox())!
    const taskbar = (await bar.boundingBox())!
    expect(max.y + max.height).toBeCloseTo(taskbar.y, 0)
    await win(page).getByRole('button', { name: 'Restore' }).click()
})

test('every edge and corner resizes, the title bar\'s double click maximises and restores, minimised while maximised comes back maximised', async () => {
    const box = async () => (await win(page).boundingBox())!
    // first smaller, and in the middle: room to grow in every direction
    const se0 = (await win(page).getByTestId('tl-resize-se').boundingBox())!
    await page.mouse.move(se0.x + se0.width / 2, se0.y + se0.height / 2)
    await page.mouse.down()
    await page.mouse.move(se0.x - 300, se0.y - 300, { steps: 5 })
    await page.mouse.up()
    const small = await box()
    await page.mouse.move(small.x + 150, small.y + 12)
    await page.mouse.down()
    await page.mouse.move(small.x + 350, small.y + 112, { steps: 5 })
    await page.mouse.up()
    for (const handle of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) {
        const before = await box()
        const h = (await win(page).getByTestId(`tl-resize-${handle}`).boundingBox())!
        const dx = handle.includes('e') ? 30 : handle.includes('w') ? -30 : 0
        const dy = handle.includes('s') ? 30 : handle.includes('n') ? -30 : 0
        await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
        await page.mouse.down()
        await page.mouse.move(h.x + h.width / 2 + dx, h.y + h.height / 2 + dy, { steps: 5 })
        await page.mouse.up()
        const after = await box()
        if (dx !== 0) expect(after.width, `width after ${handle}`).toBeGreaterThan(before.width)
        if (dy !== 0) expect(after.height, `height after ${handle}`).toBeGreaterThan(before.height)
    }
    const normal = await box()
    await win(page).locator('.tl-title-text').dblclick()
    expect((await box()).width).toBeGreaterThan(normal.width)
    await win(page).getByRole('button', { name: 'Minimize' }).click()
    await expect(win(page)).toBeHidden()
    await page.getByTestId('tl-task-taskmanager').click()
    expect((await box()).width).toBeGreaterThan(normal.width)
    await win(page).locator('.tl-title-text').dblclick()
    expect((await box()).width).toBeCloseTo(normal.width, 0)
    // Start → About KubernetesXP: the product, its version; the Task Manager's About is not on the Start menu
    await page.getByTestId('tl-start').dispatchEvent('mousedown')
    const startMenu = root(page).getByTestId('tl-start-menu')
    await expect(startMenu.getByRole('menuitem', { name: 'About Task Manager' })).toHaveCount(0)
    await startMenu.getByRole('menuitem', { name: 'About KubernetesXP' }).click()
    const about = dialog(page, 'tl-about-kxp')
    await expect(about).toContainText('KubernetesXP')
    await expect(about).toContainText(/Version \d+\.\d+\.\d+/)
    await expect(about).toContainText('Not affiliated with Microsoft')
    await about.getByRole('button', { name: 'OK' }).click()
})

test('the Start menu: the user, the programs and All Programs, the places; My Cluster, Run... and Turn Off', async () => {
    const bar = page.getByTestId('tl-taskbar')
    const open = async () => {
        await bar.getByTestId('tl-start').dispatchEvent('mousedown')
        await expect(root(page).getByTestId('tl-start-menu')).toBeVisible()
        return root(page).getByTestId('tl-start-menu')
    }
    let sm = await open()
    await expect(sm.getByTestId('tl-start-user')).toHaveText(USER)
    await expect(sm.getByTestId('tl-sm-taskmanager')).toContainText('Processes and performance')
    await expect(sm.getByTestId('tl-sm-notepad')).toContainText('Logs and YAML')
    await expect(sm.getByRole('menuitem', { name: 'Help and Support' })).toHaveAttribute('aria-disabled', 'true')
    await expect(sm.getByRole('button', { name: 'Turn Off Computer' })).not.toHaveAttribute('aria-disabled', 'true')
    // All Programs opens its list of programs
    await sm.getByRole('menuitem', { name: 'All Programs' }).hover()
    // the groups, then the programs, each with its icon; Accessories opens its own submenu
    const programs = sm.getByTestId('tl-sm-programs')
    await expect(programs.getByRole('menuitem')).toHaveText(['Accessories', 'Games', 'Web Apps', 'Magnify', 'ZX Spectrum emulator', 'Webamp', 'Task Manager', 'Web Browser'])
    expect(await programs.locator('.tl-menu-icon').count()).toBe(8)
    await programs.getByRole('menuitem', { name: 'Accessories' }).hover()
    await expect(programs.getByRole('menuitem', { name: 'Notepad' })).toBeVisible()
    await expect(programs.getByRole('menuitem', { name: '3270 Terminal' })).toBeVisible()
    await shot('start-menu', true, true)
    // My Cluster: the Task Manager on Performance
    await sm.getByRole('menuitem', { name: 'My Cluster' }).click()
    await expect(sm).toBeHidden()
    await expect(win(page).getByRole('tab', { name: 'Performance' })).toHaveAttribute('aria-selected', 'true')
    // Run...: Create New Task
    sm = await open()
    await sm.getByRole('menuitem', { name: 'Run...' }).click()
    await expect(dialog(page, 'tl-new-task')).toBeVisible()
    await dialog(page, 'tl-new-task').getByRole('button', { name: 'Cancel' }).click()
    // Turn Off Computer asks first; Cancel leaves it on
    sm = await open()
    await sm.getByRole('button', { name: 'Turn Off Computer' }).click()
    // XP's box: Stand By has no equivalent; Turn Off and Restart are there; Cancel leaves it all as it was
    const off = dialog(page, 'tl-turn-off')
    await expect(off).toContainText('Turn off computer')
    await expect(off.getByRole('button', { name: 'Stand By' })).toHaveAttribute('aria-disabled', 'true')
    await expect(off.getByRole('button', { name: 'Turn Off' })).toHaveAttribute('aria-disabled', 'false')
    await expect(off.getByRole('button', { name: 'Restart' })).toHaveAttribute('aria-disabled', 'false')
    await shot('turn-off', false, true)
    await off.getByRole('button', { name: 'Cancel' }).click()
    await expect(off).toHaveCount(0)
    await expect(win(page)).toBeVisible()
    await tab(page, 'Processes')
})

test('the tray\'s chevron shows and hides the inactive icons: Kwirth\'s, disabled', async () => {
    const bar = page.getByTestId('tl-taskbar')
    const hidden = bar.getByTestId('tl-tray-hidden')
    const kwirth = bar.getByTestId('tl-tray-kwirth')
    await expect(kwirth).toHaveAttribute('aria-disabled', 'true')
    await expect.poll(async () => (await hidden.boundingBox())?.width ?? 0).toBeLessThan(1)
    await bar.getByTestId('tl-tray-chevron').click()
    await expect(bar.getByTestId('tl-tray-chevron')).toHaveAttribute('aria-label', 'Hide inactive icons')
    await expect.poll(async () => (await hidden.boundingBox())?.width ?? 0).toBeGreaterThan(10)
    await shot('tray', false, true)
    await bar.getByTestId('tl-tray-chevron').click()
    await expect.poll(async () => (await hidden.boundingBox())?.width ?? 0).toBeLessThan(1)
})

test('Web Browser: the user\'s remote Chromium; any site loads (one that forbids frames too); Back and Forward are its own; only http and https', async () => {
    test.setTimeout(240000)
    const bar = page.getByTestId('tl-taskbar')
    await bar.getByTestId('tl-start').dispatchEvent('mousedown')
    await root(page).getByTestId('tl-start-menu').getByTestId('tl-sm-browser').click()
    const br = root(page).getByTestId('tl-browser')
    await expect(br).toBeVisible()
    // the pod (made the first time, kept after), then its screen
    const screen = br.getByTestId('tl-browser-page')
    await expect(screen).toHaveAttribute('data-screen', 'ready', { timeout: 150000 })
    await expect(screen.locator('canvas')).toBeVisible()
    const address = br.getByLabel('Address')
    const title = br.locator('.tl-title-text')
    await address.fill('example.com')
    await address.press('Enter')
    await expect(title).toHaveText('Example Domain - Web Browser', { timeout: 30000 })
    await expect(address).toHaveValue('https://example.com/')
    // a site that refuses to be framed: here it is a page like any other
    await address.fill('https://www.google.com')
    await br.getByRole('button', { name: 'Go', exact: true }).click()
    await expect(title).toHaveText(/^Google - Web Browser$/, { timeout: 30000 })
    await page.waitForTimeout(1500)
    await shot('browser', true, true)
    await br.getByRole('button', { name: 'Back' }).click()
    await expect(title).toHaveText('Example Domain - Web Browser', { timeout: 30000 })
    await br.getByRole('button', { name: 'Forward' }).click()
    await expect(title).toHaveText(/^Google - Web Browser$/, { timeout: 30000 })
    // the keyboard reaches the page: DuckDuckGo's search box has the focus when it loads; typed into, it searches
    await address.fill('https://duckduckgo.com/')
    await address.press('Enter')
    await expect(title).toHaveText(/DuckDuckGo/, { timeout: 30000 })
    await page.waitForTimeout(2000)
    // the screen takes the keys (a click on the page would take the focus from the search box, inside Chromium)
    await screen.locator('canvas').focus()
    /*
        And every change is drawn as it happens: what is typed shows without anything else repainting the screen. Typed,
        and the caret taken away (Tab: it blinks), the screen must already be what a full repaint (the window resized and
        put back, so its screen is connected again) draws. The screen comes lossy (Tight's JPEG): "the same" is all but a
        few pixels; a frozen screen (the page before, letters missing) is far from it.
    */
    await page.keyboard.type('kwirth xp', { delay: 120 })
    await page.keyboard.press('Tab')
    await page.waitForTimeout(2500)
    const drawn = (await screen.locator('canvas').screenshot()).toString('base64')
    const grip = (await br.getByTestId('tl-resize-se').boundingBox())!
    const [gx, gy] = [grip.x + grip.width / 2, grip.y + grip.height / 2]
    for (const [dx, dy] of [[40, 30], [0, 0]]) {
        const from = (await br.getByTestId('tl-resize-se').boundingBox())!
        await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
        await page.mouse.down()
        await page.mouse.move(gx + dx, gy + dy, { steps: 4 })
        await page.mouse.up()
        await page.waitForTimeout(1500)
    }
    await expect(screen).toHaveAttribute('data-screen', 'ready')
    await page.waitForTimeout(2500)
    const repainted = (await screen.locator('canvas').screenshot()).toString('base64')
    // the share of pixels that differ clearly (any channel by more than 48), drawn on two canvases in the page
    const differing = await page.evaluate(async ([a, b]) => {
        const load = (src: string) => new Promise<HTMLImageElement>(resolve => { const i = new Image(); i.onload = () => resolve(i); i.src = `data:image/png;base64,${src}` })
        const [ia, ib] = await Promise.all([load(a), load(b)])
        const pixels = (img: HTMLImageElement) => {
            const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
            const ctx = c.getContext('2d')!; ctx.drawImage(img, 0, 0)
            return ctx.getImageData(0, 0, img.width, img.height).data
        }
        if (ia.width !== ib.width || ia.height !== ib.height) return 1
        const pa = pixels(ia), pb = pixels(ib)
        let n = 0
        for (let i = 0; i < pa.length; i += 4) if (Math.abs(pa[i] - pb[i]) > 48 || Math.abs(pa[i + 1] - pb[i + 1]) > 48 || Math.abs(pa[i + 2] - pb[i + 2]) > 48) n++
        return n / (pa.length / 4)
    }, [drawn, repainted])
    expect(differing, 'the screen had changes it did not draw').toBeLessThan(0.01)
    // the search itself, on a fresh page (its search box has the focus again)
    await address.fill('https://duckduckgo.com/')
    await address.press('Enter')
    await expect(title).toHaveText(/^DuckDuckGo/, { timeout: 30000 })
    await page.waitForTimeout(2000)
    await screen.locator('canvas').focus()
    await page.keyboard.type('kubernetes', { delay: 50 })
    await page.keyboard.press('Enter')
    await expect(title).toHaveText(/kubernetes/i, { timeout: 30000 })
    // what is not a web page is refused, and nothing is loaded
    await address.fill('javascript:alert(1)')
    await address.press('Enter')
    await expect(br.getByTestId('tl-browser-status')).toContainText('Only http and https')
    await page.waitForTimeout(2500)
    await expect(title).toHaveText(/kubernetes/i)
    /*
        The remote screen is made the window's size (B6): the canvas fills the window's page, with no bars, at
        every size — smaller by its corner, bigger maximised.
    */
    const fills = async () => {
        const c = (await screen.locator('canvas').boundingBox())!
        const p = (await screen.boundingBox())!
        return Math.abs(c.width - p.width) <= 2 && Math.abs(c.height - p.height) <= 2
    }
    await expect.poll(fills, { timeout: 10000 }).toBe(true)
    const se = (await br.getByTestId('tl-resize-se').boundingBox())!
    await page.mouse.move(se.x + se.width / 2, se.y + se.height / 2)
    await page.mouse.down()
    await page.mouse.move(se.x - 200, se.y - 150, { steps: 5 })
    await page.mouse.up()
    await expect.poll(fills, { timeout: 10000 }).toBe(true)
    await br.getByRole('button', { name: 'Maximize' }).click()
    await expect.poll(fills, { timeout: 10000 }).toBe(true)
    await page.waitForTimeout(1500)
    await shot('browser-maximized', true, true)
    await br.getByRole('button', { name: 'Restore' }).click()
    await expect.poll(fills, { timeout: 10000 }).toBe(true)
    /*
        A connection lost comes back by itself: the window's x11vnc killed in the pod (as a cut on the way would end it),
        the window says it is reconnecting, keeps the last picture, and is ready again on its own.
    */
    const newestPod = (JSON.parse(execFileSync('kubectl', ['get', 'pods', '-n', 'kubernetesxp-browsers', '-o', 'json']).toString()) as
        { items: { metadata: { name: string; creationTimestamp: string; deletionTimestamp?: string } }[] }).items
        .filter(p => !p.metadata.deletionTimestamp).sort((a, b) => b.metadata.creationTimestamp.localeCompare(a.metadata.creationTimestamp))[0].metadata.name
    execFileSync('kubectl', ['exec', '-n', 'kubernetesxp-browsers', newestPod, '--', 'pkill', 'x11vnc'])
    await expect(screen).toHaveAttribute('data-screen', 'reconnecting', { timeout: 10000 })
    await expect(br.getByTestId('tl-browser-status')).toContainText('Reconnecting')
    await expect(screen.locator('canvas')).toBeVisible()
    await expect(screen).toHaveAttribute('data-screen', 'ready', { timeout: 30000 })
    await expect(br.getByTestId('tl-browser-status')).toHaveText('Done')
    await expect.poll(fills, { timeout: 10000 }).toBe(true)
    /*
        A popup the page opens (window.open, as Outlook opens a mail) is a window of its own on the desktop, its page's
        title on it, its screen ready; when the page closes it, it goes. The page is made to open it through Chromium's
        DevTools (a port-forward to the pod), as a click of the user's would.
    */
    const devtools = await podDevtools(newestPod)
    try {
        const opener = (await devtools.pages()).find(p => p.url.includes('duckduckgo'))!
        await devtools.evaluate(opener.webSocketDebuggerUrl, `window.open('https://example.org/', '_blank', 'popup,width=420,height=320'); true`)
        const popup = root(page).getByTestId('tl-popup')
        await expect(popup.locator('.tl-title-text')).toHaveText('Example Domain', { timeout: 20000 })
        await expect(popup.getByTestId('tl-browser-page')).toHaveAttribute('data-screen', 'ready', { timeout: 20000 })
        await expect(popup.getByLabel('Address')).toHaveCount(0)
        await expect(page.getByTestId('tl-taskbar').getByRole('button', { name: 'Example Domain' })).toBeVisible()
        await shot('popup', true, true)
        const opened = (await devtools.pages()).find(p => p.url.includes('example.org'))!
        await devtools.evaluate(opened.webSocketDebuggerUrl, 'window.close(); true')
        await expect(popup).toHaveCount(0, { timeout: 15000 })
    }
    finally { devtools.close() }
    // closing it deletes its pod
    const browserPods = () => (JSON.parse(execFileSync('kubectl', ['get', 'pods', '-n', 'kubernetesxp-browsers', '-o', 'json']).toString()) as
        { items: { metadata: { deletionTimestamp?: string } }[] }).items.filter(p => !p.metadata.deletionTimestamp).length
    const running = browserPods()
    await br.getByRole('button', { name: 'Close' }).click()
    await expect(br).toHaveCount(0)
    await expect.poll(browserPods, { timeout: 20000 }).toBe(running - 1)
})

test('Add or Remove Programs: PWAs added appear in All Programs; several open at once, each in its own window with its own page, in one pod', async () => {
    test.setTimeout(240000)
    const bar = page.getByTestId('tl-taskbar')
    await bar.getByTestId('tl-start').dispatchEvent('mousedown')
    await root(page).getByTestId('tl-start-menu').getByRole('menuitem', { name: 'Control Panel' }).click()
    const cp = root(page).getByTestId('tl-control-panel')
    await cp.getByRole('button', { name: 'Add or Remove Programs' }).dblclick()
    const d = cp.getByTestId('tl-add-remove')
    await expect(d).toBeVisible()
    // what an earlier run that failed half way left behind: its own programs, by their names, gone first
    const leftovers = d.getByTestId('tl-pwa-list').locator('tbody tr').filter({ hasText: /^E2E (App|Wiki)/ })
    while (await leftovers.count() > 0) {
        await leftovers.first().click()
        await d.getByRole('button', { name: 'Remove' }).click()
    }
    const before = await d.getByTestId('tl-pwa-list').locator('tbody tr').count()
    // a bad address is refused in the form
    await d.getByTestId('tl-pwa-add').click()
    await d.getByLabel('Name').fill('E2E App')
    await d.getByLabel('Address').fill('file:///etc/passwd')
    await d.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(d.getByTestId('tl-pwa-error')).toContainText('http or https')
    // DuckDuckGo: its search box has the focus when it loads, to type into
    await d.getByLabel('Address').fill('duckduckgo.com')
    await d.getByRole('button', { name: 'Add', exact: true }).click()
    await d.getByTestId('tl-pwa-add').click()
    await d.getByLabel('Name').fill('E2E Wiki')
    await d.getByLabel('Address').fill('https://www.wikipedia.org')
    await d.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(d.getByTestId('tl-pwa-list').locator('tbody tr')).toHaveCount(before + 2)
    await shot('add-remove', true, true)
    await d.getByRole('button', { name: 'OK' }).click()
    await expect(d).toHaveCount(0)
    await cp.getByRole('button', { name: 'Close' }).click()
    // both, from All Programs, and the Web Browser with them: three windows of one Chromium
    const launch = async (name: string) => {
        await bar.getByTestId('tl-start').dispatchEvent('mousedown')
        await root(page).getByTestId('tl-start-menu').getByRole('menuitem', { name: 'All Programs' }).hover()
        await root(page).getByTestId('tl-sm-programs').getByRole('menuitem', { name: 'Web Apps' }).hover()
        await root(page).getByTestId('tl-sm-programs').getByRole('menuitem', { name }).click()
    }
    const pwa = (name: string) => root(page).locator('[data-testid^="tl-pwa-"]').filter({ has: page.locator('.tl-title-text', { hasText: name }) })
    await launch('E2E App')
    await launch('E2E Wiki')
    await bar.getByTestId('tl-start').dispatchEvent('mousedown')
    await root(page).getByTestId('tl-start-menu').getByTestId('tl-sm-browser').click()
    const app = pwa('E2E App')
    const wiki = pwa('E2E Wiki')
    const br = root(page).getByTestId('tl-browser')
    for (const w of [app, wiki, br]) await expect(w.getByTestId('tl-browser-page')).toHaveAttribute('data-screen', 'ready', { timeout: 150000 })
    await expect(app.getByLabel('Address')).toHaveCount(0)
    await expect(bar.getByRole('button', { name: 'E2E App' })).toBeVisible()
    await expect(bar.getByRole('button', { name: 'E2E Wiki' })).toBeVisible()
    // the same PWA again: its window to the front, not a second one
    await launch('E2E App')
    await expect(pwa('E2E App')).toHaveCount(1)
    // each window shows its own page: their screens differ
    await page.waitForTimeout(2500)
    const picture = async (w: typeof app) => (await w.getByTestId('tl-browser-page').locator('canvas').screenshot()).toString('base64')
    // a window to the front by its taskbar button, as in XP — not when it is already in front: that would minimise it
    const toFront = async (name: string | RegExp) => {
        const button = bar.getByRole('button', { name })
        if (await button.getAttribute('aria-pressed') !== 'true') await button.click()
        await expect(button).toHaveAttribute('aria-pressed', 'true')
    }
    expect(await picture(app)).not.toEqual(await picture(wiki))
    /*
        The keyboard goes to the window in front, not to the Chromium window opened last: the first PWA, brought to the
        front after two more were opened, is typed into (its search runs, and its screen changes).
    */
    // to the front by its taskbar button, as in XP (the windows cascade: a title may be under another window)
    await toFront('E2E App')
    await app.getByTestId('tl-browser-page').locator('canvas').focus()
    await page.waitForTimeout(1000)
    // (the Web Browser, opened last, would have taken the keys before: the first PWA's screen changing is the proof)
    const appBefore = await picture(app)
    await page.keyboard.type('kubernetes', { delay: 50 })
    await page.keyboard.press('Enter')
    await expect.poll(() => picture(app), { timeout: 30000 }).not.toEqual(appBefore)
    // then the second PWA (Wikipedia's search box has the focus on loading), then the Web Browser: each, in front, types
    await toFront('E2E Wiki')
    await wiki.getByTestId('tl-browser-page').locator('canvas').focus()
    await page.waitForTimeout(1000)
    const wikiBefore = await picture(wiki)
    await page.keyboard.type('kwirth', { delay: 50 })
    await expect.poll(() => picture(wiki), { timeout: 15000 }).not.toEqual(wikiBefore)
    await toFront(/Web Browser/)
    await br.getByLabel('Address').fill('https://duckduckgo.com/')
    await br.getByLabel('Address').press('Enter')
    await expect(br.locator('.tl-title-text')).toHaveText(/DuckDuckGo/, { timeout: 30000 })
    await page.waitForTimeout(1500)
    await br.getByTestId('tl-browser-page').locator('canvas').focus()
    await page.keyboard.type('openbox', { delay: 50 })
    await page.keyboard.press('Enter')
    await expect(br.locator('.tl-title-text')).toHaveText(/openbox/i, { timeout: 30000 })
    await shot('pwas', true, true)
    // one pod for all of them; closing one leaves it, closing the last deletes it
    const browserPods = () => (JSON.parse(execFileSync('kubectl', ['get', 'pods', '-n', 'kubernetesxp-browsers', '-o', 'json']).toString()) as
        { items: { metadata: { deletionTimestamp?: string } }[] }).items.filter(p => !p.metadata.deletionTimestamp).length
    const running = browserPods()
    await app.locator('.tl-title').getByRole('button', { name: 'Close' }).click()
    await br.locator('.tl-title').getByRole('button', { name: 'Close' }).click()
    await page.waitForTimeout(3000)
    expect(browserPods()).toBe(running)
    await wiki.locator('.tl-title').getByRole('button', { name: 'Close' }).click()
    await expect.poll(browserPods, { timeout: 20000 }).toBe(running - 1)
    // removed: the user's programs are left as they were found
    await bar.getByTestId('tl-start').dispatchEvent('mousedown')
    await root(page).getByTestId('tl-start-menu').getByRole('menuitem', { name: 'Control Panel' }).click()
    await cp.getByRole('button', { name: 'Add or Remove Programs' }).dblclick()
    for (const name of ['E2E App', 'E2E Wiki']) {
        await d.getByTestId('tl-pwa-list').locator('tbody tr', { hasText: name }).click()
        await d.getByRole('button', { name: 'Remove' }).click()
    }
    await expect(d.getByTestId('tl-pwa-list').locator('tbody tr')).toHaveCount(before)
    await d.getByRole('button', { name: 'OK' }).click()
    await cp.getByRole('button', { name: 'Close' }).click()
    await bar.getByTestId('tl-start').dispatchEvent('mousedown')
    await root(page).getByTestId('tl-start-menu').getByRole('menuitem', { name: 'All Programs' }).hover()
    await root(page).getByTestId('tl-sm-programs').getByRole('menuitem', { name: 'Web Apps' }).hover()
    await expect(root(page).getByTestId('tl-sm-programs').getByRole('menuitem', { name: 'E2E App' })).toHaveCount(0)
    await page.mouse.click(700, 300)
})

test('3270 Terminal from Start: SDSF runs inside it, filling its screen; Disconnect stops it, Close too', async () => {
    const bar = page.getByTestId('tl-taskbar')
    await bar.getByTestId('tl-start').dispatchEvent('mousedown')
    await root(page).getByTestId('tl-start-menu').getByTestId('tl-sm-terminal').click()
    const term = root(page).getByTestId('tl-terminal')
    await expect(term.locator('.tl-title-text')).toHaveText('3270 Terminal - Session A - Not connected')
    await expect(term.getByTestId('tl-term-screen')).toContainText('Not connected')
    await expect(bar.getByTestId('tl-task-terminal')).toHaveAttribute('aria-pressed', 'true')
    // Session → Connect asks the model and the display, as SDSF's own setup
    await term.getByRole('menuitem', { name: 'Session', exact: true }).dispatchEvent('mousedown')
    await term.getByRole('menu').getByRole('menuitem', { name: 'Connect...' }).click()
    const connect = term.getByTestId('tl-term-connect')
    await connect.getByLabel('3278 Model 2 (24x80)').check()
    await connect.getByRole('button', { name: 'Connect' }).click()
    // SDSF's own terminal, inside the window: its primary option menu, 24 rows
    const sdsf = term.getByTestId('sdsf-terminal')
    await expect(sdsf).toBeVisible({ timeout: 20000 })
    await expect.poll(async () => (await sdsf.locator('[data-grid] > div').allTextContents()).join('\n'), { timeout: 20000 }).toMatch(/SDSF PRIMARY OPTION MENU/)
    expect(await sdsf.locator('[data-grid] > div').count()).toBe(24)
    await expect(term.locator('.tl-title-text')).toHaveText('3270 Terminal - Session A - SDSF')
    await expect(term.getByTestId('tl-term-status')).toContainText('Connected to')
    // its full screen stays in the window's screen box, not over the page
    const screen = (await term.getByTestId('tl-term-screen').boundingBox())!
    const glass = (await sdsf.boundingBox())!
    expect(glass.x).toBeGreaterThanOrEqual(screen.x - 1)
    expect(glass.y).toBeGreaterThanOrEqual(screen.y - 1)
    expect(glass.x + glass.width).toBeLessThanOrEqual(screen.x + screen.width + 1)
    expect(glass.y + glass.height).toBeLessThanOrEqual(screen.y + screen.height + 1)
    await shot('terminal', true, true)
    // Disconnect: SDSF stops, the screen says so
    await term.getByRole('button', { name: 'Disconnect' }).click()
    await expect(sdsf).toHaveCount(0)
    await expect(term.locator('.tl-title-text')).toHaveText('3270 Terminal - Session A - Not connected')
    await term.getByRole('button', { name: 'Close' }).click()
    await expect(term).toHaveCount(0)
    await expect(bar.getByTestId('tl-task-terminal')).toHaveCount(0)
})

test('5250 Terminal from Accessories: WRKACTJOB runs inside it; Close disconnects, the window closes', async () => {
    const bar = page.getByTestId('tl-taskbar')
    await bar.getByTestId('tl-start').dispatchEvent('mousedown')
    const sm = root(page).getByTestId('tl-start-menu')
    await sm.getByRole('menuitem', { name: 'All Programs' }).hover()
    await sm.getByTestId('tl-sm-programs').getByRole('menuitem', { name: 'Accessories' }).hover()
    await sm.getByTestId('tl-sm-programs').getByRole('menuitem', { name: '5250 Terminal' }).click()
    const term = root(page).getByTestId('tl-tn5250')
    await expect(term.locator('.tl-title-text')).toHaveText('5250 Terminal - Not connected')
    await expect(term.getByTestId('tl-tn5250-status')).toContainText('OFFLINE')
    // Mocha's bar: Open is the way in; the 5250's own keys are there, disabled
    for (const t of ['Dup', 'Attn', 'Sysreq', 'Hex']) await expect(term.getByRole('button', { name: t, exact: true })).toHaveAttribute('aria-disabled', 'true')
    await term.getByRole('button', { name: 'Open', exact: true }).click()
    await term.getByTestId('tl-tn5250-open').getByRole('button', { name: 'Open' }).click()
    const wrk = term.getByTestId('wrkactjob-terminal')
    await expect(wrk).toBeVisible({ timeout: 20000 })
    await expect.poll(async () => (await wrk.locator('[data-grid] > div').allTextContents()).join('\n'), { timeout: 20000 }).toMatch(/Work with Active Jobs/)
    expect(await wrk.locator('[data-grid] > div').count()).toBe(24)
    await expect(term.locator('.tl-title-text')).toHaveText('5250 Terminal - WRKACTJOB')
    await expect(term.getByTestId('tl-tn5250-status')).toContainText('ONLINE')
    const screen = (await term.getByTestId('tl-tn5250-screen').boundingBox())!
    const glass = (await wrk.boundingBox())!
    expect(glass.y + glass.height).toBeLessThanOrEqual(screen.y + screen.height + 1)
    await shot('tn5250', true, true)
    await term.locator('.tl-term-toolbar').getByRole('button', { name: 'Close', exact: true }).click()
    await expect(wrk).toHaveCount(0)
    await term.locator('.tl-title').getByRole('button', { name: 'Close' }).click()
    await expect(term).toHaveCount(0)
})

test('Games: Asteroids opens in a window of its own, after its own setup; closing the window stops it', async () => {
    const bar = page.getByTestId('tl-taskbar')
    await bar.getByTestId('tl-start').dispatchEvent('mousedown')
    const sm = root(page).getByTestId('tl-start-menu')
    await sm.getByRole('menuitem', { name: 'All Programs' }).hover()
    await sm.getByTestId('tl-sm-programs').getByRole('menuitem', { name: 'Games' }).hover()
    for (const game of ['Asteroids', 'Pac-Man', 'Rally-X', 'Depth Charge']) await expect(sm.getByTestId('tl-sm-programs').getByRole('menuitem', { name: game })).toBeVisible()
    await sm.getByTestId('tl-sm-programs').getByRole('menuitem', { name: 'Asteroids' }).click()
    const win = root(page).getByTestId('tl-program-asteroids')
    await expect(win.locator('.tl-title-text')).toHaveText('Asteroids')
    // the game's own setup: OK starts it inside the window
    const setup = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'CANCEL' }) })
    await setup.getByRole('button', { name: 'OK' }).click()
    const canvas = win.getByTestId('tl-program-screen').locator('canvas').first()
    await expect(canvas).toBeVisible({ timeout: 20000 })
    const screen = (await win.getByTestId('tl-program-screen').boundingBox())!
    const c = (await canvas.boundingBox())!
    expect(c.x).toBeGreaterThanOrEqual(screen.x - 1)
    expect(c.y + c.height).toBeLessThanOrEqual(screen.y + screen.height + 1)
    await expect(bar.getByRole('button', { name: 'Asteroids' })).toBeVisible()
    await page.waitForTimeout(1500)
    await shot('game', true, true)
    await win.locator('.tl-title').getByRole('button', { name: 'Close' }).click()
    await expect(win).toHaveCount(0)
    await expect(bar.getByRole('button', { name: 'Asteroids' })).toHaveCount(0)
})

// Depth Charge has no setup of its own: it starts at once. The ZX Spectrum is not a game of the Games group.
for (const [channelId, title, hasSetup, group] of [
    ['pacman', 'Pac-Man', true, 'Games'], ['rallyx', 'Rally-X', true, 'Games'], ['depthcharge', 'Depth Charge', false, 'Games'], ['spectrum', 'ZX Spectrum emulator', true, '']
] as const) {
    test(`Programs: ${title} stays inside its window, and moves with it`, async () => {
        const bar = page.getByTestId('tl-taskbar')
        await bar.getByTestId('tl-start').dispatchEvent('mousedown')
        const sm = root(page).getByTestId('tl-start-menu')
        await sm.getByRole('menuitem', { name: 'All Programs' }).hover()
        if (group) await sm.getByTestId('tl-sm-programs').getByRole('menuitem', { name: group }).hover()
        await sm.getByTestId('tl-sm-programs').getByRole('menuitem', { name: title }).click()
        const win = root(page).getByTestId(`tl-program-${channelId}`)
        if (hasSetup) await page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'CANCEL' }) }).getByRole('button', { name: 'OK' }).click()
        const screen = win.getByTestId('tl-program-screen')
        // what the game draws on: a canvas of its own, or the iframe its machine runs in
        const game = screen.locator('canvas, iframe').first()
        await expect(game).toBeVisible({ timeout: 20000 })
        const inside = async () => {
            const s = (await screen.boundingBox())!
            const g = (await game.boundingBox())!
            expect(g.x).toBeGreaterThanOrEqual(s.x - 1)
            expect(g.y).toBeGreaterThanOrEqual(s.y - 1)
            expect(g.x + g.width).toBeLessThanOrEqual(s.x + s.width + 1)
            expect(g.y + g.height).toBeLessThanOrEqual(s.y + s.height + 1)
            return g
        }
        const before = await inside()
        const t = (await win.locator('.tl-title').boundingBox())!
        await page.mouse.move(t.x + 150, t.y + t.height / 2)
        await page.mouse.down()
        await page.mouse.move(t.x + 250, t.y + t.height / 2 + 40, { steps: 5 })
        await page.mouse.up()
        const after = await inside()
        expect(after.x).toBeCloseTo(before.x + 100, 0)
        await win.locator('.tl-title').getByRole('button', { name: 'Close' }).click()
        await expect(win).toHaveCount(0)
    })
}

test('Magnify: from All Programs, with its K, in a window of its own; its overview loads and stays inside the window', async () => {
    test.setTimeout(120000)
    const bar = page.getByTestId('tl-taskbar')
    await bar.getByTestId('tl-start').dispatchEvent('mousedown')
    const sm = root(page).getByTestId('tl-start-menu')
    await sm.getByRole('menuitem', { name: 'All Programs' }).hover()
    const entry = sm.getByTestId('tl-sm-programs').getByRole('menuitem', { name: 'Magnify' })
    await expect(entry.locator('img')).toHaveAttribute('src', /^data:image\/svg\+xml/)
    await entry.click()
    const win = root(page).getByTestId('tl-program-magnify')
    await expect(win.locator('.tl-title-text')).toHaveText('Magnify')
    await expect(win.locator('.tl-title img')).toHaveCount(1)
    await expect(bar.getByRole('button', { name: 'Magnify' }).locator('img')).toHaveCount(1)
    // Magnify's own overview, with what the core lent KubernetesXP for it
    await expect(win.getByRole('button', { name: 'MORE EVENTS' })).toBeVisible({ timeout: 60000 })
    await expect(win.getByText(/provider is not installed/)).toHaveCount(0)
    const screen = (await win.getByTestId('tl-program-screen').boundingBox())!
    const content = (await win.getByTestId('tl-program-screen').locator('> *').last().boundingBox())!
    expect(content.y + content.height).toBeLessThanOrEqual(screen.y + screen.height + 1)
    // its drawer opens inside the window, not at the page's edge; switching cluster is not for a program in a window
    await win.getByTestId('MenuIcon').first().click()
    const drawer = win.locator('.MuiDrawer-paper')
    await expect(drawer).toContainText('Clusters')
    // it slides in from the left: measured once it has arrived
    await expect.poll(async () => (await drawer.boundingBox())!.x, { timeout: 5000 }).toBeGreaterThanOrEqual(screen.x - 1)
    const d = (await drawer.boundingBox())!
    expect(d.y).toBeGreaterThanOrEqual(screen.y - 1)
    expect(d.y + d.height).toBeLessThanOrEqual(screen.y + screen.height + 1)
    for (const item of await drawer.locator('.MuiListItemButton-root').all()) await expect(item).toHaveClass(/Mui-disabled/)
    await page.keyboard.press('Escape')
    await expect(drawer).toHaveCount(0)
    await expect(win.getByRole('button', { name: 'Exit fullscreen' })).toHaveCount(0)
    await page.waitForTimeout(1500)
    await shot('magnify', true, true)
    await win.locator('.tl-title').getByRole('button', { name: 'Close' }).click()
    await expect(win).toHaveCount(0)
})

test('Webamp: from All Programs, in a window of its own after its setup; it stays inside the window', async () => {
    const bar = page.getByTestId('tl-taskbar')
    await bar.getByTestId('tl-start').dispatchEvent('mousedown')
    const sm = root(page).getByTestId('tl-start-menu')
    await sm.getByRole('menuitem', { name: 'All Programs' }).hover()
    await sm.getByTestId('tl-sm-programs').getByRole('menuitem', { name: 'Webamp' }).click()
    const win = root(page).getByTestId('tl-program-webamp')
    await expect(win.locator('.tl-title-text')).toHaveText('Webamp')
    const setup = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'CANCEL' }) })
    await setup.getByRole('button', { name: 'OK' }).click()
    await expect(win.getByTestId('tl-program-screen').locator('.tl-term-off')).toHaveCount(0, { timeout: 20000 })
    const screen = (await win.getByTestId('tl-program-screen').boundingBox())!
    const content = (await win.getByTestId('tl-program-screen').locator('> *').last().boundingBox())!
    expect(content.y + content.height).toBeLessThanOrEqual(screen.y + screen.height + 1)
    // the player is in the window, not over the page: it moves with it
    const player = win.getByTestId('tl-program-screen').locator('iframe[title="Webamp"]')
    await expect(player).toBeVisible({ timeout: 20000 })
    const p = (await player.boundingBox())!
    expect(p.y + p.height).toBeLessThanOrEqual(screen.y + screen.height + 1)
    await expect(player.contentFrame().getByText('Drag here')).toBeVisible({ timeout: 20000 })
    const title = (await win.locator('.tl-title').boundingBox())!
    await page.mouse.move(title.x + 150, title.y + title.height / 2)
    await page.mouse.down()
    await page.mouse.move(title.x + 250, title.y + title.height / 2 + 40, { steps: 5 })
    await page.mouse.up()
    expect((await player.boundingBox())!.x).toBeCloseTo(p.x + 100, 0)
    await expect(bar.getByRole('button', { name: 'Webamp' })).toBeVisible()
    await page.waitForTimeout(2000)
    await shot('webamp', true, true)
    await win.locator('.tl-title').getByRole('button', { name: 'Close' }).click()
    await expect(win).toHaveCount(0)
})

test('Control Panel from Start: an Explorer window of its own, every applet there and disabled', async () => {
    const bar = page.getByTestId('tl-taskbar')
    await bar.getByTestId('tl-start').dispatchEvent('mousedown')
    await root(page).getByTestId('tl-start-menu').getByRole('menuitem', { name: 'Control Panel' }).click()
    const cp = root(page).getByTestId('tl-control-panel')
    await expect(cp).toBeVisible()
    await expect(cp.locator('.tl-title-text')).toHaveText('Control Panel')
    await expect(bar.getByTestId('tl-task-controlpanel')).toHaveAttribute('aria-pressed', 'true')
    const applets = cp.getByTestId('tl-cp-applets').getByRole('button')
    await expect(applets).toHaveCount(28)
    // every applet is there disabled, but Add or Remove Programs (D28)
    expect(await applets.evaluateAll(els => els.filter(e => e.getAttribute('aria-disabled') !== 'true').map(e => e.getAttribute('aria-label')))).toEqual(['Add or Remove Programs'])
    await expect(cp.getByRole('button', { name: 'Firewall' })).toBeVisible()
    for (const tool of ['Back', 'Forward', 'Up', 'Search', 'Folders', 'Views', 'Go']) await expect(cp.getByRole('button', { name: tool, exact: true })).toHaveAttribute('aria-disabled', 'true')
    await cp.getByRole('menuitem', { name: 'View', exact: true }).dispatchEvent('mousedown')
    await expect(cp.getByRole('menu').getByRole('menuitem', { name: 'Refresh' })).toHaveAttribute('aria-disabled', 'true')
    await cp.getByRole('menuitem', { name: 'View', exact: true }).dispatchEvent('mousedown')
    await shot('control-panel', true, true)
    // opened again from Start: the same one, in front
    await bar.getByTestId('tl-start').dispatchEvent('mousedown')
    await root(page).getByTestId('tl-start-menu').getByRole('menuitem', { name: 'Control Panel' }).click()
    await expect(root(page).getByTestId('tl-control-panel')).toHaveCount(1)
    await cp.getByRole('button', { name: 'Close' }).click()
    await expect(cp).toHaveCount(0)
    await expect(bar.getByTestId('tl-task-controlpanel')).toHaveCount(0)
})

test('Notepad from Start: a window of its own — in front, on the taskbar, resizable, maximised and minimised, closed without asking', async () => {
    const bar = page.getByTestId('tl-taskbar')
    await bar.getByTestId('tl-start').dispatchEvent('mousedown')
    await root(page).getByTestId('tl-start-menu').getByRole('menuitem', { name: 'Notepad', exact: true }).click()
    const n = root(page).getByTestId('tl-notepad')
    await expect(n).toBeVisible()
    await expect(n.locator('.tl-title-text')).toHaveText('Untitled - Notepad')
    // in front: its title bright, the Task Manager's pale; its button on the taskbar, pressed
    await expect(n).not.toHaveClass(/tl-inactive/)
    await expect(win(page)).toHaveClass(/tl-inactive/)
    const task = bar.locator('[data-testid^="tl-task-notepad-"]')
    await expect(task).toHaveAttribute('aria-pressed', 'true')
    // typed into; nowhere to save a blank page to
    await n.locator('.cm-content').click()
    await page.keyboard.type('a note on the cluster')
    await expect(n.locator('.cm-content')).toContainText('a note on the cluster')
    await n.getByRole('menuitem', { name: 'File', exact: true }).dispatchEvent('mousedown')
    await expect(n.getByRole('menu').getByRole('menuitem', { name: 'Save' })).toHaveAttribute('aria-disabled', 'true')
    await n.getByRole('menuitem', { name: 'File', exact: true }).dispatchEvent('mousedown')
    // resized by its corner
    const before = (await n.boundingBox())!
    const se = (await n.getByTestId('tl-resize-se').boundingBox())!
    await page.mouse.move(se.x + se.width / 2, se.y + se.height / 2)
    await page.mouse.down()
    await page.mouse.move(se.x + se.width / 2 + 60, se.y + se.height / 2 + 40, { steps: 5 })
    await page.mouse.up()
    expect((await n.boundingBox())!.width).toBeGreaterThan(before.width)
    // a click on the Task Manager (on the part of its title the Notepad leaves uncovered) brings it in front
    const tm = (await win(page).locator('.tl-title').boundingBox())!
    await page.mouse.click(tm.x + tm.width - 110, tm.y + 12)
    await expect(win(page)).not.toHaveClass(/tl-inactive/)
    await expect(n).toHaveClass(/tl-inactive/)
    await task.click()
    await expect(n).not.toHaveClass(/tl-inactive/)
    // maximised, minimised from its own buttons, back from the taskbar
    await n.getByRole('button', { name: 'Maximize' }).click()
    const desk = (await page.getByTestId('tl-desktop').boundingBox())!
    expect((await n.boundingBox())!.width).toBeCloseTo(desk.width, 0)
    await n.getByRole('button', { name: 'Restore' }).click()
    // the desktop with both windows, for the README
    await shot('notepad', true, true)
    await n.getByRole('button', { name: 'Minimize' }).click()
    await expect(n).toBeHidden()
    await task.click()
    await expect(n).toBeVisible()
    // closed: no question (there is nothing to save to), off the taskbar
    await n.getByRole('button', { name: 'Close' }).click()
    await expect(n).toHaveCount(0)
    await expect(task).toHaveCount(0)
})

test('tiny footprint: a double click on the graphs leaves only them; another brings the window back', async () => {
    await tab(page, 'Performance')
    await win(page).getByTestId('tl-cpu-history').dblclick()
    await expect(win(page)).toHaveClass(/tl-compact/)
    await expect(win(page).locator('.tl-title')).toBeHidden()
    await expect(win(page).getByRole('menubar')).toBeHidden()
    await expect(win(page).getByTestId('tl-status')).toBeHidden()
    await expect(win(page).getByTestId('tl-cpu-history')).toBeVisible()
    await shot('tiny-footprint')
    await win(page).getByTestId('tl-cpu-history').dblclick()
    await expect(win(page).locator('.tl-title')).toBeVisible()
    // on Processes, a double click on a row is the row's (Properties), not the tiny footprint
    await tab(page, 'Processes')
    await row(processes(), podsOf('demo')[0]).dblclick()
    await expect(dialog(page, 'tl-properties')).toBeVisible()
    await expect(win(page)).not.toHaveClass(/tl-compact/)
    await dialog(page, 'tl-properties').getByRole('button', { name: 'OK' }).click()
})

test('a dialog is dragged by its title bar and stays on the desktop', async () => {
    await menu(page, 'File', 'New Task (Run...)')
    const d = dialog(page, 'tl-new-task')
    const start = (await d.boundingBox())!
    await page.mouse.move(start.x + 60, start.y + 12)
    await page.mouse.down()
    await page.mouse.move(start.x + 160, start.y + 62, { steps: 8 })
    await page.mouse.up()
    const moved = (await d.boundingBox())!
    expect(moved.x).toBeCloseTo(start.x + 100, 0)
    expect(moved.y).toBeCloseTo(start.y + 50, 0)
    // dragged far away it stops at the desktop's corner, above the taskbar
    await page.mouse.move(moved.x + 60, moved.y + 12)
    await page.mouse.down()
    await page.mouse.move(moved.x + 5000, moved.y + 5000, { steps: 8 })
    await page.mouse.up()
    const corner = (await d.boundingBox())!
    const desk = (await page.getByTestId('tl-desktop').boundingBox())!
    expect(corner.x + corner.width).toBeCloseTo(desk.x + desk.width, 0)
    expect(corner.y + corner.height).toBeCloseTo(desk.y + desk.height, 0)
    // still works where it is
    await d.getByLabel('Open').fill('x')
    await d.getByRole('button', { name: 'Cancel' }).click()
    await expect(d).toBeHidden()
})

test('the browser window growing (F11) takes the taskbar down to the new bottom', async () => {
    const bottom = async () => { const b = (await page.getByTestId('tl-taskbar').boundingBox())!; return b.y + b.height }
    const size = page.viewportSize()!
    expect(await bottom()).toBeGreaterThan(size.height - 10)
    await page.setViewportSize({ width: size.width, height: size.height + 150 })
    await expect.poll(bottom, { timeout: 5000 }).toBeGreaterThan(size.height + 150 - 10)
    await page.setViewportSize(size)
    await expect.poll(bottom, { timeout: 5000 }).toBeLessThanOrEqual(size.height)
})

test('Maximize fills the tab, Restore brings the window back; Help → About names the cluster', async () => {
    const normal = (await win(page).boundingBox())!
    await win(page).getByRole('button', { name: 'Maximize' }).click()
    const max = (await win(page).boundingBox())!
    expect(max.width).toBeGreaterThan(normal.width)
    await win(page).getByRole('button', { name: 'Restore' }).click()
    expect((await win(page).boundingBox())!.width).toBeCloseTo(normal.width, 0)
    await menu(page, 'Help', 'About Task Manager')
    await expect(dialog(page, 'tl-about')).toContainText('Part of KubernetesXP')
    await dialog(page, 'tl-about').getByRole('button', { name: 'OK' }).click()
})

test('the size grip: dragging its dots (not only the frame) resizes the window', async () => {
    const before = (await win(page).boundingBox())!
    const grip = (await win(page).getByTestId('tl-grip').boundingBox())!
    // the grip's middle and its inner corner: both are the handle's (the window grows: it may be at its smallest)
    for (const [dx, dy] of [[grip.width / 2, grip.height / 2], [1, 1]]) {
        const g = (await win(page).getByTestId('tl-grip').boundingBox())!
        const start = (await win(page).boundingBox())!
        await page.mouse.move(g.x + dx, g.y + dy)
        await page.mouse.down()
        await page.mouse.move(g.x + dx + 40, g.y + dy + 30, { steps: 5 })
        await page.mouse.up()
        const after = (await win(page).boundingBox())!
        expect(after.width).toBeCloseTo(start.width + 40, 0)
        expect(after.height).toBeCloseTo(start.height + 30, 0)
    }
    // back as it was
    const se = (await win(page).getByTestId('tl-resize-se').boundingBox())!
    const now = (await win(page).boundingBox())!
    await page.mouse.move(se.x + se.width / 2, se.y + se.height / 2)
    await page.mouse.down()
    await page.mouse.move(se.x + se.width / 2 + before.width - now.width, se.y + se.height / 2 + before.height - now.height, { steps: 5 })
    await page.mouse.up()
})

test('desktop icons: the Recycle Bin is dragged anywhere, stays there, and is still there after a Restart', async () => {
    const bin = root(page).getByTestId('tl-recycle-bin')
    const drag = async (dx: number, dy: number) => {
        const b = (await bin.boundingBox())!
        await page.mouse.move(b.x + b.width / 2, b.y + 15)
        await page.mouse.down()
        await page.mouse.move(b.x + b.width / 2 + dx, b.y + 15 + dy, { steps: 8 })
        await page.mouse.up()
    }
    const home = (await bin.boundingBox())!
    await drag(-300, -200)
    const moved = (await bin.boundingBox())!
    expect(moved.x).toBeCloseTo(home.x - 300, 0)
    expect(moved.y).toBeCloseTo(home.y - 200, 0)
    // a drag past the edge leaves it whole on the desktop
    await drag(5000, 5000)
    const desk = (await root(page).getByTestId('tl-desktop').boundingBox())!
    const edge = (await bin.boundingBox())!
    expect(edge.x + edge.width).toBeLessThanOrEqual(desk.x + desk.width + 1)
    expect(edge.y + edge.height).toBeLessThanOrEqual(desk.y + desk.height + 1)
    await drag(-300, -200)
    const left = (await bin.boundingBox())!
    // Turn Off Computer → Restart: the desktop starts again, from the user's preferences
    await page.getByTestId('tl-taskbar').getByTestId('tl-start').dispatchEvent('mousedown')
    await root(page).getByTestId('tl-start-menu').getByRole('button', { name: 'Turn Off Computer' }).click()
    await dialog(page, 'tl-turn-off').getByRole('button', { name: 'Restart' }).click()
    await expect(page.getByTestId('tl-taskbar')).toBeVisible({ timeout: 20000 })
    await expect.poll(async () => (await bin.boundingBox())?.x, { timeout: 15000 }).toBeCloseTo(left.x, 0)
    expect((await bin.boundingBox())!.y).toBeCloseTo(left.y, 0)
    // put back where it started
    await drag(home.x - left.x, home.y - left.y)
    expect((await bin.boundingBox())!.x).toBeCloseTo(home.x, 0)
})
