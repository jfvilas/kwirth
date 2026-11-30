// The front's own state: which tab, how fast, which columns. It lives in the session, in channelObject.data (RF11).

export enum ETasklistTab {
    APPLICATIONS = 'applications',
    PROCESSES = 'processes',
    PERFORMANCE = 'performance',
    NETWORKING = 'networking',
    USERS = 'users'
}

// View → Update Speed, as XP has it. PAUSED asks for nothing until Refresh Now.
export enum EUpdateSpeed {
    HIGH = 'high',
    NORMAL = 'normal',
    LOW = 'low',
    PAUSED = 'paused'
}

export const UPDATE_SPEED_MS: Record<EUpdateSpeed, number> = {
    [EUpdateSpeed.HIGH]: 1000,
    [EUpdateSpeed.NORMAL]: 2000,
    [EUpdateSpeed.LOW]: 4000,
    [EUpdateSpeed.PAUSED]: 0
}

// View → Select Columns, on the Processes tab: the ones with an equivalent (PLAN §2).
export enum EProcessColumn {
    IMAGE_NAME = 'imagename',
    PID = 'pid',
    USER_NAME = 'username',
    CPU = 'cpu',
    CPU_TIME = 'cputime',
    MEM_USAGE = 'memusage',
    PEAK_MEM_USAGE = 'peakmemusage',
    THREADS = 'threads',
    IO_READ_BYTES = 'ioreadbytes',
    IO_WRITE_BYTES = 'iowritebytes'
}

// ─── the desktop's windows ────────────────────────────────────────────────────────────────────────

export const TASK_MANAGER_WINDOW = 'taskmanager'
export const CONTROL_PANEL_WINDOW = 'controlpanel'
export const TERMINAL_WINDOW = 'terminal'
export const TN5250_WINDOW = 'tn5250'
export const RECYCLE_BIN_WINDOW = 'recyclebin'

/*
    What the Recycle Bin holds (D32): what was deleted from KubernetesXP in this session — End Process, End Process
    Tree, End Task —, to be looked at. Nothing deleted in Kubernetes comes back, so it is never restored.
*/
export interface IRecycledItem {
    name: string                // the pod's, or its controller's
    kind: string                // Pod, Deployment, StatefulSet, DaemonSet...
    namespace: string           // its "Original Location"
    deleted: Date
}

/*
    What Session → Connect of the 3270 Terminal asks (D25): the model and the display, with the very values SDSF reads
    from its instanceConfig (ESdsfModel, EDisplay). A plugin cannot import another's types, so they are copied here.
*/
export interface ITerminalConnect {
    // 3270 (SDSF's ESdsfModel): 3278-2 24x80, 3278-3 32x80, 3278-5 27x132 · 5250 (WRKACTJOB's EWrkModel): 24x80, 27x132
    model: 'model2' | 'model3' | 'model5' | '24x80' | '27x132'
    display: 'color' | 'green'                  // a 3279 in colour or a 3278 in green phosphor
}

// Where the user left a desktop icon (D34): its top left corner on the desktop, in pixels.
export interface IDesktopIconPosition {
    x: number
    y: number
}

// What KubernetesXP keeps in the user's Kwirth preferences: their programs (D28) and where their icons are (D34).
export interface ITasklistPreferences {
    pwas: IPwaApp[]
    icons: Record<string, IDesktopIconPosition>     // by icon id (the Recycle Bin's: RECYCLE_BIN_WINDOW)
}

// A PWA the user added in Add or Remove Programs (D28): a program of their own, kept in their Kwirth preferences.
export interface IPwaApp {
    id: string
    name: string
    url: string
}

/*
    The browser window (D28, D33): the user's remote Chromium (one screen: the Web Browser and the PWAs share it), with
    the browser's bars, or showing a PWA, with only its page. Back, Forward and Refresh are Chromium's own.
*/
export interface IBrowserWindow {
    id: string
    url: string                                 // the page shown, as Chromium last said (or as asked for)
    title: string                               // its title, as Chromium last said
    frame: IWindowFrame                         // where it is on the desktop, as every window
    pwa?: IPwaApp                               // set: showing a PWA, without the browser's bars
    target?: string                             // set: a popup a page opened (its Chromium window), shown without bars
}

/*
    A program of another plugin run in a window of its own (D31): the ZX Spectrum, the games. One window per program;
    it is started once its own setup (if it has one) is answered. The channel it runs is kept apart, in the session.
*/
export interface IProgramWindow {
    id: string
    channelId: string
    title: string
    frame: IWindowFrame
    started: boolean
}

// The 3270 Terminal on the desktop: where it is, whether it is open, and the SDSF session it holds.
export interface ITerminalWindow {
    frame: IWindowFrame
    open: boolean
    connect?: ITerminalConnect                  // what it was last connected with; undefined: never connected
}

// Where a window sits on the tab's desktop. Unset x/y/width/height: its first size, centred.
export interface IWindowFrame {
    x?: number
    y?: number
    width?: number
    height?: number
    maximized: boolean
    minimized: boolean
}

// A Notepad on the desktop: a log (read only), an object's YAML (Save applies it) or a blank one from Start.
export interface INotepadWindow {
    id: string
    title: string                                          // the file's name, as Notepad's title says it
    text: string                                           // what it holds now
    saved: string                                          // what it held when last saved (or opened)
    readOnly: boolean
    yaml: boolean                                          // highlighted as YAML
    save?: (text: string) => Promise<string | undefined>  // none: File → Save is off; undefined back: saved; a text: why not
    frame: IWindowFrame
}

export interface ITasklistSession {
    tab: ETasklistTab
    updateSpeed: EUpdateSpeed
    allUsers: boolean                          // 'Show processes from all users'
    columns: EProcessColumn[]                  // the Processes tab's, in order
    widths: Record<string, number>             // every list's column widths, keyed 'list/column'
    sort: Record<string, { column: string; descending: boolean }>   // keyed by list
    graphPerCpu: boolean                       // View → CPU History: One Graph Per CPU (one per node)
}
