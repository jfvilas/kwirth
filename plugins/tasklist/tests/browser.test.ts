import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable, Writable } from 'stream'
import type { V1Pod, V1Status } from '@kubernetes/client-node'
import { AccessKey, accessKeySerialize, EInstanceMessageAction, EInstanceMessageFlow, EInstanceMessageType, IInstanceConfig } from '@kwirthmagnify/kwirth-common'
import { TasklistChannel } from '../src/back/index'
import {
    BROWSER_IDLE_MS, BROWSER_IMAGE, BROWSER_MIN_WIDTH, BROWSER_NAMESPACE, BROWSER_SLOT_HEIGHT, BROWSER_SLOT_WIDTH, BROWSER_SLOTS, browserPod, browserPodName,
    browserPolicy, browserUrl, devtoolsFrame, devtoolsFrameOf, RemoteBrowsers, slotOrigin, rememberedWindows, updateRequest, vncTag, BROWSER_KEEPALIVE_MS,
    BROWSER_RESOURCES
} from '../src/back/RemoteBrowser'
import { EBrowserKey, ETasklistCommand, ETasklistError, ITasklistMessage } from '../src/common/TasklistTypes'

// ─── a cluster with the browser's pods, exec into them, and a Chromium answering DevTools ─────────

interface IExecCall {
    pod: string
    command: string[]
    stdout: Writable | null
    stdin: Readable | null
    status?: (s: V1Status) => void
    closed: boolean
    onClose?: () => void
}

// Chromium's pages, as /json/list and its windows have them
interface IFakePage {
    id: string
    type: string
    url: string
    title: string
    windowId: number
    bounds: { left: number; top: number; width: number; height: number }
    openerId?: string                // a popup: the page that opened it
}

interface IDevtoolsCall {
    path: string
    method: string
    params: Record<string, unknown>
}

const notFound = () => Object.assign(new Error('not found'), { code: 404 })

const fakeBrowserCluster = (opts: { pods?: V1Pod[]; namespace?: boolean; policy?: boolean; pages?: IFakePage[]; refuse?: string; bars?: [number, number] } = {}) => {
    const pods = new Map<string, V1Pod>((opts.pods ?? []).map(p => [p.metadata!.name!, p]))
    let namespace = opts.namespace ?? false
    let policy = opts.policy ?? false
    const calls: string[] = []
    const execs: IExecCall[] = []
    const patches: { name: string; body: unknown }[] = []
    const devtools: IDevtoolsCall[] = []
    // Chromium's own first window, parked below the slots
    const pages: IFakePage[] = opts.pages ?? [{ id: 'PARK', type: 'page', url: 'about:blank', title: '', windowId: 1, bounds: { left: 0, top: 4320, width: 320, height: 80 } }]
    let created = 0
    const bars = opts.bars ?? [0, 87]
    const answer = (path: string, method: string, params: Record<string, unknown>): Record<string, unknown> => {
        if (method === opts.refuse) return { error: { message: `${method} refused` } }
        switch (method) {
            case 'Target.createTarget': {
                created++
                pages.unshift({ id: `T${created}`, type: 'page', url: String(params.url), title: `Title ${created}`, windowId: 100 + created, bounds: { left: 0, top: 0, width: 800, height: 600 } })
                return { result: { targetId: `T${created}` } }
            }
            case 'Browser.getWindowForTarget': {
                const p = pages.find(x => x.id === params.targetId)
                return p ? { result: { windowId: p.windowId, bounds: p.bounds } } : { error: { message: 'No target' } }
            }
            case 'Browser.setWindowBounds': {
                const p = pages.find(x => x.windowId === params.windowId)
                if (p) p.bounds = params.bounds as IFakePage['bounds']
                return { result: {} }
            }
            case 'Runtime.evaluate': return { result: { result: { value: JSON.stringify(bars) } } }
            case 'Target.getTargets': return { result: { targetInfos: pages.map(p => ({ targetId: p.id, type: p.type, openerId: p.openerId })) } }
            case 'Target.closeTarget': {
                const i = pages.findIndex(x => x.id === params.targetId)
                if (i >= 0) pages.splice(i, 1)
                return { result: { success: i >= 0 } }
            }
            case 'Page.navigate': {
                const p = pages.find(x => path.endsWith(`/${x.id}`))
                if (p) p.url = String(params.url)
                return { result: { frameId: 'F' } }
            }
            case 'Page.getNavigationHistory': return { result: { currentIndex: 1, entries: [{ id: 10 }, { id: 11 }, { id: 12 }] } }
            default: return { result: {} }
        }
    }
    const cluster = {
        coreApi: {
            readNamespace: async () => { if (!namespace) throw notFound(); return {} },
            createNamespace: async ({ body }: { body: { metadata: { name: string } } }) => { calls.push(`create ns ${body.metadata.name}`); namespace = true; return body },
            readNamespacedPod: async ({ name }: { name: string }) => {
                const p = pods.get(name)
                if (!p) throw notFound()
                return p
            },
            createNamespacedPod: async ({ body }: { body: V1Pod }) => {
                calls.push(`create pod ${body.metadata!.name}`)
                pods.set(body.metadata!.name!, { ...body, status: { phase: 'Running', conditions: [{ type: 'Ready', status: 'True' }] } })
                return body
            },
            deleteNamespacedPod: async ({ name }: { name: string }) => { calls.push(`delete pod ${name}`); pods.delete(name); return {} },
            listNamespacedPod: async ({ labelSelector }: { labelSelector: string }) => {
                calls.push(`list ${labelSelector}`)
                return { items: [...pods.values()] }
            },
            patchNamespacedPod: async ({ name, body }: { name: string; body: unknown }) => { patches.push({ name, body }); return {} }
        },
        networkApi: {
            readNamespacedNetworkPolicy: async () => { if (!policy) throw notFound(); return {} },
            createNamespacedNetworkPolicy: async () => { calls.push('create policy'); policy = true; return {} }
        },
        execApi: {
            exec: async (_ns: string, pod: string, _container: string, command: string | string[], stdout: Writable | null, _stderr: Writable | null,
                stdin: Readable | null, _tty: boolean, status?: (s: V1Status) => void) => {
                const call: IExecCall = { pod, command: [command].flat(), stdout, stdin, status, closed: false }
                execs.push(call)
                const args = call.command.join(' ')
                if (call.command[0] === 'curl' || call.command[0] === 'pkill') {
                    if (args.endsWith('/json/list')) stdout?.write(Buffer.from(JSON.stringify(pages.map(({ id, type, url, title }) => ({ id, type, url, title })))))
                    if (args.endsWith('/json/version')) stdout?.write(Buffer.from(JSON.stringify({ webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/browser/B1' })))
                    setImmediate(() => status?.({ status: 'Success' } as V1Status))
                }
                // Chromium's DevTools, as a WebSocket server: the upgrade, then the answer to the command
                if (args === 'socat STDIO TCP:127.0.0.1:9222') {
                    let pending = Buffer.alloc(0)
                    let path = ''
                    stdin?.on('data', (d: Buffer) => {
                        pending = Buffer.concat([pending, d])
                        const text = pending.toString('latin1')
                        if (!path && text.startsWith('GET ') && text.includes('\r\n\r\n')) {
                            path = text.slice(4, text.indexOf(' HTTP/1.1'))
                            pending = pending.subarray(text.indexOf('\r\n\r\n') + 4)
                            stdout?.write(Buffer.from('HTTP/1.1 101 WebSocket Protocol Handshake\r\nUpgrade: websocket\r\n\r\n'))
                        }
                        if (pending.length < 2) return
                        // a client frame, masked
                        let length = pending[1] & 0x7f
                        let offset = 2
                        if (length === 126) { length = pending.readUInt16BE(2); offset = 4 }
                        if (pending.length < offset + 4 + length) return
                        const mask = pending.subarray(offset, offset + 4)
                        const body = Buffer.from(pending.subarray(offset + 4, offset + 4 + length).map((b, i) => b ^ mask[i % 4])).toString()
                        pending = Buffer.alloc(0)
                        const request = JSON.parse(body) as { id: number; method: string; params: Record<string, unknown> }
                        devtools.push({ path, method: request.method, params: request.params })
                        // an event first (not the answer), then the answer, in one go
                        const event = Buffer.from(JSON.stringify({ method: 'Page.frameStartedLoading', params: {} }))
                        const reply = Buffer.from(JSON.stringify({ id: request.id, ...answer(path, request.method, request.params) }))
                        const head = (n: number) => n < 126 ? Buffer.from([0x81, n]) : Buffer.from([0x81, 126, n >> 8, n & 0xff])
                        stdout?.write(Buffer.concat([head(event.length), event, head(reply.length), reply]))
                    })
                }
                return { on: (event: string, f: () => void) => { if (event === 'close') call.onClose = f }, close: () => { call.closed = true } }
            }
        }
    }
    return { cluster, pods, pages, calls, execs, patches, devtools }
}

const browsers = (fake: ReturnType<typeof fakeBrowserCluster>, logs: string[] = []) => new RemoteBrowsers(fake.cluster as never, m => logs.push(m))
const ready = (name: string, image = BROWSER_IMAGE, memory = BROWSER_RESOURCES.limits.memory): V1Pod => ({
    metadata: { name }, spec: { containers: [{ name: 'browser', image, resources: { limits: { memory } } }] }, status: { phase: 'Running', conditions: [{ type: 'Ready', status: 'True' }] }
})
const methods = (fake: ReturnType<typeof fakeBrowserCluster>) => fake.devtools.map(d => d.method)

// ─── the pod and its policy ───────────────────────────────────────────────────────────────────────

test('browserPodName: the key\'s id hashed, the same every time, a valid name that says nothing of the key', () => {
    const name = browserPodName('6f1c2e9a-0000-4b7e-9d3e-123456789abc')
    assert.equal(name, browserPodName('6f1c2e9a-0000-4b7e-9d3e-123456789abc'))
    assert.notEqual(name, browserPodName('another-key'))
    assert.match(name, /^browser-[0-9a-f]{20}$/)
    assert.ok(!name.includes('6f1c2e9a'))
})

test('browserUrl: absolute http and https only, as URL writes them', () => {
    assert.equal(browserUrl('https://example.com'), 'https://example.com/')
    assert.equal(browserUrl('http://a.org/x?y=1'), 'http://a.org/x?y=1')
    for (const bad of [undefined, '', 'example.com', 'javascript:alert(1)', 'file:///etc/passwd', 'chrome://settings', 'ftp://x.org']) assert.equal(browserUrl(bad), undefined, String(bad))
})

test('slotOrigin: a 3x3 grid of slots, row by row', () => {
    assert.deepEqual([0, 1, 2, 3, 8].map(slotOrigin), [
        { x: 0, y: 0 }, { x: BROWSER_SLOT_WIDTH, y: 0 }, { x: 2 * BROWSER_SLOT_WIDTH, y: 0 }, { x: 0, y: BROWSER_SLOT_HEIGHT }, { x: 2 * BROWSER_SLOT_WIDTH, y: 2 * BROWSER_SLOT_HEIGHT }
    ])
})

test('browserPod: unprivileged, no token, bounded, ready when Chromium answers, marked as just used', () => {
    const now = new Date('2026-11-29T10:00:00Z')
    const pod = browserPod('browser-x', BROWSER_IMAGE, now)
    assert.equal(pod.metadata?.namespace, BROWSER_NAMESPACE)
    assert.equal(pod.metadata?.annotations?.['kubernetesxp/last-used'], now.toISOString())
    assert.equal(pod.spec?.automountServiceAccountToken, false)
    assert.equal(pod.spec?.securityContext?.runAsNonRoot, true)
    const c = pod.spec!.containers[0]
    assert.equal(c.image, BROWSER_IMAGE)
    assert.equal(c.securityContext?.allowPrivilegeEscalation, false)
    assert.deepEqual(c.securityContext?.capabilities?.drop, ['ALL'])
    assert.deepEqual(c.resources, { requests: { cpu: '250m', memory: '512Mi' }, limits: { cpu: '4', memory: '6Gi' } })
    assert.deepEqual(c.readinessProbe?.exec?.command, ['curl', '-sf', 'http://127.0.0.1:9222/json/version'])
})

test('browserPolicy: nothing in; out to the internet but not to private networks; DNS to kube-dns only', () => {
    const p = browserPolicy()
    assert.deepEqual(p.spec?.policyTypes, ['Ingress', 'Egress'])
    assert.deepEqual(p.spec?.ingress, [])
    const internet = p.spec!.egress![0].to![0].ipBlock!
    assert.equal(internet.cidr, '0.0.0.0/0')
    for (const net of ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16']) assert.ok(internet.except!.includes(net), net)
    const dns = p.spec!.egress![1]
    assert.deepEqual(dns.to![0].podSelector?.matchLabels, { 'k8s-app': 'kube-dns' })
    assert.deepEqual(dns.ports!.map(x => x.port), [53, 53])
})

test('devtoolsFrame / devtoolsFrameOf: a masked client frame of any length; the server\'s frames read whole, one by one', () => {
    for (const size of [5, 125, 126, 300, 70000]) {
        const text = 'x'.repeat(size)
        const frame = devtoolsFrame(text)
        assert.equal(frame[0], 0x81)
        assert.ok((frame[1] & 0x80) !== 0, 'masked')
        const length = frame[1] & 0x7f
        const offset = length === 126 ? 4 : length === 127 ? 10 : 2
        const mask = frame.subarray(offset, offset + 4)
        assert.equal(Buffer.from(frame.subarray(offset + 4).map((b, i) => b ^ mask[i % 4])).toString(), text)
    }
    const server = (opcode: number, body: Buffer) => {
        const n = body.length
        const head = n < 126 ? Buffer.from([0x80 | opcode, n]) : n < 65536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 0xff])
            : Buffer.concat([Buffer.from([0x80 | opcode, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b })()])
        return Buffer.concat([head, body])
    }
    const long = server(1, Buffer.from('y'.repeat(70000)))
    assert.equal(devtoolsFrameOf(long.subarray(0, 5)), undefined)
    assert.equal(devtoolsFrameOf(long.subarray(0, 100)), undefined)
    assert.deepEqual(devtoolsFrameOf(long), { size: long.length, text: 'y'.repeat(70000) })
    const mid = server(1, Buffer.from('z'.repeat(200)))
    assert.equal(devtoolsFrameOf(mid.subarray(0, 3)), undefined)
    assert.equal(devtoolsFrameOf(mid)?.text, 'z'.repeat(200))
    assert.deepEqual(devtoolsFrameOf(server(9, Buffer.from('ping'))), { size: 6, text: undefined })
    assert.equal(devtoolsFrameOf(Buffer.from([0x81])), undefined)
})

// ─── the pod ──────────────────────────────────────────────────────────────────────────────────────

test('open: the namespace, the policy and the pod made when missing, and waited for; a second open only marks it used', async () => {
    const fake = fakeBrowserCluster()
    const b = browsers(fake)
    const name = await b.open('key-1')
    assert.equal(name, browserPodName('key-1'))
    assert.deepEqual(fake.calls, [`create ns ${BROWSER_NAMESPACE}`, 'create policy', `create pod ${name}`])
    assert.equal(fake.patches.length, 1)
    assert.equal(await b.open('key-1'), name)
    assert.equal(fake.calls.length, 3)
    assert.equal(fake.patches.length, 2)
})

test('open: opened together (several windows at once), the pod is made once', async () => {
    const fake = fakeBrowserCluster()
    const b = browsers(fake)
    await Promise.all([b.open('key-1'), b.open('key-1'), b.open('key-1')])
    assert.equal(fake.calls.filter(c => c.startsWith('create pod')).length, 1)
})

test('open: a pod that is ready and current is kept; one with less room than now (2.5 GiB, killed by OOM) is made again', async () => {
    const name = browserPodName('key-1')
    const current = fakeBrowserCluster({ namespace: true, policy: true, pods: [ready(name)] })
    await browsers(current).open('key-1')
    assert.deepEqual(current.calls, [])
    const small = fakeBrowserCluster({ namespace: true, policy: true, pods: [ready(name, BROWSER_IMAGE, '2560Mi')] })
    await browsers(small).open('key-1')
    assert.deepEqual(small.calls, [`delete pod ${name}`, `create pod ${name}`])
    assert.deepEqual(small.pods.get(name)?.spec?.containers[0].resources, BROWSER_RESOURCES)
})

test('open: a pod that ended (Failed), or made from another image, is deleted and made again', async () => {
    const name = browserPodName('key-1')
    const failed = fakeBrowserCluster({ namespace: true, policy: true, pods: [{ ...ready(name), status: { phase: 'Failed' } }] })
    await browsers(failed).open('key-1')
    assert.deepEqual(failed.calls, [`delete pod ${name}`, `create pod ${name}`])
    const older = fakeBrowserCluster({ namespace: true, policy: true, pods: [ready(name, 'jfvilas/kubernetesxp-browser:0.0.1')] })
    await browsers(older).open('key-1')
    assert.deepEqual(older.calls, [`delete pod ${name}`, `create pod ${name}`])
    assert.equal(older.pods.get(name)?.spec?.containers[0].image, BROWSER_IMAGE)
})

// ─── the windows ──────────────────────────────────────────────────────────────────────────────────

test('openWindow: a Chromium window of its own, in the first free slot, its page the size asked (Chromium\'s bars added)', async () => {
    const fake = fakeBrowserCluster({ namespace: true, policy: true })
    const b = browsers(fake)
    await b.openWindow('browser-x', 'w1', 'https://example.com/', 800, 500)
    assert.deepEqual(fake.devtools.find(d => d.method === 'Target.createTarget')?.params, { url: 'https://example.com/', newWindow: true })
    assert.equal(fake.devtools.find(d => d.method === 'Target.createTarget')?.path, '/devtools/browser/B1')
    const t1 = fake.pages.find(p => p.id === 'T1')!
    assert.deepEqual(t1.bounds, { left: 0, top: 0, width: 800, height: 587, windowState: 'normal' })
    await b.openWindow('browser-x', 'w2', '', 640, 400)
    const t2 = fake.pages.find(p => p.id === 'T2')!
    assert.equal(t2.url, 'about:blank')
    assert.deepEqual([t2.bounds.left, t2.bounds.top], [BROWSER_SLOT_WIDTH, 0])
    // the same XP window again (a Kwirth tab left and come back to): the same Chromium window, resized
    const created = methods(fake).filter(m => m === 'Target.createTarget').length
    await b.openWindow('browser-x', 'w1', 'https://ignored.org/', 1000, 700)
    assert.equal(methods(fake).filter(m => m === 'Target.createTarget').length, created)
    assert.deepEqual([t1.bounds.width, t1.bounds.height], [1000, 787])
    // its Chromium window gone (closed in Chromium): a new one in a free slot
    fake.pages.splice(fake.pages.indexOf(t1), 1)
    await b.openWindow('browser-x', 'w1', 'https://again.org/', 800, 500)
    assert.equal(fake.pages[0].url, 'https://again.org/')
    assert.deepEqual([fake.pages[0].bounds.left, fake.pages[0].bounds.top], [0, 0])
})

test('openWindow: the first time a back sees a pod, the windows nobody knows are closed (not Chromium\'s parked one)', async () => {
    const pages: IFakePage[] = [
        { id: 'OLD', type: 'page', url: 'https://old.org/', title: '', windowId: 7, bounds: { left: 0, top: 0, width: 800, height: 600 } },
        // parked, but nudged up by the window manager to keep it on the screen (seen with Openbox: 4309)
        { id: 'PARK', type: 'page', url: 'about:blank', title: '', windowId: 1, bounds: { left: 0, top: 4309, width: 508, height: 147 } }
    ]
    const fake = fakeBrowserCluster({ namespace: true, policy: true, pages })
    await browsers(fake).openWindow('browser-x', 'w1', '', 800, 500)
    assert.deepEqual(fake.devtools.filter(d => d.method === 'Target.closeTarget').map(d => d.params.targetId), ['OLD'])
    assert.ok(fake.pages.some(p => p.id === 'PARK'))
})

test('openWindow: a back that started again takes the windows back from the pod (WINDOWS), and closes only the unknown ones', async () => {
    const pages: IFakePage[] = [
        { id: 'KEPT', type: 'page', url: 'https://mail.org/', title: 'Mail', windowId: 7, bounds: { left: 2560, top: 0, width: 800, height: 600 } },
        { id: 'STRAY', type: 'page', url: 'https://popup.org/', title: '', windowId: 8, bounds: { left: 100, top: 100, width: 400, height: 300 } },
        { id: 'PARK', type: 'page', url: 'about:blank', title: '', windowId: 1, bounds: { left: 0, top: 4480, width: 508, height: 147 } }
    ]
    const annotation = JSON.stringify({ w1: { targetId: 'KEPT', windowId: 7, slot: 1 }, gone: { targetId: 'NOT-THERE', windowId: 9, slot: 2 } })
    const fake = fakeBrowserCluster({ namespace: true, policy: true, pages, pods: [{ ...ready('browser-x'), metadata: { name: 'browser-x', annotations: { 'kubernetesxp/windows': annotation } } }] })
    const b = browsers(fake)
    await b.openWindow('browser-x', 'w1', 'https://ignored.org/', 800, 500)
    // its Chromium window is the one it had, on its page; the stray one closed, the parked one kept
    assert.equal(fake.devtools.filter(d => d.method === 'Target.createTarget').length, 0)
    assert.deepEqual(fake.devtools.filter(d => d.method === 'Target.closeTarget').map(d => d.params.targetId), ['STRAY'])
    assert.equal(fake.pages.find(p => p.id === 'KEPT')?.url, 'https://mail.org/')
    // a new one takes a free slot (1 is taken; 2 was the gone one's)
    await b.openWindow('browser-x', 'w2', '', 640, 400)
    assert.deepEqual([fake.pages[0].bounds.left, fake.pages[0].bounds.top], [0, 0])
    // what is written on the pod: both, and after a close, the one left
    const written = () => JSON.parse(String((fake.patches.filter(p => JSON.stringify(p.body).includes('kubernetesxp~1windows')).at(-1)!.body as { value: string }[])[0].value))
    assert.deepEqual(Object.keys(written()).sort(), ['w1', 'w2'])
    await b.closeWindow('browser-x', 'w2')
    assert.deepEqual(written(), { w1: { targetId: 'KEPT', windowId: 7, slot: 1 } })
})

test('state: the popups a window\'s page opened that no XP window has; taken as an XP window\'s (target), not offered again; gone, when its page closed it', async () => {
    const fake = fakeBrowserCluster({ namespace: true, policy: true })
    const b = browsers(fake)
    await b.openWindow('browser-x', 'mail', 'https://outlook.org/', 800, 500)
    await b.openWindow('browser-x', 'other', '', 800, 500)
    // Outlook opens a mail in a window of its own; another window's page opens one too
    fake.pages.unshift({ id: 'POP', type: 'page', url: 'https://outlook.org/m/1', title: 'A mail', windowId: 50, bounds: { left: 0, top: 4480, width: 400, height: 300 }, openerId: 'T1' })
    fake.pages.unshift({ id: 'POP2', type: 'page', url: 'https://x.org/', title: '', windowId: 51, bounds: { left: 0, top: 4480, width: 400, height: 300 }, openerId: 'T2' })
    assert.deepEqual(await b.state('browser-x', 'mail'), { url: 'https://outlook.org/', title: 'Title 1', gone: false, popups: ['POP'] })
    // the front gives it a window: the same Chromium window, placed in a free slot (no new one created)
    const created = methods(fake).filter(m => m === 'Target.createTarget').length
    await b.openWindow('browser-x', 'popup-1', '', 600, 400, 'POP')
    assert.equal(methods(fake).filter(m => m === 'Target.createTarget').length, created)
    const pop = fake.pages.find(p => p.id === 'POP')!
    assert.deepEqual([pop.bounds.left, pop.bounds.top, pop.bounds.width, pop.bounds.height], [2 * BROWSER_SLOT_WIDTH, 0, 600, 487])
    assert.deepEqual((await b.state('browser-x', 'mail')).popups, [])
    // a target another window has, or one not there, is not taken: a window is made
    await b.openWindow('browser-x', 'popup-2', '', 600, 400, 'POP')
    assert.equal(methods(fake).filter(m => m === 'Target.createTarget').length, created + 1)
    // the popup closes itself: its window is gone; an unknown window is not
    fake.pages.splice(fake.pages.indexOf(pop), 1)
    assert.deepEqual(await b.state('browser-x', 'popup-1'), { url: '', title: '', gone: true, popups: [] })
    assert.deepEqual(await b.state('browser-x', 'nope'), { url: '', title: '', gone: false, popups: [] })
})

test('rememberedWindows, updateRequest, vncTag', () => {
    assert.deepEqual(rememberedWindows(undefined), {})
    assert.deepEqual(rememberedWindows('not json'), {})
    assert.deepEqual(rememberedWindows('[1]'), {})
    assert.deepEqual(rememberedWindows(JSON.stringify({
        ok: { targetId: 'T', windowId: 3, slot: 4 }, noTarget: { windowId: 3, slot: 1 }, badSlot: { targetId: 'T', windowId: 3, slot: 9 }, notAnObject: 7
    })), { ok: { targetId: 'T', windowId: 3, slot: 4 } })
    assert.deepEqual([...updateRequest(800, 500)], [3, 1, 0, 0, 0, 0, 3, 32, 1, 244])
    assert.equal(vncTag('browser-1-mx2-1'), 'kxp-browser-1-mx2-1')
    assert.equal(vncTag('a b;"$(rm)"'), 'kxp-abrm')
})

test('connect: kept alive — every BROWSER_KEEPALIVE_MS a request for changes goes to x11vnc; none once closed', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] })
    const fake = fakeBrowserCluster({ namespace: true, policy: true })
    const b = browsers(fake)
    await b.openWindow('browser-x', 'w1', '', 640, 400)
    await b.connect('i1', 's1', 'browser-x', 'w1', () => undefined, () => undefined)
    const received: Buffer[] = []
    fake.execs.at(-1)!.stdin!.on('data', (d: Buffer) => received.push(d))
    t.mock.timers.tick(BROWSER_KEEPALIVE_MS)
    await new Promise(r => setImmediate(r))
    assert.deepEqual(received.map(r => [...r]), [[...updateRequest(640, 400)]])
    b.disconnect('s1')
    t.mock.timers.tick(BROWSER_KEEPALIVE_MS * 3)
    await new Promise(r => setImmediate(r))
    assert.equal(received.length, 1)
})

test('openWindow: the size bounded by the slot and the minimum; nine windows at most; together, each its own slot', async () => {
    const fake = fakeBrowserCluster({ namespace: true, policy: true })
    const b = browsers(fake)
    await b.openWindow('browser-x', 'w0', '', 10, 99999)
    const first = fake.pages[0].bounds
    assert.deepEqual([first.width, first.height], [BROWSER_MIN_WIDTH, BROWSER_SLOT_HEIGHT])
    await Promise.all([...Array(BROWSER_SLOTS - 1).keys()].map(i => b.openWindow('browser-x', `w${i + 1}`, '', 400, 300)))
    const corners = fake.pages.filter(p => p.id !== 'PARK').map(p => `${p.bounds.left},${p.bounds.top}`)
    assert.equal(new Set(corners).size, BROWSER_SLOTS)
    await assert.rejects(b.openWindow('browser-x', 'w9', '', 400, 300), /No more than 9 browser windows/)
})

test('openWindow: Chromium\'s bars other than thought are measured again and the window fitted once more', async () => {
    const fake = fakeBrowserCluster({ namespace: true, policy: true, bars: [4, 120] })
    const b = browsers(fake)
    await b.openWindow('browser-x', 'w1', '', 800, 500)
    assert.deepEqual([fake.pages[0].bounds.width, fake.pages[0].bounds.height], [804, 620])
    // a 2-pixel border on each side and at the bottom: the page starts 2 in, and 118 down (not 120)
    await b.connect('i1', 's1', 'browser-x', 'w1', () => undefined, () => undefined)
    assert.match(fake.execs.at(-1)!.command[2], / -clip 800x500\+2\+118 /)
})

test('connect: an x11vnc clipped to the window\'s page, by socat; its bytes out in base64, the input in; disconnect closes it; its end told once', async () => {
    const fake = fakeBrowserCluster({ namespace: true, policy: true })
    const b = browsers(fake)
    await b.openWindow('browser-x', 'w1', '', 800, 500)
    await b.openWindow('browser-x', 'w2', '', 640, 400)
    const out: string[] = []
    let closed = 0
    await b.connect('i1', 's1', 'browser-x', 'w2', v => out.push(v), () => closed++)
    const call = fake.execs.at(-1)!
    assert.deepEqual(call.command, ['socat', 'STDIO', `EXEC:x11vnc -inetd -clip 640x400+${BROWSER_SLOT_WIDTH}+87 -nopw -quiet -shared -wait 10 -defer 10 -nocursor -desktop kxp-s1`])
    call.stdout!.write(Buffer.from('RFB 003.008\n'))
    assert.deepEqual(out, [Buffer.from('RFB 003.008\n').toString('base64')])
    const received: Buffer[] = []
    call.stdin!.on('data', (d: Buffer) => received.push(d))
    assert.equal(b.input('s1', Buffer.from([1, 2, 3]).toString('base64'), 'i1'), true)
    assert.equal(b.input('s1', 'AQ==', 'another instance'), false)
    assert.equal(b.input('nope', 'AQ==', 'i1'), false)
    await new Promise(r => setImmediate(r))
    assert.deepEqual([...Buffer.concat(received)], [1, 2, 3])
    // the pod's side ends: told once
    call.onClose!()
    call.status!({ status: 'Success' } as V1Status)
    assert.equal(closed, 1)
    assert.equal(b.input('s1', 'AQ==', 'i1'), false)
    // its x11vnc ended (Kubernetes leaves running what an exec started)
    assert.deepEqual(fake.execs.at(-1)!.command, ['pkill', '-f', '-desktop kxp-s1'])
    // another, closed from here: not told as an end
    await b.connect('i1', 's2', 'browser-x', 'w1', () => undefined, () => closed++)
    const second = fake.execs.at(-1)!
    b.disconnect('s2', 'another instance')
    assert.equal(second.closed, false)
    b.disconnect('s2', 'i1')
    assert.equal(second.closed, true)
    assert.equal(closed, 1)
    assert.deepEqual(fake.execs.at(-1)!.command, ['pkill', '-f', '-desktop kxp-s2'])
    // an instance gone takes its streams
    await b.connect('i2', 's3', 'browser-x', 'w1', () => undefined, () => undefined)
    const third = fake.execs.at(-1)!
    b.disconnectInstance('i2')
    assert.equal(third.closed, true)
    await assert.rejects(b.connect('i1', 's4', 'browser-x', 'nope', () => undefined, () => undefined), /not open/)
})

test('resize: the window placed again at the size asked; an unknown window refused', async () => {
    const fake = fakeBrowserCluster({ namespace: true, policy: true })
    const b = browsers(fake)
    await b.openWindow('browser-x', 'w1', '', 800, 500)
    await b.resize('browser-x', 'w1', 1200.4, 700.6)
    assert.deepEqual([fake.pages[0].bounds.width, fake.pages[0].bounds.height], [1200, 788])
    await assert.rejects(b.resize('browser-x', 'nope', 100, 100), /not open/)
})

test('navigate, key, state: on the window\'s own page — Back and Forward by its history, Refresh by reload', async () => {
    const fake = fakeBrowserCluster({ namespace: true, policy: true })
    const b = browsers(fake)
    await b.openWindow('browser-x', 'w1', 'https://a.org/', 800, 500)
    await b.openWindow('browser-x', 'w2', 'https://b.org/', 800, 500)
    fake.devtools.length = 0
    await b.navigate('browser-x', 'w2', 'https://example.com/?q=1')
    assert.deepEqual(fake.devtools.at(-1), { path: '/devtools/page/T2', method: 'Page.navigate', params: { url: 'https://example.com/?q=1' } })
    await b.key('browser-x', 'w1', EBrowserKey.BACK)
    assert.deepEqual(fake.devtools.slice(-2).map(d => [d.path, d.method, d.params]), [
        ['/devtools/page/T1', 'Page.getNavigationHistory', {}], ['/devtools/page/T1', 'Page.navigateToHistoryEntry', { entryId: 10 }]
    ])
    await b.key('browser-x', 'w1', EBrowserKey.FORWARD)
    assert.deepEqual(fake.devtools.at(-1)!.params, { entryId: 12 })
    await b.key('browser-x', 'w1', EBrowserKey.RELOAD)
    assert.equal(fake.devtools.at(-1)!.method, 'Page.reload')
    assert.deepEqual(await b.state('browser-x', 'w2'), { url: 'https://example.com/?q=1', title: 'Title 2', gone: false, popups: [] })
    assert.deepEqual(await b.state('browser-x', 'nope'), { url: '', title: '', gone: false, popups: [] })
    await assert.rejects(b.navigate('browser-x', 'nope', 'https://x.org/'), /not open/)
    // what Chromium refuses is said
    const refusing = fakeBrowserCluster({ namespace: true, policy: true, refuse: 'Page.navigate' })
    const r = browsers(refusing)
    await r.openWindow('browser-x', 'w1', '', 800, 500)
    await assert.rejects(r.navigate('browser-x', 'w1', 'https://x.org/'), /Page.navigate refused/)
})

test('closeWindow: its Chromium window and its streams closed; the last one closed, the pod deleted', async () => {
    const fake = fakeBrowserCluster({ namespace: true, policy: true })
    const b = browsers(fake)
    await b.openWindow('browser-x', 'w1', '', 800, 500)
    await b.openWindow('browser-x', 'w2', '', 800, 500)
    await b.connect('i1', 's1', 'browser-x', 'w1', () => undefined, () => undefined)
    const stream = fake.execs.at(-1)!
    assert.equal(await b.closeWindow('browser-x', 'w1'), false)
    assert.equal(stream.closed, true)
    assert.ok(!fake.pages.some(p => p.id === 'T1'))
    assert.ok(!fake.calls.includes('delete pod browser-x'))
    // its slot is free again
    await b.openWindow('browser-x', 'w3', '', 800, 500)
    assert.deepEqual([fake.pages[0].bounds.left, fake.pages[0].bounds.top], [0, 0])
    assert.equal(await b.closeWindow('browser-x', 'w3'), false)
    assert.equal(await b.closeWindow('browser-x', 'w2'), true)
    assert.ok(fake.calls.includes('delete pod browser-x'))
})

test('close: the pod\'s streams ended and the pod deleted; one already gone is no error', async () => {
    const fake = fakeBrowserCluster({ namespace: true, policy: true })
    const b = browsers(fake)
    await b.openWindow('browser-x', 'w1', '', 800, 500)
    await b.openWindow('browser-y', 'w1', '', 800, 500)
    await b.connect('i1', 's1', 'browser-x', 'w1', () => undefined, () => undefined)
    await b.connect('i1', 's2', 'browser-y', 'w1', () => undefined, () => undefined)
    const [x, y] = fake.execs.filter(e => e.command[0] === 'socat' && e.command[2].startsWith('EXEC:'))
    await b.close('browser-x')
    assert.equal(x.closed, true)
    assert.equal(y.closed, false)
    assert.ok(fake.calls.includes('delete pod browser-x'))
    fake.cluster.coreApi.deleteNamespacedPod = async () => { throw notFound() }
    await b.close('browser-x')
    fake.cluster.coreApi.deleteNamespacedPod = async () => { throw new Error('forbidden') }
    await assert.rejects(b.close('browser-x'), /forbidden/)
    b.dispose()
})

test('sweep: the pods unused for 30 minutes go, unless someone is looking at them; no namespace, nothing to do', async () => {
    const now = Date.parse('2026-11-29T20:00:00Z')
    const at = (ms: number) => ({ 'kubernetesxp/last-used': new Date(now - ms).toISOString() })
    const fake = fakeBrowserCluster({
        namespace: true, policy: true, pods: [
            { metadata: { name: 'old', annotations: at(BROWSER_IDLE_MS + 1) } },
            { metadata: { name: 'recent', annotations: at(BROWSER_IDLE_MS - 60000) } },
            { metadata: { name: 'watched', annotations: at(BROWSER_IDLE_MS * 2) } },
            { metadata: { name: 'unmarked', creationTimestamp: new Date(now - BROWSER_IDLE_MS * 3) } }
        ]
    })
    const logs: string[] = []
    const b = browsers(fake, logs)
    await b.openWindow('watched', 'w1', '', 800, 500)
    await b.connect('i1', 's1', 'watched', 'w1', () => undefined, () => undefined)
    assert.deepEqual(await b.sweep(now), ['old', 'unmarked'])
    assert.ok(logs.some(l => l.includes('old') && l.includes('deleted')))
    const empty = fakeBrowserCluster()
    empty.cluster.coreApi.listNamespacedPod = async () => { throw notFound() }
    assert.deepEqual(await browsers(empty).sweep(now), [])
    b.dispose()
})

// ─── the channel's commands ───────────────────────────────────────────────────────────────────────

class FakeSocket {
    sent: Record<string, unknown>[] = []
    send = (data: string) => { this.sent.push(JSON.parse(data)) }
}

const key = (id: string, resources: string): AccessKey => ({ id, type: 'bearer', resources } as AccessKey)
const instanceConfig = (k: AccessKey): IInstanceConfig => ({
    channel: 'tasklist', objects: '', action: EInstanceMessageAction.START, flow: EInstanceMessageFlow.REQUEST, type: EInstanceMessageType.SIGNAL,
    instance: 'i1', accessKey: accessKeySerialize(k), scope: 'tasklist$read', view: 'cluster', namespace: '', group: '', pod: '', container: ''
} as unknown as IInstanceConfig)
const message = (command: ETasklistCommand, extra: Partial<ITasklistMessage> = {}): ITasklistMessage => ({
    action: EInstanceMessageAction.COMMAND, flow: EInstanceMessageFlow.REQUEST, type: EInstanceMessageType.DATA, channel: 'tasklist', instance: 'i1',
    msgtype: 'tasklistmessage', id: 'r1', accessKey: 'whatever the browser says', command, ...extra
})

const channelWith = async (resources: string, keyId = 'key-1') => {
    const fake = fakeBrowserCluster({ namespace: true, policy: true })
    // no metrics provider: the browser does not need it
    const channel = new TasklistChannel({ ...fake.cluster, getProvider: () => undefined } as never, {} as never)
    const ws = new FakeSocket()
    await channel.addObject(ws as unknown as WebSocket, instanceConfig(key(keyId, resources)), '*all', '*all', '*all')
    const run = async (m: ITasklistMessage) => {
        await channel.processCommand(ws as unknown as WebSocket, m)
        return ws.sent.at(-1)!
    }
    return { channel, ws, run, fake }
}

test('the Web Browser needs tasklist$browser: tasklist$read alone is denied every browser command', async () => {
    const { run, fake } = await channelWith('tasklist$read::::')
    for (const command of [ETasklistCommand.BROWSER_OPEN, ETasklistCommand.BROWSER_CONNECT, ETasklistCommand.BROWSER_NAVIGATE, ETasklistCommand.BROWSER_KEY,
        ETasklistCommand.BROWSER_STATE, ETasklistCommand.BROWSER_RESIZE, ETasklistCommand.BROWSER_CLOSE]) {
        const r = await run(message(command, { window: 'w1', stream: 's', url: 'https://a.org', width: 800, height: 600 }))
        assert.equal(r.ok, false, command)
        assert.equal(r.error, ETasklistError.ACCESS_DENIED, command)
    }
    assert.equal(fake.calls.length, 0)
    assert.equal(fake.execs.length, 0)
})

test('the browser\'s commands: the pod is the START key\'s; a window each; the screen\'s bytes pushed on the socket; bad input refused', async () => {
    const { run, ws, fake } = await channelWith('tasklist$browser::::', 'the-key-id')
    const pod = browserPodName('the-key-id')
    // a window is always said, and its size when it opens; only http and https
    assert.equal((await run(message(ETasklistCommand.BROWSER_OPEN, { width: 800, height: 600 }))).error, ETasklistError.NOT_FOUND)
    assert.equal((await run(message(ETasklistCommand.BROWSER_OPEN, { window: 'w1' }))).ok, false)
    assert.equal((await run(message(ETasklistCommand.BROWSER_OPEN, { window: 'w1', width: 800, height: 600, url: 'file:///etc/passwd' }))).ok, false)
    assert.equal((await run(message(ETasklistCommand.BROWSER_OPEN, { window: 'w1', width: 800, height: 600, url: 'https://example.com' }))).ok, true)
    assert.ok(fake.calls.includes(`create pod ${pod}`))
    assert.deepEqual(fake.devtools.find(d => d.method === 'Target.createTarget')?.params, { url: 'https://example.com/', newWindow: true })
    // the stream: its answer, then what the pod sends, unasked
    const r = await run(message(ETasklistCommand.BROWSER_CONNECT, { window: 'w1', stream: 's1' }))
    assert.deepEqual([r.ok, r.stream], [true, 's1'])
    const vnc = fake.execs.at(-1)!
    assert.equal(vnc.pod, pod)
    vnc.stdout!.write(Buffer.from('RFB'))
    assert.deepEqual(ws.sent.at(-1), { ...ws.sent.at(-1), command: ETasklistCommand.BROWSER_DATA, id: '', stream: 's1', vnc: Buffer.from('RFB').toString('base64') })
    assert.equal((await run(message(ETasklistCommand.BROWSER_INPUT, { stream: 's1', vnc: 'AQ==' }))).ok, true)
    assert.equal((await run(message(ETasklistCommand.BROWSER_INPUT, { stream: 'nope', vnc: 'AQ==' }))).error, ETasklistError.NOT_FOUND)
    vnc.onClose!()
    assert.equal(ws.sent.at(-1)!.command, ETasklistCommand.BROWSER_CLOSED)
    assert.equal((await run(message(ETasklistCommand.BROWSER_CONNECT, { window: 'w1' }))).error, ETasklistError.NOT_FOUND)
    // navigation, only http and https
    const bad = await run(message(ETasklistCommand.BROWSER_NAVIGATE, { window: 'w1', url: 'file:///etc/passwd' }))
    assert.deepEqual([bad.ok, bad.error], [false, ETasklistError.FAILED])
    assert.equal((await run(message(ETasklistCommand.BROWSER_NAVIGATE, { window: 'w1', url: 'https://example.org' }))).ok, true)
    assert.deepEqual(fake.devtools.at(-1)!.params, { url: 'https://example.org/' })
    assert.equal((await run(message(ETasklistCommand.BROWSER_KEY, { window: 'w1', browserKey: 'rm -rf' as EBrowserKey }))).ok, false)
    assert.equal((await run(message(ETasklistCommand.BROWSER_KEY, { window: 'w1', browserKey: EBrowserKey.RELOAD }))).ok, true)
    assert.equal((await run(message(ETasklistCommand.BROWSER_RESIZE, { window: 'w1' }))).ok, false)
    assert.equal((await run(message(ETasklistCommand.BROWSER_RESIZE, { window: 'w1', width: 900, height: 600 }))).ok, true)
    const state = await run(message(ETasklistCommand.BROWSER_STATE, { window: 'w1' }))
    assert.deepEqual([state.url, state.title, state.gone, state.popups], ['https://example.org/', 'Title 1', false, []])
    assert.equal((await run(message(ETasklistCommand.BROWSER_DISCONNECT, { stream: 's1' }))).ok, true)
    // the last window closed: the pod goes
    const closed = await run(message(ETasklistCommand.BROWSER_CLOSE, { window: 'w1' }))
    assert.deepEqual([closed.ok, closed.detail], [true, 'The browser pod was deleted.'])
    assert.ok(fake.calls.includes(`delete pod ${pod}`))
})

test('an instance stopped closes its browser streams', async () => {
    const { channel, run, fake, ws } = await channelWith('tasklist$browser::::')
    await run(message(ETasklistCommand.BROWSER_OPEN, { window: 'w1', width: 800, height: 600 }))
    await run(message(ETasklistCommand.BROWSER_CONNECT, { window: 'w1', stream: 's1' }))
    const vnc = fake.execs.at(-1)!
    channel.removeInstance(ws as unknown as WebSocket, 'i1')
    assert.equal(vnc.closed, true)
    channel.cleanup()
})
