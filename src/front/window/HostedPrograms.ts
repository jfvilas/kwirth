import { MagnifyLogo, PwaIcon } from '../luna/LunaIcons'

// The programs KubernetesXP runs from other plugins (D31): where they go in All Programs, what they are called, their icon.
export interface IHostedProgram {
    channelId: string
    title: string
    group?: 'Games'
    icon?: () => JSX.Element                    // none: the program's generic icon
}

// The games are the public ones (jfvilas); the ZX Spectrum is IRIA's, run only when it is installed — no code of it here.
export const HOSTED_PROGRAMS: IHostedProgram[] = [
    { channelId: 'magnify', title: 'Magnify', icon: MagnifyLogo },
    { channelId: 'spectrum', title: 'ZX Spectrum emulator' },
    { channelId: 'webamp', title: 'Webamp' },
    { channelId: 'asteroids', title: 'Asteroids', group: 'Games' },
    { channelId: 'pacman', title: 'Pac-Man', group: 'Games' },
    { channelId: 'rallyx', title: 'Rally-X', group: 'Games' },
    { channelId: 'depthcharge', title: 'Depth Charge', group: 'Games' }
]

// A program's icon, for its menu entry, its window and its taskbar button
export const programIcon = (channelId: string): JSX.Element => (HOSTED_PROGRAMS.find(p => p.channelId === channelId)?.icon ?? PwaIcon)()
