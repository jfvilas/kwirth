import React, { useState } from 'react'
import { IMenuItem, PopupMenu } from '../luna/LunaControls'
import { IPwaApp } from '../TasklistSessionTypes'
import { HOSTED_PROGRAMS, IHostedProgram, programIcon } from './HostedPrograms'
import { BrowserIcon, ComputerIcon, ProgramGroupIcon, PwaIcon, ControlPanelIcon, GreenArrow, HelpIcon, KubernetesLogo, LogOffIcon, NotepadIcon, RunIcon, TerminalIcon, TurnOffIcon, UsersIcon, WindowIcon } from '../luna/LunaIcons'

export interface IStartMenuProps {
    userName: string
    canRun: boolean                    // Run... creates a pod: tasklist$end
    canTurnOff: boolean                // the core lends stopChannel
    onTaskManager: () => void
    onNotepad: () => void
    onTerminal?: () => void            // absent: SDSF is not installed, the 3270 Terminal is shown disabled
    onTn5250?: () => void              // absent: WRKACTJOB is not installed, the 5250 Terminal is shown disabled
    installed: (channelId: string) => boolean      // the hosted programs (D31) whose plugin is there
    onProgram: (channelId: string, title: string) => void
    onBrowser: () => void              // the Web Browser (D28)
    pwas: IPwaApp[]                    // the user's programs, in All Programs
    onPwa: (pwa: IPwaApp) => void
    onMyCluster: () => void            // the Task Manager on Performance
    onMyNamespaces: () => void         // the Task Manager on Users
    onControlPanel: () => void
    onRun: () => void                  // Create New Task
    onAbout: () => void
    onTurnOff: () => void
    onClose: () => void
}

/*
    XP's Start menu: the user at the top on blue; the programs on the left, on white (big icons with a line under the
    name, and All Programs at the foot with its green arrow); the places on the right, on pale blue; Log Off and
    Turn Off Computer at the bottom. Any choice closes it.
*/
export const StartMenu: React.FC<IStartMenuProps> = (props) => {
    const [allPrograms, setAllPrograms] = useState(false)
    const choose = (action: () => void) => () => { props.onClose(); action() }

    const program = (icon: JSX.Element, name: string, line: string, onClick: (() => void) | undefined, testId: string) =>
        <div className={'tl-sm-item tl-sm-program' + (onClick ? '' : ' tl-disabled')} role='menuitem' aria-label={name} aria-disabled={!onClick}
            data-testid={testId} onClick={onClick ? choose(onClick) : undefined}>
            <span className='tl-sm-big'>{icon}</span>
            <span><b>{name}</b><br /><span className='tl-sm-line'>{line}</span></span>
        </div>

    const place = (icon: JSX.Element, name: string, onClick: (() => void) | undefined, bold = false) =>
        <div className={'tl-sm-item tl-sm-place' + (onClick ? '' : ' tl-disabled')} role='menuitem' aria-label={name} aria-disabled={!onClick}
            onClick={onClick ? choose(onClick) : undefined}>
            <span className='tl-sm-slot'>{icon}</span>
            <span style={{ fontWeight: bold ? 700 : 400 }}>{name}</span>
        </div>

    /*
        All Programs as XP had it: the groups first, as folders with their own submenu — Accessories (Notepad, the
        3270 Terminal, as XP kept its Command Prompt there) and Web Apps (the user's PWAs) —, then the programs.
        Everything carries its icon.
    */
    const webApps: IMenuItem[] = props.pwas.length
        ? [...props.pwas].sort((a, b) => a.name.localeCompare(b.name)).map(p => ({ label: p.name, icon: <PwaIcon />, onClick: choose(() => props.onPwa(p)) }))
        : [{ label: '(Empty)', disabled: true }]
    // a hosted program (D31): disabled when its plugin is not installed
    const hosted = (p: IHostedProgram): IMenuItem => ({ label: p.title, icon: programIcon(p.channelId), disabled: !props.installed(p.channelId), onClick: choose(() => props.onProgram(p.channelId, p.title)) })
    const programs: IMenuItem[] = [
        {
            label: 'Accessories', icon: <ProgramGroupIcon />, items: [
                { label: 'Notepad', icon: <NotepadIcon />, onClick: choose(props.onNotepad) },
                { label: '3270 Terminal', icon: <TerminalIcon />, disabled: !props.onTerminal, onClick: props.onTerminal && choose(props.onTerminal) },
                { label: '5250 Terminal', icon: <TerminalIcon />, disabled: !props.onTn5250, onClick: props.onTn5250 && choose(props.onTn5250) }
            ]
        },
        { label: 'Games', icon: <ProgramGroupIcon />, items: HOSTED_PROGRAMS.filter(p => p.group === 'Games').map(hosted) },
        { label: 'Web Apps', icon: <ProgramGroupIcon />, items: webApps },
        ...HOSTED_PROGRAMS.filter(p => !p.group).map(hosted),
        { label: 'Task Manager', icon: <WindowIcon />, onClick: choose(props.onTaskManager) },
        { label: 'Web Browser', icon: <BrowserIcon />, onClick: choose(props.onBrowser) }
    ]

    return (
        <div className='tl-sm' data-testid='tl-start-menu' role='menu' onMouseDown={e => e.stopPropagation()} onContextMenu={e => e.preventDefault()}>
            <div className='tl-sm-head'>
                <span className='tl-sm-picture'><KubernetesLogo /></span>
                <span className='tl-sm-user' data-testid='tl-start-user'>{props.userName}</span>
            </div>
            <div className='tl-sm-body'>
                <div className='tl-sm-left'>
                    {program(<BrowserIcon />, 'Web Browser', 'Pages and web apps', props.onBrowser, 'tl-sm-browser')}
                    <div className='tl-sm-sep' />
                    {program(<WindowIcon />, 'Task Manager', 'Processes and performance', props.onTaskManager, 'tl-sm-taskmanager')}
                    {program(<NotepadIcon />, 'Notepad', 'Logs and YAML', props.onNotepad, 'tl-sm-notepad')}
                    {program(<TerminalIcon />, '3270 Terminal', props.onTerminal ? 'SDSF on the cluster' : 'Needs SDSF installed', props.onTerminal, 'tl-sm-terminal')}
                    <div className='tl-sm-fill' />
                    <div className='tl-sm-sep' />
                    <div className={'tl-sm-item tl-sm-all' + (allPrograms ? ' tl-open' : '')} role='menuitem' aria-label='All Programs'
                        onMouseEnter={() => setAllPrograms(true)} onMouseLeave={() => setAllPrograms(false)} onClick={() => setAllPrograms(!allPrograms)}>
                        <b>All <u>P</u>rograms</b>
                        <GreenArrow />
                        {allPrograms && <PopupMenu items={programs} x={190} bottom={-4} onClose={props.onClose} testId='tl-sm-programs' />}
                    </div>
                </div>
                <div className='tl-sm-right'>
                    {place(<ComputerIcon />, 'My Cluster', props.onMyCluster, true)}
                    {place(<UsersIcon />, 'My Namespaces', props.onMyNamespaces, true)}
                    <div className='tl-sm-sep' />
                    {place(<ControlPanelIcon />, 'Control Panel', props.onControlPanel)}
                    <div className='tl-sm-sep' />
                    {place(<RunIcon />, 'Run...', props.canRun ? props.onRun : undefined)}
                    {place(<span className='tl-sm-icon tl-sm-logo'><KubernetesLogo /></span>, 'About KubernetesXP', props.onAbout)}
                    {place(<HelpIcon />, 'Help and Support', undefined)}
                </div>
            </div>
            <div className='tl-sm-foot'>
                {/* Log Off waits for the core to let a channel close its tab (PLAN B1) */}
                <span className='tl-sm-button tl-disabled' role='button' aria-label='Log Off' aria-disabled='true'><LogOffIcon />Log Off</span>
                <span className={'tl-sm-button' + (props.canTurnOff ? '' : ' tl-disabled')} role='button' aria-label='Turn Off Computer'
                    aria-disabled={!props.canTurnOff} onClick={props.canTurnOff ? choose(props.onTurnOff) : undefined}><TurnOffIcon />Turn Off Computer</span>
            </div>
        </div>
    )
}
