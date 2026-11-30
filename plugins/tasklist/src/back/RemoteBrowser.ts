import { createHash, randomBytes } from 'crypto'
import { PassThrough, Writable } from 'stream'
import type { V1NetworkPolicy, V1Pod } from '@kubernetes/client-node'
import { EBrowserKey } from '../common/TasklistTypes'
import type { ITasklistClusterInfo } from './index'

/*
    The remote Web Browser (D33): one pod per key, with one Chromium on a big virtual display. Each XP window (the Web
    Browser's, each PWA's) is a Chromium window of its own, placed in a slot of a 3x3 grid, and sees only its own: its
    VNC is an x11vnc clipped to that window's page. The PWAs share Chromium, and with it their logins.

    Nothing reaches the pod through the network: the VNC streams, the windows and the navigation (Chromium's
    DevTools) all go by exec, through the Kubernetes API — so it works the same with Kwirth in the cluster or out of
    it. Closing the last window deletes the pod; one left behind (the tab closed, Kwirth left) is deleted after
    BROWSER_IDLE_MS without use.
*/
export const BROWSER_NAMESPACE = 'kubernetesxp-browsers'
// on Docker Hub, under the jfvilas@outlook.com account (its namespace is jfvilasoutlook)
export const BROWSER_IMAGE = 'jfvilasoutlook/kubernetesxp-browser:0.2.2'
export const BROWSER_CONTAINER = 'browser'
// the slots the windows are placed in (the image's display: 3x3 of them, and a strip below for Chromium's own window)
export const BROWSER_SLOT_WIDTH = 2560
export const BROWSER_SLOT_HEIGHT = 1440
export const BROWSER_SLOT_COLUMNS = 3
export const BROWSER_SLOTS = 9
/*
    Chromium's own first window is parked below the slots (the image's PARKING_TOP). A window placed in a slot starts at
    its top, so one that starts below the middle of the last row of slots is the parked one — wherever the window manager
    has nudged it to keep it on the screen.
*/
export const BROWSER_PARKED_BELOW = (BROWSER_SLOTS / BROWSER_SLOT_COLUMNS - 0.5) * BROWSER_SLOT_HEIGHT
// a window's page: what it may be asked to be (it has to fit its slot, with Chromium's bars above it)
export const BROWSER_MIN_WIDTH = 320
export const BROWSER_MIN_HEIGHT = 200
export const BROWSER_IDLE_MS = 30 * 60 * 1000              // deleted after 30 minutes unused (closing its last window deletes it at once)
export const BROWSER_SWEEP_MS = 5 * 60 * 1000              // how often the idle ones are looked for
export const BROWSER_TOUCH_MS = 5 * 60 * 1000              // how often a pod being looked at is marked as in use
export const BROWSER_READY_WAIT_MS = 120000                // a new pod: the image may have to be pulled
export const BROWSER_POLL_MS = 1000
export const BROWSER_EXEC_TIMEOUT_MS = 15000
export const BROWSER_KEEPALIVE_MS = 25000                   // a screen with no traffic is asked for changes this often
const APP_LABEL = 'app.kubernetes.io/name'
const APP = 'kubernetesxp-browser'
const LAST_USED = 'kubernetesxp/last-used'
// the pod's windows: which Chromium window (and slot) is each XP window's, for a back that starts again
const WINDOWS = 'kubernetesxp/windows'
const POLICY = 'kubernetesxp-browser'
const DEVTOOLS = 'http://127.0.0.1:9222'

// The pod's name: the key's id, hashed (a name the user cannot pick, and that says nothing of the key)
export const browserPodName = (ownerId: string): string => `browser-${createHash('sha256').update(ownerId).digest('hex').slice(0, 20)}`

// What the browser may load: an absolute http or https address, as a URL writes it; anything else, undefined.
export const browserUrl = (url: string | undefined): string | undefined => {
    try {
        const parsed = new URL(url ?? '')
        return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : undefined
    }
    catch { return undefined }
}

// A slot's top left corner on the display
export const slotOrigin = (slot: number): { x: number; y: number } => ({
    x: (slot % BROWSER_SLOT_COLUMNS) * BROWSER_SLOT_WIDTH,
    y: Math.floor(slot / BROWSER_SLOT_COLUMNS) * BROWSER_SLOT_HEIGHT
})

/*
    What a browser pod may take. Heavy web applications (Teams, Outlook) in a few windows went past 2.5 GiB and the
    pod was killed (OOM), every window with it: room for them, as a ceiling — it takes only what it uses.
*/
export const BROWSER_RESOURCES = { requests: { cpu: '250m', memory: '512Mi' }, limits: { cpu: '4', memory: '6Gi' } }

export const browserPod = (name: string, image: string, now: Date): V1Pod => ({
    apiVersion: 'v1',
    kind: 'Pod',
    metadata: { name, namespace: BROWSER_NAMESPACE, labels: { [APP_LABEL]: APP }, annotations: { [LAST_USED]: now.toISOString() } },
    spec: {
        automountServiceAccountToken: false,
        enableServiceLinks: false,
        securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } },
        containers: [{
            name: BROWSER_CONTAINER,
            image,
            imagePullPolicy: 'IfNotPresent',
            securityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] } },
            resources: BROWSER_RESOURCES,
            // ready once Chromium answers on its DevTools endpoint
            readinessProbe: { exec: { command: ['curl', '-sf', `${DEVTOOLS}/json/version`] }, initialDelaySeconds: 2, periodSeconds: 2 }
        }]
    }
})

/*
    Out to the internet only: nothing comes in (exec does not go through the network), and nothing goes to the
    cluster's or the private networks, but for the cluster's DNS.
*/
export const browserPolicy = (): V1NetworkPolicy => ({
    apiVersion: 'networking.k8s.io/v1',
    kind: 'NetworkPolicy',
    metadata: { name: POLICY, namespace: BROWSER_NAMESPACE },
    spec: {
        podSelector: { matchLabels: { [APP_LABEL]: APP } },
        policyTypes: ['Ingress', 'Egress'],
        ingress: [],
        egress: [
            { to: [{ ipBlock: { cidr: '0.0.0.0/0', except: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '100.64.0.0/10'] } }] },
            {
                to: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'kube-system' } }, podSelector: { matchLabels: { 'k8s-app': 'kube-dns' } } }],
                ports: [{ protocol: 'UDP', port: 53 }, { protocol: 'TCP', port: 53 }]
            }
        ]
    }
})

// A WebSocket text frame from a client: final, masked (RFC 6455 §5.2)
export const devtoolsFrame = (text: string): Buffer => {
    const payload = Buffer.from(text)
    const length = payload.length
    const header = length < 126 ? Buffer.from([0x81, 0x80 | length])
        : length < 65536 ? Buffer.from([0x81, 0x80 | 126, length >> 8, length & 0xff])
        : Buffer.concat([Buffer.from([0x81, 0x80 | 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(length)); return b })()])
    const mask = randomBytes(4)
    const masked = Buffer.from(payload.map((byte, i) => byte ^ mask[i % 4]))
    return Buffer.concat([header, mask, masked])
}

// The first whole frame from the server (unmasked): its size, and its text when it is a text frame; none yet, undefined.
export const devtoolsFrameOf = (data: Buffer): { size: number; text?: string } | undefined => {
    if (data.length < 2) return undefined
    let length = data[1] & 0x7f
    let offset = 2
    if (length === 126) {
        if (data.length < 4) return undefined
        length = data.readUInt16BE(2)
        offset = 4
    }
    else if (length === 127) {
        if (data.length < 10) return undefined
        length = Number(data.readBigUInt64BE(2))
        offset = 10
    }
    if (data.length < offset + length) return undefined
    const text = (data[0] & 0x0f) === 1 ? data.subarray(offset, offset + length).toString() : undefined
    return { size: offset + length, text }
}

// A VNC FramebufferUpdateRequest, incremental, for the whole screen (RFC 6143 §7.5.3)
export const updateRequest = (width: number, height: number): Buffer => {
    const message = Buffer.alloc(10)
    message[0] = 3
    message[1] = 1
    message.writeUInt16BE(width, 6)
    message.writeUInt16BE(height, 8)
    return message
}

// The windows written on a pod, as read back: only well-formed entries (a window id, a target, a window, a slot)
export const rememberedWindows = (value: string | undefined): Record<string, Pick<IBrowserSlot, 'targetId' | 'windowId' | 'slot'>> => {
    let parsed: unknown
    try { parsed = JSON.parse(value ?? '{}') }
    catch { return {} }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed as Record<string, Partial<IBrowserSlot>>).filter(([, s]) =>
        s && typeof s.targetId === 'string' && typeof s.windowId === 'number' && Number.isInteger(s.slot) && (s.slot as number) >= 0 && (s.slot as number) < BROWSER_SLOTS)
        .map(([w, s]) => [w, { targetId: s.targetId as string, windowId: s.windowId as number, slot: s.slot as number }]))
}

// A stream's x11vnc's name (-desktop): what pkill finds it by. Letters, digits and dashes only.
export const vncTag = (streamId: string): string => `kxp-${streamId.replace(/[^A-Za-z0-9-]/g, '').slice(0, 60)}`

const isNotFound = (err: unknown): boolean => (err as { code?: number })?.code === 404
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

// One VNC stream open: whose instance it belongs to, the pod and the window it shows, and how to write to it and close it.
interface IBrowserStream {
    instanceId: string
    pod: string
    window: string
    stdin: PassThrough
    close: () => void
}

// An XP window's Chromium window: its tab, its window, its slot, and where its page is on the display.
interface IBrowserSlot {
    targetId: string
    windowId: number
    slot: number
    page: { x: number; y: number; width: number; height: number }
    chrome?: { x: number; y: number }          // Chromium's bars and borders, as last measured (outer less inner)
}

export class RemoteBrowsers {
    private streams = new Map<string, IBrowserStream>()
    // by pod, by XP window
    private windows = new Map<string, Map<string, IBrowserSlot>>()
    private timers: ReturnType<typeof setInterval>[] = []
    // what changes a pod or its windows, one at a time per pod: windows opened together would make it twice, or share a slot
    private queues = new Map<string, Promise<unknown>>()

    private serialised = <T,>(pod: string, work: () => Promise<T>): Promise<T> => {
        const previous = this.queues.get(pod) ?? Promise.resolve()
        const next = previous.catch(() => undefined).then(work)
        this.queues.set(pod, next)
        void next.catch(() => undefined).finally(() => { if (this.queues.get(pod) === next) this.queues.delete(pod) })
        return next
    }

    constructor(private readonly cluster: Pick<ITasklistClusterInfo, 'coreApi' | 'networkApi' | 'execApi'>,
        private readonly log: (message: string) => void, private readonly image: string = BROWSER_IMAGE) {}

    // The sweeper of idle pods, and the marking of the ones in use.
    start = (): void => {
        if (this.timers.length > 0) return
        const sweep = () => void this.sweep().catch(err => this.log(`Browser sweep failed: ${String(err)}`))
        // at once too: a back started again (or reloaded) does not wait a whole period for what was left behind
        sweep()
        this.timers.push(setInterval(sweep, BROWSER_SWEEP_MS))
        this.timers.push(setInterval(() => void this.touchInUse(), BROWSER_TOUCH_MS))
    }

    dispose = (): void => {
        for (const t of this.timers) clearInterval(t)
        this.timers = []
        for (const id of [...this.streams.keys()]) this.disconnect(id)
    }

    // The user's pod, made if it is not there (or is dead, or of another image), and waited for until Chromium answers.
    open = (ownerId: string): Promise<string> => this.serialised(browserPodName(ownerId), () => this.openPod(ownerId))

    private openPod = async (ownerId: string): Promise<string> => {
        await this.ensureNamespace()
        await this.ensurePolicy()
        const name = browserPodName(ownerId)
        let pod = await this.readPod(name)
        // one made from another image, or with other room (a KubernetesXP before this one), is made again
        const container = pod?.spec?.containers?.[0]
        const stale = container?.image !== this.image || container?.resources?.limits?.memory !== BROWSER_RESOURCES.limits.memory
        if (pod && (stale || pod.metadata?.deletionTimestamp || pod.status?.phase === 'Failed' || pod.status?.phase === 'Succeeded')) {
            await this.cluster.coreApi.deleteNamespacedPod({ name, namespace: BROWSER_NAMESPACE }).catch(() => { /* already going */ })
            await this.waitFor(name, p => !p, BROWSER_READY_WAIT_MS)
            this.windows.delete(name)
            pod = undefined
        }
        if (!pod) {
            await this.cluster.coreApi.createNamespacedPod({ namespace: BROWSER_NAMESPACE, body: browserPod(name, this.image, new Date()) })
            this.windows.delete(name)
            this.log(`Browser pod ${BROWSER_NAMESPACE}/${name} created`)
        }
        const ready = await this.waitFor(name, p => !!p?.status?.conditions?.some(c => c.type === 'Ready' && c.status === 'True'), BROWSER_READY_WAIT_MS)
        if (!ready) throw new Error('The browser did not start in time.')
        await this.touch(name)
        return name
    }

    /*
        An XP window's Chromium window, its page the size asked: the one it has, while its tab lives (a tab of Kwirth
        left and come back to), or a new one on the address, in a free slot. Nine at most.
    */
    openWindow = (pod: string, window: string, url: string, width: number, height: number, target?: string): Promise<void> =>
        this.serialised(pod, () => this.openPodWindow(pod, window, url, width, height, target))

    /*
        target: a Chromium window a page opened (a popup, see state), taken as this XP window's instead of a new one — when
        it is still there and no other XP window has it.
    */
    private openPodWindow = async (pod: string, window: string, url: string, width: number, height: number, target?: string): Promise<void> => {
        const windows = await this.windowsOf(pod)
        const known = windows.get(window)
        const pages = await this.pages(pod)
        if (known && pages.some(p => p.id === known.targetId)) {
            await this.place(pod, known, width, height)
            return
        }
        if (known) windows.delete(window)
        const used = new Set([...windows.values()].map(w => w.slot))
        const slot = [...Array(BROWSER_SLOTS).keys()].find(s => !used.has(s))
        if (slot === undefined) throw new Error(`No more than ${BROWSER_SLOTS} browser windows can be open at once.`)
        const taken = new Set([...windows.values()].map(w => w.targetId))
        const adopted = target && pages.some(p => p.id === target) && !taken.has(target) ? target : undefined
        const targetId = adopted
            ?? (await this.devtools(pod, await this.browserPath(pod), 'Target.createTarget', { url: url || 'about:blank', newWindow: true }) as { targetId: string }).targetId
        const created = { targetId }
        const found = await this.devtools(pod, await this.browserPath(pod), 'Browser.getWindowForTarget', { targetId: created.targetId }) as { windowId: number }
        const opened: IBrowserSlot = { targetId: created.targetId, windowId: found.windowId, slot, page: { ...slotOrigin(slot), width: 0, height: 0 } }
        windows.set(window, opened)
        await this.place(pod, opened, width, height)
        await this.remember(pod, windows)
    }

    // The window's page made the size asked (bounded by its slot): Chromium lays the page out again for it.
    resize = (pod: string, window: string, width: number, height: number): Promise<void> => this.serialised(pod, async () => {
        const known = (await this.windowsOf(pod)).get(window)
        if (!known) throw new Error('The browser window is not open.')
        await this.place(pod, known, width, height)
    })

    /*
        The XP window closed: its Chromium window too, and its streams. The last one closed, the pod is deleted (nothing
        is kept between uses). True when the pod went.
    */
    closeWindow = (pod: string, window: string): Promise<boolean> => this.serialised(pod, () => this.closePodWindow(pod, window))

    private closePodWindow = async (pod: string, window: string): Promise<boolean> => {
        const windows = await this.windowsOf(pod)
        const known = windows.get(window)
        for (const [id, s] of [...this.streams.entries()]) if (s.pod === pod && s.window === window) this.disconnect(id)
        windows.delete(window)
        if (known) {
            await this.devtools(pod, await this.browserPath(pod), 'Target.closeTarget', { targetId: known.targetId }).catch(() => { /* already closed */ })
        }
        if (windows.size > 0) {
            await this.remember(pod, windows)
            return false
        }
        await this.close(pod)
        return true
    }

    // The pod deleted, now: its streams ended.
    close = async (pod: string): Promise<void> => {
        for (const [id, s] of [...this.streams.entries()]) if (s.pod === pod) this.disconnect(id)
        this.windows.delete(pod)
        await this.cluster.coreApi.deleteNamespacedPod({ name: pod, namespace: BROWSER_NAMESPACE }).catch(err => {
            if (!isNotFound(err)) throw err
        })
        this.log(`Browser pod ${BROWSER_NAMESPACE}/${pod} deleted: closed by its user`)
    }

    // A window's screen: an x11vnc clipped to its page, by exec; what comes from it goes to onData, in base64.
    connect = async (instanceId: string, streamId: string, pod: string, window: string, onData: (vnc: string) => void, onClosed: () => void): Promise<void> => {
        const known = (await this.windowsOf(pod)).get(window)
        if (!known) throw new Error('The browser window is not open.')
        this.disconnect(streamId)
        const { x, y, width, height } = known.page
        const stdin = new PassThrough()
        const stdout = new Writable({ write: (chunk: Buffer, _encoding, done) => { onData(Buffer.from(chunk).toString('base64')); done() } })
        /*
            Kept alive: with the page still, nothing goes either way, and a connection with no traffic is cut on the way
            (a load balancer in front of the Kubernetes API, after some minutes). Every BROWSER_KEEPALIVE_MS, a request for
            what changed — a message noVNC itself sends, whole, between its own (each of its writes is whole messages too).
        */
        const keepalive = setInterval(() => stdin.write(updateRequest(width, height)), BROWSER_KEEPALIVE_MS)
        // it does not hold the process (a back stopping, a test ending) by itself
        keepalive.unref?.()
        // its x11vnc, named so that it can be ended: Kubernetes does not end what an exec started when it closes
        const tag = vncTag(streamId)
        let closed = false
        const finish = () => {
            clearInterval(keepalive)
            void this.run(pod, ['pkill', '-f', `-desktop ${tag}`]).catch(() => { /* gone already */ })
        }
        const ended = () => {
            if (closed) return
            closed = true
            finish()
            this.streams.delete(streamId)
            onClosed()
        }
        // x11vnc -inetd talks on its descriptor 0 both ways: socat gives it a socket (DISPLAY comes from the image)
        /*
            No remote cursor (-nocursor): noVNC and x11vnc disagree on the cursor shape updates, and noVNC, reading one
            wrong, waited for bytes that never came — the screen froze (often a few keys into typing, when Chromium hides
            the pointer) until a reconnection. The window shows the viewer's own pointer instead (the CSS). The waits
            between updates short, so typing shows as it is typed.
        */
        const vnc = `EXEC:x11vnc -inetd -clip ${width}x${height}+${x}+${y} -nopw -quiet -shared -wait 10 -defer 10 -nocursor -desktop ${tag}`
        const ws = await this.cluster.execApi.exec(BROWSER_NAMESPACE, pod, BROWSER_CONTAINER, ['socat', 'STDIO', vnc], stdout, null, stdin, false, ended)
        ws.on('close', ended)
        this.streams.set(streamId, { instanceId, pod, window, stdin, close: () => { closed = true; finish(); stdin.end(); ws.close() } })
        await this.touch(pod)
    }

    // Bytes for the pod's VNC; false when the stream is not (or no longer) open.
    input = (streamId: string, vnc: string, instanceId: string): boolean => {
        const stream = this.streams.get(streamId)
        if (!stream || stream.instanceId !== instanceId) return false
        stream.stdin.write(Buffer.from(vnc, 'base64'))
        return true
    }

    disconnect = (streamId: string, instanceId?: string): void => {
        const stream = this.streams.get(streamId)
        if (!stream || (instanceId && stream.instanceId !== instanceId)) return
        this.streams.delete(streamId)
        stream.close()
    }

    // An instance gone (its tab closed): its streams with it.
    disconnectInstance = (instanceId: string): void => {
        for (const [id, s] of [...this.streams.entries()]) if (s.instanceId === instanceId) this.disconnect(id)
    }

    // An address loaded in the window's page, as typed in its address bar: Back comes back to what it showed.
    navigate = async (pod: string, window: string, url: string): Promise<void> => {
        await this.devtools(pod, await this.pagePath(pod, window), 'Page.navigate', { url })
        await this.touch(pod)
    }

    /*
        The window's Chromium window to the front, with the keyboard. There is no window manager on the display: the
        keyboard stays with the window that took it last (the one opened last), whichever is clicked; the XP window in
        front asks for it.
    */
    focus = async (pod: string, window: string): Promise<void> => {
        await this.devtools(pod, await this.pagePath(pod, window), 'Page.bringToFront', {})
    }

    // Back and Forward walk the page's own history; Refresh loads it again.
    key = async (pod: string, window: string, key: EBrowserKey): Promise<void> => {
        const path = await this.pagePath(pod, window)
        if (key === EBrowserKey.RELOAD) {
            await this.devtools(pod, path, 'Page.reload', {})
            return
        }
        const history = await this.devtools(pod, path, 'Page.getNavigationHistory', {}) as { currentIndex: number; entries: { id: number }[] }
        const entry = history.entries[history.currentIndex + (key === EBrowserKey.BACK ? -1 : 1)]
        if (entry) await this.devtools(pod, path, 'Page.navigateToHistoryEntry', { entryId: entry.id })
    }

    // The page the window shows: its address and title.
    /*
        The page the window shows (its address and title); gone, when its Chromium window is no longer there (the page
        closed itself); and the popups: the windows its page opened (window.open: Outlook opens a mail so) that no XP window
        has yet — for the front to give each a window of its own.
    */
    state = async (pod: string, window: string): Promise<{ url: string; title: string; gone: boolean; popups: string[] }> => {
        const windows = await this.windowsOf(pod)
        const known = windows.get(window)
        const page = (await this.pages(pod)).find(p => p.id === known?.targetId)
        if (!known || !page) return { url: '', title: '', gone: !!known, popups: [] }
        const targets = await this.devtools(pod, await this.browserPath(pod), 'Target.getTargets', {}) as { targetInfos?: { targetId: string; type: string; openerId?: string }[] }
        const taken = new Set([...windows.values()].map(w => w.targetId))
        const popups = (targets.targetInfos ?? []).filter(t => t.type === 'page' && t.openerId === known.targetId && !taken.has(t.targetId)).map(t => t.targetId)
        return { url: page.url, title: page.title, gone: false, popups }
    }

    // The pods unused for BROWSER_IDLE_MS, and not being looked at, deleted.
    sweep = async (now: number = Date.now()): Promise<string[]> => {
        const pods = await this.cluster.coreApi.listNamespacedPod({ namespace: BROWSER_NAMESPACE, labelSelector: `${APP_LABEL}=${APP}` }).catch(err => {
            if (isNotFound(err)) return { items: [] as V1Pod[] }
            throw err
        })
        const inUse = new Set([...this.streams.values()].map(s => s.pod))
        const deleted: string[] = []
        for (const pod of pods.items) {
            const name = pod.metadata?.name ?? ''
            const lastUsed = Date.parse(pod.metadata?.annotations?.[LAST_USED] ?? '') || Date.parse(String(pod.metadata?.creationTimestamp ?? '')) || now
            if (!name || inUse.has(name) || now - lastUsed < BROWSER_IDLE_MS) continue
            await this.cluster.coreApi.deleteNamespacedPod({ name, namespace: BROWSER_NAMESPACE }).catch(() => { /* already gone */ })
            this.windows.delete(name)
            this.log(`Browser pod ${BROWSER_NAMESPACE}/${name} deleted: unused since ${new Date(lastUsed).toISOString()}`)
            deleted.push(name)
        }
        return deleted
    }

    // ─── the windows ──────────────────────────────────────────────────────────────────────────────

    /*
        The pod's windows, as this back knows them. The first time (a back that started again, a pod it has not seen),
        they are taken back from the pod itself (its WINDOWS annotation, written at every open and close), those whose
        Chromium window is still there: a back that starts again does not take the user's pages away. Whatever other
        windows Chromium has (but its own parked one) are closed: nobody knows them, and they would take slots.
    */
    private windowsOf = async (pod: string): Promise<Map<string, IBrowserSlot>> => {
        let windows = this.windows.get(pod)
        if (windows) return windows
        windows = new Map()
        this.windows.set(pod, windows)
        const pages = await this.pages(pod)
        const remembered = rememberedWindows((await this.readPod(pod))?.metadata?.annotations?.[WINDOWS])
        for (const [window, slot] of Object.entries(remembered)) {
            if (pages.some(p => p.id === slot.targetId)) windows.set(window, { ...slot, page: { ...slotOrigin(slot.slot), width: 0, height: 0 } })
        }
        const kept = new Set([...windows.values()].map(w => w.targetId))
        const browser = await this.browserPath(pod)
        for (const page of pages) {
            if (kept.has(page.id)) continue
            const found = await this.devtools(pod, browser, 'Browser.getWindowForTarget', { targetId: page.id }).catch(() => undefined) as { bounds?: { top?: number } } | undefined
            if ((found?.bounds?.top ?? 0) >= BROWSER_PARKED_BELOW) continue
            await this.devtools(pod, browser, 'Target.closeTarget', { targetId: page.id }).catch(() => { /* already closed */ })
        }
        return windows
    }

    // The pod's windows written on the pod, for a back that starts again (see windowsOf).
    private remember = async (pod: string, windows: Map<string, IBrowserSlot>): Promise<void> => {
        const value = JSON.stringify(Object.fromEntries([...windows.entries()].map(([w, s]) => [w, { targetId: s.targetId, windowId: s.windowId, slot: s.slot }])))
        await this.cluster.coreApi.patchNamespacedPod({
            name: pod, namespace: BROWSER_NAMESPACE,
            body: [{ op: 'add', path: `/metadata/annotations/${WINDOWS.replace('/', '~1')}`, value }]
        }).catch(err => this.log(`Cannot write the windows of browser pod ${pod}: ${String(err)}`))
    }

    /*
        The window placed in its slot with its page the size asked (bounded by the slot): its outer size is the page's
        plus Chromium's bars, which are measured from the page itself (outer less inner).
    */
    private place = async (pod: string, known: IBrowserSlot, width: number, height: number): Promise<void> => {
        const browser = await this.browserPath(pod)
        const origin = slotOrigin(known.slot)
        const setBounds = (w: number, h: number) => this.devtools(pod, browser, 'Browser.setWindowBounds',
            { windowId: known.windowId, bounds: { left: origin.x, top: origin.y, width: w, height: h, windowState: 'normal' } })
        const bars = async () => {
            const measured = await this.devtools(pod, `/devtools/page/${known.targetId}`, 'Runtime.evaluate',
                { expression: 'JSON.stringify([outerWidth - innerWidth, outerHeight - innerHeight])', returnByValue: true }) as { result?: { value?: string } }
            const [x, y] = JSON.parse(measured.result?.value ?? '[0,0]') as number[]
            return { x: Math.max(0, x), y: Math.max(0, y) }
        }
        let chrome = known.chrome ?? await bars()
        const fit = (c: { x: number; y: number }) => ({
            w: Math.round(Math.min(Math.max(width, BROWSER_MIN_WIDTH), BROWSER_SLOT_WIDTH - c.x)),
            h: Math.round(Math.min(Math.max(height, BROWSER_MIN_HEIGHT), BROWSER_SLOT_HEIGHT - c.y))
        })
        let size = fit(chrome)
        await setBounds(size.w + chrome.x, size.h + chrome.y)
        // Chromium's bars, as they are at this size: when they are not what was thought, once more
        const measured = await bars()
        if (measured.x !== chrome.x || measured.y !== chrome.y) {
            chrome = measured
            size = fit(chrome)
            await setBounds(size.w + chrome.x, size.h + chrome.y)
        }
        /*
            Where the page is: with the window manager, Chromium draws a thin border on the sides and the bottom (as wide
            on each), so of the height it takes, the bottom border is not above the page.
        */
        const border = Math.floor(chrome.x / 2)
        known.chrome = chrome
        known.page = { x: origin.x + border, y: origin.y + chrome.y - border, width: size.w, height: size.h }
    }

    private pagePath = async (pod: string, window: string): Promise<string> => {
        const known = (await this.windowsOf(pod)).get(window)
        if (!known) throw new Error('The browser window is not open.')
        return `/devtools/page/${known.targetId}`
    }

    // Chromium's own DevTools endpoint (the windows'), as it says it is
    private browserPath = async (pod: string): Promise<string> => {
        const version = JSON.parse(await this.run(pod, ['curl', '-sf', `${DEVTOOLS}/json/version`])) as { webSocketDebuggerUrl?: string }
        const path = new URL(version.webSocketDebuggerUrl ?? 'ws://x/devtools/browser').pathname
        return path
    }

    // ─── the pod ──────────────────────────────────────────────────────────────────────────────────

    private pages = async (pod: string): Promise<{ id: string; url: string; title: string }[]> => {
        const list = JSON.parse(await this.run(pod, ['curl', '-sf', `${DEVTOOLS}/json/list`])) as { id: string; type: string; url: string; title: string }[]
        return list.filter(t => t.type === 'page')
    }

    private touch = async (pod: string): Promise<void> => {
        await this.cluster.coreApi.patchNamespacedPod({
            name: pod, namespace: BROWSER_NAMESPACE,
            body: [{ op: 'add', path: `/metadata/annotations/${LAST_USED.replace('/', '~1')}`, value: new Date().toISOString() }]
        }).catch(err => this.log(`Cannot mark browser pod ${pod} as used: ${String(err)}`))
    }

    private touchInUse = async (): Promise<void> => {
        for (const pod of new Set([...this.streams.values()].map(s => s.pod))) await this.touch(pod)
    }

    // A command in the pod, its output back; it fails when the command does, or takes too long.
    private run = (pod: string, command: string[]): Promise<string> => new Promise((resolve, reject) => {
        const chunks: Buffer[] = []
        const stdout = new Writable({ write: (chunk: Buffer, _encoding, done) => { chunks.push(Buffer.from(chunk)); done() } })
        const timer = setTimeout(() => reject(new Error(`'${command[0]}' took too long`)), BROWSER_EXEC_TIMEOUT_MS)
        this.cluster.execApi.exec(BROWSER_NAMESPACE, pod, BROWSER_CONTAINER, command, stdout, null, null, false, status => {
            clearTimeout(timer)
            if (status.status === 'Success') resolve(Buffer.concat(chunks).toString('utf8'))
            else reject(new Error(status.message || `'${command[0]}' failed`))
        }).catch(err => { clearTimeout(timer); reject(err) })
    })

    /*
        One DevTools command, on a page or on the browser (path: its WebSocket's), and its result. The image has no
        WebSocket client, so the back speaks the protocol itself over a socat to the DevTools port, by exec: the
        upgrade, one masked text frame with the command, and the frames back until the one answering it.
    */
    private devtools = (pod: string, path: string, method: string, params: Record<string, unknown>): Promise<unknown> => new Promise((resolve, reject) => {
        const stdin = new PassThrough()
        let socket: { close: () => void } | undefined
        let received = Buffer.alloc(0)
        let upgraded = false
        let done = false
        const finish = (error?: Error, result?: unknown) => {
            if (done) return
            done = true
            clearTimeout(timer)
            stdin.end()
            socket?.close()
            if (error) reject(error)
            else resolve(result)
        }
        const timer = setTimeout(() => finish(new Error(`Chromium did not answer ${method}`)), BROWSER_EXEC_TIMEOUT_MS)
        const read = () => {
            if (!upgraded) {
                const end = received.indexOf('\r\n\r\n')
                if (end < 0) return
                if (!received.subarray(0, end).toString().startsWith('HTTP/1.1 101')) { finish(new Error('Chromium refused its DevTools connection')); return }
                upgraded = true
                received = received.subarray(end + 4)
                stdin.write(devtoolsFrame(JSON.stringify({ id: 1, method, params })))
            }
            for (let frame = devtoolsFrameOf(received); frame; frame = devtoolsFrameOf(received)) {
                received = received.subarray(frame.size)
                if (frame.text === undefined) continue
                const message = JSON.parse(frame.text) as { id?: number; result?: unknown; error?: { message?: string } }
                if (message.id !== 1) continue
                if (message.error) finish(new Error(message.error.message ?? `${method} failed`))
                else finish(undefined, message.result)
                return
            }
        }
        const stdout = new Writable({ write: (chunk: Buffer, _encoding, next) => { received = Buffer.concat([received, Buffer.from(chunk)]); read(); next() } })
        this.cluster.execApi.exec(BROWSER_NAMESPACE, pod, BROWSER_CONTAINER, ['socat', 'STDIO', 'TCP:127.0.0.1:9222'], stdout, null, stdin, false,
            () => finish(new Error(`Chromium closed its DevTools connection before answering ${method}`)))
            .then(ws => {
                socket = ws
                if (done) ws.close()
            })
            .catch(err => finish(err instanceof Error ? err : new Error(String(err))))
        stdin.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:9222\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
            `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`)
    })

    private readPod = async (name: string): Promise<V1Pod | undefined> => {
        try { return await this.cluster.coreApi.readNamespacedPod({ name, namespace: BROWSER_NAMESPACE }) }
        catch (err) {
            if (isNotFound(err)) return undefined
            throw err
        }
    }

    // Polls the pod until the condition holds; false when the time runs out.
    private waitFor = async (name: string, condition: (pod: V1Pod | undefined) => boolean, timeout: number): Promise<boolean> => {
        const until = Date.now() + timeout
        while (Date.now() < until) {
            if (condition(await this.readPod(name))) return true
            await sleep(BROWSER_POLL_MS)
        }
        return false
    }

    private ensureNamespace = async (): Promise<void> => {
        try { await this.cluster.coreApi.readNamespace({ name: BROWSER_NAMESPACE }) }
        catch (err) {
            if (!isNotFound(err)) throw err
            await this.cluster.coreApi.createNamespace({ body: { apiVersion: 'v1', kind: 'Namespace', metadata: { name: BROWSER_NAMESPACE } } })
            this.log(`Namespace ${BROWSER_NAMESPACE} created`)
        }
    }

    private ensurePolicy = async (): Promise<void> => {
        try { await this.cluster.networkApi.readNamespacedNetworkPolicy({ name: POLICY, namespace: BROWSER_NAMESPACE }) }
        catch (err) {
            if (!isNotFound(err)) throw err
            await this.cluster.networkApi.createNamespacedNetworkPolicy({ namespace: BROWSER_NAMESPACE, body: browserPolicy() })
        }
    }
}
