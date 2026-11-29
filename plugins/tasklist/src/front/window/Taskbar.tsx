import React, { useEffect, useState } from 'react'
import { TasklistSession } from '../TasklistSession'
import { CONTROL_PANEL_WINDOW, ETasklistTab, RECYCLE_BIN_WINDOW, TASK_MANAGER_WINDOW, TERMINAL_WINDOW, TN5250_WINDOW } from '../TasklistSessionTypes'
import { BrowserIcon, ControlPanelIcon, KubernetesLogo, KwirthTrayIcon, PwaIcon, NotepadIcon, RecycleBinIcon, TerminalIcon, TrayChevron, TrayCpuIcon, WindowIcon } from '../luna/LunaIcons'
import { percent } from '../Format'
import { browserTitle } from './BrowserWindow'
import { programIcon } from './HostedPrograms'
import { StartMenu } from './StartMenu'

export const TASKBAR_HEIGHT = 30

export interface ITaskbarProps {
    session: TasklistSession
    userName: string               // Kwirth's, at the top of the Start menu
    onAbout: () => void            // Start → About KubernetesXP: the product's (the Task Manager's own is in its Help menu)
    onRun: () => void              // Start → Run...: Create New Task
    onTurnOff?: () => void         // Start → Turn Off Computer: stops the channel (absent when the core lends no stopChannel)
    canTerminal: boolean           // the 3270 Terminal needs SDSF installed
    canTn5250: boolean             // the 5250 Terminal needs WRKACTJOB installed
    installed: (channelId: string) => boolean      // whether a hosted program's plugin is there (D31)
    onProgram: (channelId: string, title: string) => void
}

/*
    XP's taskbar along the bottom of the tab's desktop: the green Start button with its menu, one button per window
    (the Task Manager's, the 3270 Terminal's, the Control Panel's and every Notepad's, pressed for the one in front),
    and the notification area with the Task Manager's CPU meter and the clock. A window's button minimises it when it
    is in front, and brings it to the front otherwise — as on XP.
*/
export const Taskbar: React.FC<ITaskbarProps> = ({ session, userName, onAbout, onRun, onTurnOff, canTerminal, canTn5250, installed, onProgram }) => {
    const [startOpen, setStartOpen] = useState(false)
    const [trayExpanded, setTrayExpanded] = useState(false)
    const [, setMinute] = useState(0)

    useEffect(() => {
        const timer = setInterval(() => setMinute(m => m + 1), 15000)
        return () => clearInterval(timer)
    }, [])

    useEffect(() => {
        if (!startOpen) return
        const close = () => setStartOpen(false)
        window.addEventListener('mousedown', close)
        return () => window.removeEventListener('mousedown', close)
    }, [startOpen])

    const taskManagerOn = (tab: ETasklistTab) => () => {
        session.openTaskManager()
        session.setState({ tab })
    }
    const windows = [
        ...(session.taskManagerOpen ? [{ id: TASK_MANAGER_WINDOW, title: 'Task Manager', icon: <WindowIcon /> }] : []),
        ...(session.terminal.open ? [{ id: TERMINAL_WINDOW, title: '3270 Terminal', icon: <TerminalIcon /> }] : []),
        ...(session.tn5250.open ? [{ id: TN5250_WINDOW, title: '5250 Terminal', icon: <TerminalIcon /> }] : []),
        ...(session.controlPanelOpen ? [{ id: CONTROL_PANEL_WINDOW, title: 'Control Panel', icon: <ControlPanelIcon title /> }] : []),
        ...(session.recycleBinOpen ? [{ id: RECYCLE_BIN_WINDOW, title: 'Recycle Bin', icon: <RecycleBinIcon full={session.recycled.length > 0} title /> }] : []),
        ...session.programs.map(p => ({ id: p.id, title: p.title, icon: programIcon(p.channelId) })),
        ...session.notepads.map(n => ({ id: n.id, title: `${n.title} - Notepad`, icon: <NotepadIcon /> })),
        ...session.browsers.map(b => ({ id: b.id, title: browserTitle(b), icon: b.pwa ? <PwaIcon /> : <BrowserIcon /> }))
    ]
    const active = session.activeWindow()
    const cpu = session.snapshot?.metrics?.cpu
    const clock = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

    return (
        <div className='tl-taskbar' data-testid='tl-taskbar' onContextMenu={e => e.preventDefault()}>
            <div className={'tl-start' + (startOpen ? ' tl-pressed' : '')} role='button' aria-label='start' data-testid='tl-start'
                onMouseDown={(e) => { e.stopPropagation(); setStartOpen(!startOpen) }}>
                <KubernetesLogo />
                <span className='tl-start-text'>start</span>
            </div>
            {startOpen && <StartMenu userName={userName} canRun={session.canEnd} canTurnOff={!!onTurnOff}
                onTaskManager={session.openTaskManager}
                onNotepad={() => session.openNotepad('Untitled', '', false, false)}
                onTerminal={canTerminal ? () => session.openTerminal(TERMINAL_WINDOW) : undefined}
                onTn5250={canTn5250 ? () => session.openTerminal(TN5250_WINDOW) : undefined}
                installed={installed} onProgram={onProgram}
                onBrowser={() => session.openBrowser()} pwas={session.pwas} onPwa={pwa => session.openBrowser(pwa.url, pwa)}
                onMyCluster={taskManagerOn(ETasklistTab.PERFORMANCE)}
                onMyNamespaces={taskManagerOn(ETasklistTab.USERS)}
                onControlPanel={session.openControlPanel}
                onRun={onRun} onAbout={onAbout} onTurnOff={() => onTurnOff?.()}
                onClose={() => setStartOpen(false)} />}
            <div className='tl-tasks'>
                {windows.map(w => (
                    <div key={w.id} className={'tl-task' + (active === w.id ? ' tl-active' : '')} role='button' aria-label={w.title} aria-pressed={active === w.id}
                        data-testid={`tl-task-${w.id}`} title={w.title} onClick={() => session.toggleFromTaskbar(w.id)}>
                        {w.icon}
                        <span className='tl-task-text'>{w.title}</span>
                    </div>
                ))}
            </div>
            <div className='tl-tray'>
                {/*
                    XP's chevron: the inactive icons are hidden until it is clicked, and it points the other way while
                    they are shown. Kwirth's is one of them, disabled, for now a demo.
                */}
                <span className='tl-tray-chevron' role='button' aria-label={trayExpanded ? 'Hide inactive icons' : 'Show hidden icons'}
                    title={trayExpanded ? 'Hide' : 'Show hidden icons'} data-testid='tl-tray-chevron' onClick={() => setTrayExpanded(!trayExpanded)}>
                    <TrayChevron expanded={trayExpanded} />
                </span>
                <span className={'tl-tray-hidden' + (trayExpanded ? ' tl-open' : '')} data-testid='tl-tray-hidden'>
                    <span className='tl-tray-item tl-disabled' role='button' aria-label='Kwirth' aria-disabled='true' title='Kwirth (not available yet)' data-testid='tl-tray-kwirth'>
                        <KwirthTrayIcon />
                    </span>
                </span>
                {/* the Task Manager's meter, there while it runs — as on XP */}
                {session.taskManagerOpen && <span title={`CPU Usage: ${percent(cpu)}`} data-testid='tl-tray-cpu'><TrayCpuIcon cpu={cpu ?? 0} /></span>}
                <span className='tl-clock'>{clock}</span>
            </div>
        </div>
    )
}
