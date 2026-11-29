import React from 'react'

/*
    The Task Manager's own icons, drawn here (PRD D2): none of Microsoft's, and no Windows logo anywhere.
*/

// The window's: a small monitor with three green bars on it.
export const WindowIcon = (): JSX.Element => (
    <svg viewBox='0 0 16 16' className='tl-title-icon'>
        <rect x='1' y='1.5' width='14' height='10' rx='1' fill='#dfe8f6' stroke='#26457c' />
        <rect x='2.5' y='3' width='11' height='7' fill='#0b1b0b' />
        <rect x='4' y='7' width='2' height='2.5' fill='#1ee81e' />
        <rect x='7' y='5' width='2' height='4.5' fill='#1ee81e' />
        <rect x='10' y='4' width='2' height='5.5' fill='#1ee81e' />
        <rect x='5' y='12' width='6' height='1.5' fill='#7d8aa3' />
        <rect x='3.5' y='13.5' width='9' height='1.5' rx='.5' fill='#b4bfd1' stroke='#5d6a82' strokeWidth='.5' />
    </svg>
)

// An application (a Deployment): a little window of its own.
export const ApplicationIcon = (): JSX.Element => (
    <svg viewBox='0 0 16 16'>
        <rect x='1.5' y='2.5' width='13' height='11' rx='1' fill='#fff' stroke='#3c5a8c' />
        <rect x='1.5' y='2.5' width='13' height='3' rx='1' fill='#2f6be0' />
        <rect x='3' y='7' width='5' height='1' fill='#9aaac5' />
        <rect x='3' y='9' width='8' height='1' fill='#9aaac5' />
        <rect x='3' y='11' width='6' height='1' fill='#9aaac5' />
    </svg>
)

// Notepad's: a pad of lined paper with a blue spine and its spiral.
export const NotepadIcon = (): JSX.Element => (
    <svg viewBox='0 0 16 16' className='tl-title-icon'>
        <rect x='3' y='1.5' width='11' height='13' rx='.8' fill='#fff' stroke='#5a6f99' strokeWidth='.8' />
        <rect x='3' y='1.5' width='11' height='2.4' fill='#3f7ad8' />
        {[6, 8, 10, 12].map(y => <rect key={y} x='5' y={y} width='7' height='.7' fill='#9aaac5' />)}
        {[4.5, 7, 9.5, 12].map(y => <circle key={y} cx='3' cy={y} r='.9' fill='none' stroke='#55606f' strokeWidth='.6' />)}
    </svg>
)

// A process (a pod), for its Properties.
export const ProcessIcon = (): JSX.Element => (
    <svg viewBox='0 0 32 32' style={{ width: 32, height: 32 }}>
        <rect x='3' y='5' width='26' height='22' rx='2' fill='#fff' stroke='#3c5a8c' strokeWidth='1.5' />
        <rect x='3' y='5' width='26' height='5' rx='2' fill='#2f6be0' />
        <rect x='7' y='14' width='4' height='4' fill='#3c9a3c' />
        <rect x='14' y='14' width='4' height='4' fill='#3c9a3c' />
        <rect x='21' y='14' width='4' height='4' fill='#3c9a3c' />
        <rect x='7' y='20' width='18' height='2' fill='#9aaac5' />
    </svg>
)

export const WarningIcon = (): JSX.Element => (
    <svg viewBox='0 0 32 32'>
        <path d='M16 2.5 L30.5 28.5 H1.5 Z' fill='#fcd226' stroke='#8a6b00' strokeWidth='1.2' strokeLinejoin='round' />
        <rect x='14.4' y='10' width='3.2' height='11' rx='1.2' fill='#000' />
        <circle cx='16' cy='24.5' r='1.9' fill='#000' />
    </svg>
)

export const ErrorIcon = (): JSX.Element => (
    <svg viewBox='0 0 32 32'>
        <circle cx='16' cy='16' r='14' fill='#e0301e' stroke='#8c1206' strokeWidth='1.2' />
        <path d='M10 10 L22 22 M22 10 L10 22' stroke='#fff' strokeWidth='3.4' strokeLinecap='round' />
    </svg>
)

export const InfoIcon = (): JSX.Element => (
    <svg viewBox='0 0 32 32'>
        <circle cx='16' cy='16' r='14' fill='#fff' stroke='#2a5ec8' strokeWidth='2' />
        <circle cx='16' cy='9.5' r='2.2' fill='#2a5ec8' />
        <rect x='14' y='13.5' width='4' height='11' rx='1' fill='#2a5ec8' />
    </svg>
)

// The big one on the Create New Task dialog.
export const RunIcon = (): JSX.Element => (
    <svg viewBox='0 0 32 32'>
        <rect x='3' y='6' width='22' height='18' rx='2' fill='#fff' stroke='#3c5a8c' strokeWidth='1.5' />
        <rect x='3' y='6' width='22' height='4' rx='2' fill='#2f6be0' />
        <path d='M17 18 L29 18 L25 14 M29 18 L25 22' stroke='#3c9a3c' strokeWidth='2.4' fill='none' strokeLinecap='round' strokeLinejoin='round' />
    </svg>
)

/*
    The Start button's: Kubernetes' helm — a blue heptagon and a seven-spoke wheel — drawn here as a plain shape (the
    machine this Start belongs to is a cluster). Kubernetes is a trademark of the Linux Foundation, used to name it.
*/
const heptagon = (cx: number, cy: number, r: number): string =>
    Array.from({ length: 7 }, (_, i) => {
        const a = -Math.PI / 2 + i * 2 * Math.PI / 7
        return `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`
    }).join(' ')

export const KubernetesLogo = (): JSX.Element => (
    <svg viewBox='0 0 32 32' className='tl-start-logo'>
        <polygon points={heptagon(16, 16.6, 15)} fill='#326ce5' stroke='#fff' strokeWidth='1.2' strokeLinejoin='round' />
        <circle cx='16' cy='16.6' r='7' fill='none' stroke='#fff' strokeWidth='1.9' />
        {Array.from({ length: 7 }, (_, i) => {
            const a = -Math.PI / 2 + i * 2 * Math.PI / 7
            return <line key={i} x1={16 + 2.2 * Math.cos(a)} y1={16.6 + 2.2 * Math.sin(a)} x2={16 + 10.5 * Math.cos(a)} y2={16.6 + 10.5 * Math.sin(a)}
                stroke='#fff' strokeWidth='1.9' strokeLinecap='round' />
        })}
        <circle cx='16' cy='16.6' r='2.2' fill='#fff' />
    </svg>
)

// The notification area's CPU meter, as XP's Task Manager left in the tray: green bars up to the usage.
export const TrayCpuIcon = ({ cpu }: { cpu: number }): JSX.Element => {
    const lit = Math.round(Math.min(100, Math.max(0, cpu)) / 100 * 12)
    return (
        <svg viewBox='0 0 16 16' className='tl-tray-icon'>
            <rect x='1' y='1' width='14' height='14' fill='#000' stroke='#7d8aa3' strokeWidth='.8' />
            {Array.from({ length: 12 }, (_, i) => (
                <rect key={i} x='4' y={13.6 - i} width='8' height='.6' fill={i < lit ? '#1ee81e' : '#0b5d23'} />
            ))}
        </svg>
    )
}

// ─── The Start menu's: its places and its two buttons at the foot ─────────────────────────────────

// My Cluster: a computer.
export const ComputerIcon = (): JSX.Element => (
    <svg viewBox='0 0 24 24' className='tl-sm-icon'>
        <rect x='2.5' y='3' width='19' height='13' rx='1.2' fill='#dfe8f6' stroke='#3b5a8f' />
        <rect x='4.2' y='4.7' width='15.6' height='9.6' fill='#2f6be0' />
        <path d='M4.2 4.7h15.6v3.5L4.2 12z' fill='#5d92f0' />
        <rect x='9' y='16' width='6' height='2.5' fill='#8a96ab' />
        <rect x='5.5' y='18.5' width='13' height='2.5' rx='1' fill='#c3cbd8' stroke='#5d6a82' strokeWidth='.6' />
    </svg>
)

// My Namespaces: two people, the users.
export const UsersIcon = (): JSX.Element => (
    <svg viewBox='0 0 24 24' className='tl-sm-icon'>
        <circle cx='15.5' cy='8' r='3.6' fill='#f2c79a' stroke='#8a5a2b' strokeWidth='.7' />
        <path d='M9.5 21c0-4 2.7-6.5 6-6.5s6 2.5 6 6.5z' fill='#3b8a3b' stroke='#1f5a1f' strokeWidth='.7' />
        <circle cx='8.5' cy='9' r='3.6' fill='#f7d4ad' stroke='#8a5a2b' strokeWidth='.7' />
        <path d='M2.5 22c0-4 2.7-6.5 6-6.5s6 2.5 6 6.5z' fill='#2f6be0' stroke='#1d438f' strokeWidth='.7' />
    </svg>
)

// Help and Support: a blue question mark.
export const HelpIcon = (): JSX.Element => (
    <svg viewBox='0 0 24 24' className='tl-sm-icon'>
        <circle cx='12' cy='12' r='10' fill='#2f6be0' stroke='#1d438f' />
        <path d='M9 9.3a3 3 0 1 1 4.4 2.7c-.9.5-1.4 1-1.4 2.2' fill='none' stroke='#fff' strokeWidth='2.2' strokeLinecap='round' />
        <circle cx='12' cy='17.6' r='1.3' fill='#fff' />
    </svg>
)

// Log Off: a key on an orange square.
export const LogOffIcon = (): JSX.Element => (
    <svg viewBox='0 0 24 24' className='tl-sm-foot-icon'>
        <rect x='1' y='1' width='22' height='22' rx='3' fill='#f0a030' stroke='#fff' strokeWidth='1.2' />
        <circle cx='9' cy='9' r='3.6' fill='none' stroke='#fff' strokeWidth='2' />
        <path d='M11.6 11.6l6.5 6.5M15.5 15.5l1.8-1.8M17.3 17.3l1.8-1.8' stroke='#fff' strokeWidth='2' strokeLinecap='round' />
    </svg>
)

// Turn Off Computer: the power symbol on a red square.
export const TurnOffIcon = (): JSX.Element => (
    <svg viewBox='0 0 24 24' className='tl-sm-foot-icon'>
        <rect x='1' y='1' width='22' height='22' rx='3' fill='#e0441e' stroke='#fff' strokeWidth='1.2' />
        <path d='M8.2 7.5a6 6 0 1 0 7.6 0' fill='none' stroke='#fff' strokeWidth='2.2' strokeLinecap='round' />
        <path d='M12 4.5v7' stroke='#fff' strokeWidth='2.2' strokeLinecap='round' />
    </svg>
)

// Control Panel: a window with a sheet of settings on it (its title bar's, and the Start menu's).
export const ControlPanelIcon = ({ title }: { title?: boolean }): JSX.Element => (
    <svg viewBox='0 0 24 24' className={title ? 'tl-title-icon' : 'tl-sm-icon'}>
        <rect x='2' y='3' width='20' height='17' rx='1.5' fill='#fff' stroke='#3b5a8f' />
        <rect x='2' y='3' width='20' height='4' rx='1.5' fill='#2f6be0' />
        <path d='M6 11h8M6 15h12' stroke='#9aaac5' strokeWidth='1.6' />
        <circle cx='17' cy='11' r='2' fill='#3c9a3c' />
    </svg>
)

// The 3270 Terminal's: a green-screen terminal.
export const TerminalIcon = (): JSX.Element => (
    <svg viewBox='0 0 16 16' className='tl-title-icon'>
        <rect x='1' y='1.5' width='14' height='10.5' rx='1' fill='#c8ccd4' stroke='#4d5666' />
        <rect x='2.5' y='3' width='11' height='7.5' fill='#06160a' />
        <path d='M3.8 5h4M3.8 7h6M3.8 9h2.5' stroke='#2fe04a' strokeWidth='.9' />
        <rect x='3' y='12' width='10' height='2.6' rx='.6' fill='#9aa2b0' stroke='#4d5666' strokeWidth='.5' />
    </svg>
)

// All Programs: the green arrow.
export const GreenArrow = (): JSX.Element => (
    <svg viewBox='0 0 16 16' className='tl-sm-arrow'>
        <rect x='.5' y='.5' width='15' height='15' rx='2' fill='#3c9a3c' stroke='#2a6e2a' />
        <path d='M6 3.5l5 4.5-5 4.5z' fill='#fff' />
    </svg>
)

export const CheckMark = (): JSX.Element => (
    <svg viewBox='0 0 9 9'>
        <path d='M1 4.5 L3.5 7 L8 1.5' stroke='#21a121' strokeWidth='2' fill='none' />
    </svg>
)

export const MenuCheck = (): JSX.Element => (
    <svg viewBox='0 0 10 10' className='tl-menu-check'>
        <path d='M1.5 5 L4 7.5 L8.5 2' stroke='currentColor' strokeWidth='1.8' fill='none' />
    </svg>
)

export const MenuRadio = (): JSX.Element => (
    <svg viewBox='0 0 10 10' className='tl-menu-check'>
        <circle cx='5' cy='5' r='2.5' fill='currentColor' />
    </svg>
)

export const MinimizeGlyph = (): JSX.Element => (
    <svg viewBox='0 0 13 13'><rect x='3' y='9' width='6' height='2' fill='#fff' /></svg>
)

export const MaximizeGlyph = (): JSX.Element => (
    <svg viewBox='0 0 13 13'><rect x='2.5' y='2.5' width='8' height='8' fill='none' stroke='#fff' strokeWidth='1' /><rect x='2' y='2' width='9' height='2' fill='#fff' /></svg>
)

export const RestoreGlyph = (): JSX.Element => (
    <svg viewBox='0 0 13 13'>
        <rect x='4.5' y='1.5' width='7' height='6' fill='none' stroke='#fff' /><rect x='4' y='1' width='8' height='2' fill='#fff' />
        <rect x='1.5' y='5.5' width='7' height='6' fill='#1f5bd8' stroke='#fff' /><rect x='1' y='5' width='8' height='2' fill='#fff' />
    </svg>
)

export const CloseGlyph = (): JSX.Element => (
    <svg viewBox='0 0 13 13'><path d='M3 3 L10 10 M10 3 L3 10' stroke='#fff' strokeWidth='2' /></svg>
)
