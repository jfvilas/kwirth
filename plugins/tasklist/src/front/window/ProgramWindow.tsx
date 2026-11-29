import React, { useEffect, useState } from 'react'
import type { IChannelSettings } from '@kwirthmagnify/kwirth-common-front'
import { TasklistSession } from '../TasklistSession'
import { IProgramWindow } from '../TasklistSessionTypes'
import { programIcon } from './HostedPrograms'
import { LunaWindow } from '../luna/LunaWindow'

export const PROGRAM_WIDTH = 760
export const PROGRAM_HEIGHT = 580

export interface IProgramWindowProps {
    session: TasklistSession
    program: IProgramWindow
    desktop: HTMLElement | null
    desktopWidth: number
    desktopHeight: number
    zIndex: number
}

/*
    Another plugin's program in an XP window (D31): the ZX Spectrum, a game. On opening, the program's own setup
    dialog — its own, so it looks like Kwirth's — and, once it is answered, the program started inside the window; a
    program with no setup starts at once. Cancelling the setup closes the window. The program draws in full screen,
    and the box it is drawn in (the same transform as the terminals') keeps it inside the window.
*/
export const ProgramWindow: React.FC<IProgramWindowProps> = ({ session, program, desktop, desktopWidth, desktopHeight, zIndex }) => {
    const embedded = session.programSessions.get(program.id)
    const [ready, setReady] = useState(false)
    const { id } = program

    // the channel's own init first: its setup shows the defaults it leaves
    useEffect(() => {
        if (!embedded || program.started) return
        let alive = true
        void embedded.init().then(() => {
            if (!alive) return
            if (embedded.channel.requirements.setup) setReady(true)
            else void session.startProgram(id, {})
        })
        return () => { alive = false }
    }, [embedded, program.started, id, session])

    if (!embedded) return null
    const Setup = embedded.channel.SetupDialog
    const Content = embedded.channel.TabContent
    const setupClosed = (_channel: unknown, settings: IChannelSettings, start: boolean) => {
        if (start) void session.startProgram(id, settings.channelInstanceConfig ?? {}, settings.channelConfig)
        else session.closeProgram(id)
    }

    return (
        <LunaWindow title={program.title} icon={programIcon(program.channelId)} frame={program.frame} firstWidth={PROGRAM_WIDTH} firstHeight={PROGRAM_HEIGHT}
            desktop={desktop} desktopWidth={desktopWidth} desktopHeight={desktopHeight} active={session.activeWindow() === id} zIndex={zIndex}
            onFrame={patch => session.setFrame(id, patch)} onActivate={() => session.activate(id)} onClose={() => session.closeProgram(id)}
            testId={`tl-program-${program.channelId}`}>
            <div className='tl-frame tl-term'>
                <div className='tl-term-screen tl-program-screen' data-testid='tl-program-screen'>
                    {program.started
                        ? <Content channelObject={embedded.channelObject} />
                        : <div className='tl-term-off'>Starting {program.title}...</div>}
                </div>
            </div>
            {/* the program's own setup: a dialog of its own, over everything, as Kwirth shows it when a tab starts */}
            {!program.started && ready && <Setup channel={embedded.channel} channelObject={embedded.channelObject}
                setupConfig={{ channelId: embedded.channel.channelId, channelConfig: embedded.channelObject.config, channelInstanceConfig: embedded.channelObject.instanceConfig }}
                onChannelSetupClosed={setupClosed} />}
        </LunaWindow>
    )
}
