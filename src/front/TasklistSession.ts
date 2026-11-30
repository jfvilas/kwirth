import { EBrowserKey, ETasklistCommand, ETasklistError, ETasklistScope, ITasklistMessageResponse, ITasklistNode, ITasklistRequest, ITasklistSnapshot } from '../common/TasklistTypes'
import { ITasklistDataSource } from './TasklistBackSource'
import { EProcessColumn, ETasklistTab, EUpdateSpeed, CONTROL_PANEL_WINDOW, IBrowserWindow, IDesktopIconPosition, INotepadWindow, ITasklistPreferences, IProgramWindow, IPwaApp, IRecycledItem, ITasklistSession, ITerminalConnect, ITerminalWindow, IWindowFrame, RECYCLE_BIN_WINDOW, TASK_MANAGER_WINDOW, TERMINAL_WINDOW, TN5250_WINDOW, UPDATE_SPEED_MS } from './TasklistSessionTypes'
// type only: the session runs in the tests without Kwirth's front; the window makes the embedded channel
import type { EmbeddedChannel } from './EmbeddedChannel'

// How many points each graph keeps: what fits across the widest history box, as XP keeps.
export const HISTORY_POINTS = 120
// The kubelet does not give a link speed (PLAN §3): every adapter is a nominal gigabit.
export const LINK_SPEED_BPS = 1e9

export const DEFAULT_COLUMNS: EProcessColumn[] = [EProcessColumn.IMAGE_NAME, EProcessColumn.USER_NAME, EProcessColumn.CPU, EProcessColumn.MEM_USAGE]

export interface ITasklistHistory {
    cpu: number[]                          // % of the cluster
    memory: number[]                       // bytes in use
    nodeCpu: Record<string, number[]>      // % of each node
    nodeNetwork: Record<string, number[]>  // % of each node's link
}

// A node's network utilisation: what it moved in both directions, over the nominal link.
export const networkUtilisation = (node: ITasklistNode): number | undefined => {
    if (node.rxBytesPerSecond === undefined || node.txBytesPerSecond === undefined) return undefined
    return (node.rxBytesPerSecond + node.txBytesPerSecond) * 8 / LINK_SPEED_BPS * 100
}

const push = (series: number[], value: number): number[] => {
    const next = [...series, value]
    return next.length > HISTORY_POINTS ? next.slice(next.length - HISTORY_POINTS) : next
}

/*
    The Task Manager of one tab: what it shows, how it is set and the history of its graphs. It lives in
    channelObject.data, so switching Kwirth tabs keeps all of it (RF11), and it asks for a snapshot at the
    Update Speed — on its own, as XP does, whether the tab is on screen or not.
*/
export class TasklistSession {
    readonly cluster: string
    private readonly source: ITasklistDataSource
    state: ITasklistSession = {
        tab: ETasklistTab.PROCESSES,
        updateSpeed: EUpdateSpeed.NORMAL,
        allUsers: false,
        columns: [...DEFAULT_COLUMNS],
        widths: {},
        sort: {},
        graphPerCpu: false
    }
    snapshot?: ITasklistSnapshot
    canEnd = false
    isAdmin = false
    error?: string
    history: ITasklistHistory = { cpu: [], memory: [], nodeCpu: {}, nodeNetwork: {} }
    // how many snapshots the graphs have taken: what scrolls their grid
    ticks = 0
    commitPeak = 0
    // what is selected on each tab, and how the windows sit: survive a switch of Kwirth tabs too
    selection: Partial<Record<ETasklistTab, string[]>> = {}
    // XP's "tiny footprint": a double click on the panel hides the title, menus, tabs and status bar; another brings them back
    compact = false
    // the desktop's windows: the Task Manager's, the Notepads open, and which is in front of which (the last, active)
    taskManager: IWindowFrame = { maximized: false, minimized: false }
    /*
        Closed — as the desktop starts (D24), or with its own close button —: off the desktop and the taskbar, asking
        the cluster nothing; Start opens it.
    */
    taskManagerOpen = false
    // the Control Panel: closed until Start opens it
    controlPanel: IWindowFrame = { maximized: false, minimized: false }
    controlPanelOpen = false
    // the Recycle Bin (D32): what was deleted here, and its window, closed until its icon is double clicked
    recycled: IRecycledItem[] = []
    recycleBin: IWindowFrame = { maximized: false, minimized: false }
    recycleBinOpen = false
    // the 3270 Terminal (D25): closed until Start opens it; the SDSF it runs, while it is connected
    terminal: ITerminalWindow = { frame: { maximized: false, minimized: false }, open: false }
    terminalSession?: EmbeddedChannel
    // other plugins' programs in windows of their own (D31), and the channels they run
    programs: IProgramWindow[] = []
    programSessions = new Map<string, EmbeddedChannel>()
    // the 5250 Terminal (D30), the same way, running WRKACTJOB
    tn5250: ITerminalWindow = { frame: { maximized: false, minimized: false }, open: false }
    tn5250Session?: EmbeddedChannel
    notepads: INotepadWindow[] = []
    // the browser windows open, and the user's PWAs (D28)
    browsers: IBrowserWindow[] = []
    pwas: IPwaApp[] = []
    // where the user left the desktop's icons (D34); an icon not here is where it starts
    icons: Record<string, IDesktopIconPosition> = {}
    private browserSequence = 0
    zOrder: string[] = []
    private notepadSequence = 0
    private listeners = new Set<() => void>()
    private timer?: ReturnType<typeof setTimeout>
    private asking = false
    private disposed = false

    constructor(cluster: string, source: ITasklistDataSource) {
        this.cluster = cluster
        this.source = source
    }

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
    }

    // what changed is the session's to say; an embedded channel's repaint comes through here too
    changed = (): void => {
        for (const listener of this.listeners) listener()
    }

    /*
        The instance exists: one snapshot, which the desktop needs even with the Task Manager closed (the key's
        permissions say whether Run... is on; the namespaces fill Create New Task). The rest come at the Update Speed
        once the Task Manager is open.
    */
    connected = (): void => {
        void this.refresh()
    }

    dispose = (): void => {
        // the SDSF the terminal runs goes with the desktop: its socket would stay open otherwise
        this.terminalSession?.stop()
        this.terminalSession = undefined
        this.tn5250Session?.stop()
        this.tn5250Session = undefined
        for (const program of this.programSessions.values()) program.stop()
        this.programSessions.clear()
        this.disposed = true
        if (this.timer) clearTimeout(this.timer)
        this.timer = undefined
        this.listeners.clear()
    }

    private schedule = (): void => {
        if (this.timer) clearTimeout(this.timer)
        this.timer = undefined
        const ms = UPDATE_SPEED_MS[this.state.updateSpeed]
        if (this.disposed || ms === 0 || !this.taskManagerOpen) return
        this.timer = setTimeout(() => { void this.refresh() }, ms)
    }

    // View → Refresh Now, and every tick. One question at a time: a slow cluster does not pile them up.
    refresh = async (): Promise<void> => {
        if (this.disposed || this.asking) return
        this.asking = true
        try {
            const response = await this.source.request({ command: ETasklistCommand.SNAPSHOT })
            if (this.disposed) return
            if (response.ok && response.snapshot) {
                this.take(response.snapshot)
                this.canEnd = response.canEnd === true
                this.isAdmin = response.isAdmin === true
                this.error = undefined
            }
            else {
                this.error = response.detail ?? 'The snapshot failed'
            }
        }
        catch (err) {
            this.error = err instanceof Error ? err.message : String(err)
        }
        finally {
            this.asking = false
        }
        if (this.disposed) return
        this.changed()
        this.schedule()
    }

    // A new snapshot: one more point on every graph.
    take = (snapshot: ITasklistSnapshot): void => {
        this.snapshot = snapshot
        this.ticks++
        const h = this.history
        h.cpu = push(h.cpu, snapshot.metrics?.cpu ?? 0)
        h.memory = push(h.memory, snapshot.metrics?.memory ?? 0)
        const nodeCpu: Record<string, number[]> = {}
        const nodeNetwork: Record<string, number[]> = {}
        for (const node of snapshot.nodes) {
            nodeCpu[node.name] = push(h.nodeCpu[node.name] ?? [], node.cpu ?? 0)
            nodeNetwork[node.name] = push(h.nodeNetwork[node.name] ?? [], networkUtilisation(node) ?? 0)
        }
        // a node that left the cluster takes its graphs with it
        h.nodeCpu = nodeCpu
        h.nodeNetwork = nodeNetwork
        this.commitPeak = Math.max(this.commitPeak, snapshot.requests.memory)
    }

    select = (tab: ETasklistTab, keys: string[]): void => {
        this.selection = { ...this.selection, [tab]: keys }
        this.changed()
    }

    setCompact = (compact: boolean): void => {
        this.compact = compact
        this.changed()
    }

    // ─── the desktop's windows ────────────────────────────────────────────────────────────────────

    // A window's frame; none for a window that is not on the desktop (a closed Task Manager, a closed Notepad).
    frameOf = (id: string): IWindowFrame | undefined => {
        switch (id) {
            case TASK_MANAGER_WINDOW: return this.taskManagerOpen ? this.taskManager : undefined
            case CONTROL_PANEL_WINDOW: return this.controlPanelOpen ? this.controlPanel : undefined
            case RECYCLE_BIN_WINDOW: return this.recycleBinOpen ? this.recycleBin : undefined
            case TERMINAL_WINDOW: return this.terminal.open ? this.terminal.frame : undefined
            case TN5250_WINDOW: return this.tn5250.open ? this.tn5250.frame : undefined
            default: return (this.notepads.find(n => n.id === id) ?? this.browsers.find(b => b.id === id) ?? this.programs.find(p => p.id === id))?.frame
        }
    }

    // The window in front: the last of the z-order that is not minimised.
    activeWindow = (): string | undefined =>
        [...this.zOrder].reverse().find(id => this.frameOf(id)?.minimized === false)

    // A move, a resize, a maximise or a minimise of a window. Restoring one brings it to the front.
    setFrame = (id: string, patch: Partial<IWindowFrame>): void => {
        const frame = this.frameOf(id)
        if (!frame) return
        Object.assign(frame, patch)
        if (patch.minimized === false) this.zOrder = [...this.zOrder.filter(w => w !== id), id]
        this.changed()
    }

    activate = (id: string): void => {
        if (this.zOrder[this.zOrder.length - 1] === id && this.frameOf(id)?.minimized === false) return
        this.setFrame(id, { minimized: false })
    }

    // Its taskbar button: the window in front is minimised; any other comes to the front.
    toggleFromTaskbar = (id: string): void => {
        if (this.activeWindow() === id) this.setFrame(id, { minimized: true })
        else this.activate(id)
    }

    // Its close button: the window goes, and the snapshots stop until it is opened again.
    closeTaskManager = (): void => {
        this.taskManagerOpen = false
        this.zOrder = this.zOrder.filter(w => w !== TASK_MANAGER_WINDOW)
        if (this.timer) clearTimeout(this.timer)
        this.timer = undefined
        this.changed()
    }

    // Start → Task Manager: in front if it is open; opened again, where it was, and asked for a snapshot if not.
    openTaskManager = (): void => {
        if (this.taskManagerOpen) {
            this.activate(TASK_MANAGER_WINDOW)
            return
        }
        this.taskManagerOpen = true
        this.taskManager.minimized = false
        this.zOrder = [...this.zOrder, TASK_MANAGER_WINDOW]
        this.changed()
        void this.refresh()
    }

    // Start → Control Panel: in front if it is open; opened, where it was left, if not.
    openControlPanel = (): void => {
        if (this.controlPanelOpen) {
            this.activate(CONTROL_PANEL_WINDOW)
            return
        }
        this.controlPanelOpen = true
        this.controlPanel.minimized = false
        this.zOrder = [...this.zOrder, CONTROL_PANEL_WINDOW]
        this.changed()
    }

    closeControlPanel = (): void => {
        this.controlPanelOpen = false
        this.zOrder = this.zOrder.filter(w => w !== CONTROL_PANEL_WINDOW)
        this.changed()
    }

    // ─── the Recycle Bin (D32) ────────────────────────────────────────────────────────────────────
    // What was just deleted goes into it, the newest first; its icon is full from then on.
    recycle = (item: Omit<IRecycledItem, 'deleted'>): void => {
        this.recycled = [{ ...item, deleted: new Date() }, ...this.recycled]
        this.changed()
    }

    // Empty Recycle Bin: the list forgotten (in Kubernetes it was already gone); the icon empty again.
    emptyRecycleBin = (): void => {
        this.recycled = []
        this.changed()
    }

    // Its icon's double click (or Open): in front if it is open; opened, where it was left, if not.
    openRecycleBin = (): void => {
        if (this.recycleBinOpen) {
            this.activate(RECYCLE_BIN_WINDOW)
            return
        }
        this.recycleBinOpen = true
        this.recycleBin.minimized = false
        this.zOrder = [...this.zOrder, RECYCLE_BIN_WINDOW]
        this.changed()
    }

    closeRecycleBin = (): void => {
        this.recycleBinOpen = false
        this.zOrder = this.zOrder.filter(w => w !== RECYCLE_BIN_WINDOW)
        this.changed()
    }

    /*
        The terminals (D25, D30), by their window: the 3270 Terminal runs SDSF, the 5250 Terminal WRKACTJOB. Each is
        closed until Start opens it, and connects to its plugin with Session → Connect (Open, on the 5250).
    */
    terminalOf = (id: string): ITerminalWindow => id === TN5250_WINDOW ? this.tn5250 : this.terminal
    sessionOf = (id: string): EmbeddedChannel | undefined => id === TN5250_WINDOW ? this.tn5250Session : this.terminalSession

    // Start → a terminal: in front if it is open; opened, not connected, if not.
    openTerminal = (id: string = TERMINAL_WINDOW): void => {
        const terminal = this.terminalOf(id)
        if (terminal.open) {
            this.activate(id)
            return
        }
        terminal.open = true
        terminal.frame.minimized = false
        this.zOrder = [...this.zOrder, id]
        this.changed()
    }

    // Closing a terminal ends its session first.
    closeTerminal = (id: string = TERMINAL_WINDOW): void => {
        this.disconnectTerminal(id)
        this.terminalOf(id).open = false
        this.zOrder = this.zOrder.filter(w => w !== id)
        this.changed()
    }

    // Connect: the terminal's plugin started inside it, with the model and display chosen.
    connectTerminal = async (id: string, session: EmbeddedChannel, connect: ITerminalConnect): Promise<void> => {
        this.disconnectTerminal(id)
        this.terminalOf(id).connect = connect
        if (id === TN5250_WINDOW) this.tn5250Session = session
        else this.terminalSession = session
        this.changed()
        await session.start({ ...connect })
        this.changed()
    }

    // Disconnect: the plugin stopped, its socket closed.
    disconnectTerminal = (id: string = TERMINAL_WINDOW): void => {
        this.sessionOf(id)?.stop()
        if (id === TN5250_WINDOW) this.tn5250Session = undefined
        else this.terminalSession = undefined
        this.changed()
    }

    // A new Notepad on the desktop, in front, a little down and right of the last one opened (as Windows cascades them).
    openNotepad = (title: string, text: string, readOnly: boolean, yaml: boolean, save?: (text: string) => Promise<string | undefined>): string => {
        const id = `notepad-${++this.notepadSequence}`
        const step = (this.notepads.length % 8) * 24
        this.notepads = [...this.notepads, { id, title, text, saved: text, readOnly, yaml, save, frame: { x: 40 + step, y: 30 + step, maximized: false, minimized: false } }]
        this.zOrder = [...this.zOrder, id]
        this.changed()
        return id
    }

    setNotepadText = (id: string, text: string, saved?: boolean): void => {
        const notepad = this.notepads.find(n => n.id === id)
        if (!notepad) return
        notepad.text = text
        if (saved) notepad.saved = text
        this.changed()
    }

    closeNotepad = (id: string): void => {
        this.notepads = this.notepads.filter(n => n.id !== id)
        this.zOrder = this.zOrder.filter(w => w !== id)
        this.changed()
    }

    // ─── other plugins' programs (D31) ───────────────────────────────────────────────────────────

    /*
        A program's window, in front: the one already open if there is one; else a new one, cascaded, holding the
        program's channel (made by the window, which the core's constructors reach), not yet started.
    */
    openProgram = (channelId: string, title: string, session: EmbeddedChannel): string => {
        const open = this.programs.find(p => p.channelId === channelId)
        if (open) {
            this.activate(open.id)
            return open.id
        }
        const id = `program-${channelId}`
        const step = (this.programs.length % 8) * 24
        this.programs = [...this.programs, { id, channelId, title, started: false, frame: { x: 80 + step, y: 50 + step, maximized: false, minimized: false } }]
        this.programSessions.set(id, session)
        this.zOrder = [...this.zOrder, id]
        this.changed()
        return id
    }

    // Its setup answered (or none to answer): the program started, with what was chosen.
    startProgram = async (id: string, instanceConfig: object, config?: object): Promise<void> => {
        const program = this.programs.find(p => p.id === id)
        const session = this.programSessions.get(id)
        if (!program || !session) return
        program.started = true
        this.changed()
        await session.start(instanceConfig, config)
        this.changed()
    }

    // Closing a program's window stops it.
    closeProgram = (id: string): void => {
        this.programSessions.get(id)?.stop()
        this.programSessions.delete(id)
        this.programs = this.programs.filter(p => p.id !== id)
        this.zOrder = this.zOrder.filter(w => w !== id)
        this.changed()
    }

    // ─── the Web Browser and the PWAs (D28) ──────────────────────────────────────────────────────

    // The user's PWAs, as their Kwirth preferences have them (read when the desktop starts, written on each change).
    setPwas = (pwas: IPwaApp[]): void => {
        this.pwas = pwas
        this.changed()
    }

    // Everything the user's preferences keep, as read when the desktop starts.
    setPreferences = (preferences: ITasklistPreferences): void => {
        this.pwas = preferences.pwas
        this.icons = preferences.icons
        this.changed()
    }

    // What is saved in the user's preferences: what the session holds now.
    preferences = (): ITasklistPreferences => ({ pwas: this.pwas, icons: this.icons })

    // An icon dropped somewhere on the desktop (D34).
    setIconPosition = (id: string, position: IDesktopIconPosition): void => {
        this.icons = { ...this.icons, [id]: position }
        this.changed()
    }

    /*
        A browser window, in front, cascaded as Notepads are (D33): the Web Browser on an address (blank if none), or a
        PWA's own window — one per PWA: an open one comes to the front. Each is a window of the user's one remote
        Chromium (so the PWAs share its logins); the window asks the pod for it when it opens.
    */
    openBrowser = (url = '', pwa?: IPwaApp): string => {
        const open = pwa && this.browsers.find(b => b.pwa?.id === pwa.id)
        if (open) {
            this.activate(open.id)
            return open.id
        }
        const id = `browser-${++this.browserSequence}`
        const step = (this.browsers.length % 8) * 24
        this.browsers = [...this.browsers, { id, url: pwa?.url ?? url, title: '', pwa, frame: { x: 60 + step, y: 40 + step, maximized: false, minimized: false } }]
        this.zOrder = [...this.zOrder, id]
        this.changed()
        return id
    }

    /*
        A popup a page opened (window.open: Outlook opens a mail so): a window of its own, in front, cascaded, showing that
        Chromium window. Each popup once: one already on the desktop is left as it is.
    */
    openPopup = (target: string): string | undefined => {
        if (!target || this.browsers.some(b => b.target === target)) return undefined
        const id = `browser-${++this.browserSequence}`
        const step = (this.browsers.length % 8) * 24
        this.browsers = [...this.browsers, { id, url: '', title: '', target, frame: { x: 60 + step, y: 40 + step, maximized: false, minimized: false } }]
        this.zOrder = [...this.zOrder, id]
        this.changed()
        return id
    }

    // A window whose Chromium window went (its page closed it): off the desktop, as its close button would take it.
    browserGone = (id: string): void => this.closeBrowser(id)

    // An address typed or chosen, for the window's page; a refusal comes back for its status bar.
    navigate = (id: string, url: string): Promise<string | undefined> => {
        const browser = this.browsers.find(b => b.id === id)
        if (!browser || !url) return Promise.resolve(undefined)
        browser.url = url
        this.changed()
        return this.browserCommand({ command: ETasklistCommand.BROWSER_NAVIGATE, window: id, url })
    }

    // Back, Forward, Refresh, on the window's page.
    browserKey = (id: string, key: EBrowserKey): Promise<string | undefined> => this.browserCommand({ command: ETasklistCommand.BROWSER_KEY, window: id, browserKey: key })

    // What Chromium says it is showing: the window's address bar and title follow it.
    setPage = (id: string, url: string, title: string): void => {
        const browser = this.browsers.find(b => b.id === id)
        if (!browser || (browser.url === url && browser.title === title)) return
        browser.url = url
        browser.title = title
        this.changed()
    }

    // The user closes it: off the desktop, and its Chromium window closed; the last one closed, the pod is deleted.
    closeBrowser = (id: string): void => {
        if (!this.browsers.some(b => b.id === id)) return
        this.browsers = this.browsers.filter(b => b.id !== id)
        this.zOrder = this.zOrder.filter(w => w !== id)
        this.changed()
        void this.browserCommand({ command: ETasklistCommand.BROWSER_CLOSE, window: id })
    }

    // A browser command; undefined when it worked, else what went wrong, to be said.
    browserCommand = async (request: ITasklistRequest, timeout?: number): Promise<string | undefined> => {
        try {
            const response = await this.source.request(request, timeout)
            if (response.ok) return undefined
            return response.error === ETasklistError.ACCESS_DENIED ? `Access is denied: the Web Browser needs the '${ETasklistScope.BROWSER}' scope.` : response.detail ?? 'The browser did not answer.'
        }
        catch (err) {
            return err instanceof Error ? err.message : String(err)
        }
    }

    // ─── the browser's screen: the VNC streams the windows have open (D33) ────────────────────────
    private streams = new Map<string, (response: ITasklistMessageResponse) => void>()

    // A window's screen listens to what its stream brings; the function returned stops it listening.
    onBrowserStream = (stream: string, handler: (response: ITasklistMessageResponse) => void): (() => void) => {
        this.streams.set(stream, handler)
        return () => { this.streams.delete(stream) }
    }

    // What the back sent on a stream, unasked (its bytes, or that it ended): to that stream's screen.
    browserMessage = (response: ITasklistMessageResponse): void => {
        if (response.stream) this.streams.get(response.stream)?.(response)
    }

    // Bytes from a screen to its pod: sent, never waited for (they are many, and the stream says if it ended).
    browserInput = (stream: string, vnc: string): void => {
        this.source.send({ command: ETasklistCommand.BROWSER_INPUT, stream, vnc })
    }

    setState = (patch: Partial<ITasklistSession>): void => {
        const speedChanged = patch.updateSpeed !== undefined && patch.updateSpeed !== this.state.updateSpeed
        this.state = { ...this.state, ...patch }
        if (speedChanged) this.schedule()
        this.changed()
    }

    // A question that changes nothing (a log, an object's YAML): its answer, and no refresh.
    request = (request: ITasklistRequest): Promise<ITasklistMessageResponse> => this.source.request(request)

    // An action (End Process, New Task…): its answer for the dialog, and a fresh snapshot after it.
    act = async (request: ITasklistRequest): Promise<ITasklistMessageResponse> => {
        const response = await this.source.request(request)
        if (response.ok) void this.refresh()
        return response
    }
}
