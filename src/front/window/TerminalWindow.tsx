import React, { useState } from 'react'
import type { IChannelObject } from '@kwirthmagnify/kwirth-common-front'
import { TasklistSession } from '../TasklistSession'
import { ITerminalConnect, TERMINAL_WINDOW } from '../TasklistSessionTypes'
import { Button, Dialog, IMenuBarEntry, MenuBar } from '../luna/LunaControls'
import { TerminalIcon } from '../luna/LunaIcons'
import { LunaWindow } from '../luna/LunaWindow'
import { EmbeddedChannel } from '../EmbeddedChannel'

export const TERMINAL_WIDTH = 760
export const TERMINAL_HEIGHT = 560
// the plugin the terminal runs (D25): SDSF, when it is installed
export const SDSF_CHANNEL = 'sdsf'

const MODELS: { value: ITerminalConnect['model']; label: string }[] = [
    { value: 'model2', label: '3278 Model 2 (24x80)' },
    { value: 'model3', label: '3278 Model 3 (32x80)' },
    { value: 'model5', label: '3278 Model 5 (27x132)' }
]
const DISPLAYS: { value: ITerminalConnect['display']; label: string }[] = [
    { value: 'color', label: 'Colour (3279)' },
    { value: 'green', label: 'Green phosphor (3278)' }
]

const disabled = (label: string, items: string[]) => ({ label, items: items.map(i => i ? { label: i, disabled: true } : {}) })

// Session → Connect: the terminal's model and display, as the emulator's session properties ask them.
const ConnectDialog: React.FC<{ last?: ITerminalConnect; onConnect: (c: ITerminalConnect) => void; onClose: () => void }> = ({ last, onConnect, onClose }) => {
    const [model, setModel] = useState<ITerminalConnect['model']>(last?.model ?? 'model3')
    const [display, setDisplay] = useState<ITerminalConnect['display']>(last?.display ?? 'color')
    return (
        <Dialog title='Connect' onClose={onClose} testId='tl-term-connect'>
            <div style={{ width: 320 }}>
                <div>Session A connects to SDSF on this cluster.</div>
                <fieldset className='tl-group tl-term-fieldset'>
                    <legend className='tl-group-label'>Terminal model</legend>
                    {MODELS.map(m => (
                        <label key={m.value} className='tl-radio'><input type='radio' name='model' checked={model === m.value} onChange={() => setModel(m.value)} />{m.label}</label>
                    ))}
                </fieldset>
                <fieldset className='tl-group tl-term-fieldset'>
                    <legend className='tl-group-label'>Display</legend>
                    {DISPLAYS.map(d => (
                        <label key={d.value} className='tl-radio'><input type='radio' name='display' checked={display === d.value} onChange={() => setDisplay(d.value)} />{d.label}</label>
                    ))}
                </fieldset>
                <div className='tl-buttons'>
                    <Button label='Connect' onClick={() => { onClose(); onConnect({ model, display }) }} autoFocus />
                    <Button label='Cancel' onClick={onClose} />
                </div>
            </div>
        </Dialog>
    )
}

export interface ITerminalWindowProps {
    session: TasklistSession
    host: IChannelObject                   // KubernetesXP's channelObject: the channels the core lends, the cluster, the key
    desktop: HTMLElement | null
    desktopWidth: number
    desktopHeight: number
    zIndex: number
}

/*
    The 3270 Terminal (D25): a standard XP window with an emulator's menus, toolbar and status bar, whose screen is
    SDSF itself — the SDSF plugin, run inside (as Magnify runs its windows' channels). Session → Connect asks the model
    and display (SDSF's own setup), Disconnect stops it; closing the window disconnects. SDSF's terminal goes full
    screen, and the screen box (a transform on it) makes that 'fixed' its own: it fills the window and nothing else.
*/
export const TerminalWindow: React.FC<ITerminalWindowProps> = ({ session, host, desktop, desktopWidth, desktopHeight, zIndex }) => {
    const [dialog, setDialog] = useState<JSX.Element>()
    const embedded = session.terminalSession
    const connected = !!embedded
    const ctor = host.frontChannels?.get(SDSF_CHANNEL)
    const connect = (c: ITerminalConnect) => {
        if (!ctor) return
        void session.connectTerminal(TERMINAL_WINDOW, new EmbeddedChannel(ctor, host, session.changed), c)
    }
    const askConnect = () => setDialog(<ConnectDialog last={session.terminal.connect} onConnect={connect} onClose={() => setDialog(undefined)} />)
    const model = MODELS.find(m => m.value === session.terminal.connect?.model)?.label.replace(/^3278 /, '') ?? ''

    const menus: IMenuBarEntry[] = [
        disabled('File', ['New Session', 'Open Session...', 'Save Session', '', 'Print Screen']),
        disabled('Edit', ['Copy', 'Paste', '', 'Select All']),
        disabled('View', ['Toolbar', 'Status Bar', '', 'Font...']),
        {
            label: 'Session', items: [
                { label: 'Connect...', disabled: connected || !ctor, onClick: askConnect },
                { label: 'Disconnect', disabled: !connected, onClick: () => session.disconnectTerminal(TERMINAL_WINDOW) }
            ]
        },
        disabled('Transfer', ['Send File to Host...', 'Receive File from Host...']),
        disabled('Macro', ['Record', 'Play...']),
        disabled('Settings', ['Keyboard Mapping...', 'Colours...']),
        disabled('Help', ['Help Topics'])
    ]
    const ChannelContent = embedded?.channel.TabContent

    return (
        <LunaWindow title={`3270 Terminal - Session A - ${connected ? 'SDSF' : 'Not connected'}`} icon={<TerminalIcon />} frame={session.terminal.frame}
            firstWidth={TERMINAL_WIDTH} firstHeight={TERMINAL_HEIGHT} desktop={desktop} desktopWidth={desktopWidth} desktopHeight={desktopHeight}
            active={session.activeWindow() === TERMINAL_WINDOW} zIndex={zIndex}
            onFrame={patch => session.setFrame(TERMINAL_WINDOW, patch)} onActivate={() => session.activate(TERMINAL_WINDOW)}
            onClose={() => session.closeTerminal(TERMINAL_WINDOW)} testId='tl-terminal'>
            <div className='tl-frame tl-term'>
                <MenuBar entries={menus} />
                <div className='tl-term-toolbar'>
                    <span className={'tl-cp-tool' + (connected || !ctor ? ' tl-disabled' : '')} role='button' aria-label='Connect'
                        aria-disabled={connected || !ctor} onClick={connected || !ctor ? undefined : askConnect}>Connect</span>
                    <span className={'tl-cp-tool' + (connected ? '' : ' tl-disabled')} role='button' aria-label='Disconnect'
                        aria-disabled={!connected} onClick={connected ? () => session.disconnectTerminal(TERMINAL_WINDOW) : undefined}>Disconnect</span>
                    {['Copy', 'Paste', 'Print'].map(b => <span key={b} className='tl-cp-tool tl-disabled' role='button' aria-label={b} aria-disabled='true'>{b}</span>)}
                </div>
                <div className='tl-term-screen' data-testid='tl-term-screen'>
                    {ChannelContent && embedded
                        ? <ChannelContent channelObject={embedded.channelObject} />
                        : <div className='tl-term-off'>{ctor ? 'Not connected. Session → Connect... opens SDSF.' : 'SDSF is not installed in this Kwirth.'}</div>}
                </div>
                <div className='tl-status' data-testid='tl-term-status'>
                    <div className='tl-status-panel' style={{ flex: 1 }}>{connected ? `Connected to ${session.cluster}` : 'Not connected'}</div>
                    <div className='tl-status-panel' style={{ width: 150 }}>{connected ? model : ''}</div>
                    <div className='tl-status-panel' style={{ width: 40 }}>OVR</div>
                    {!session.terminal.frame.maximized && <span className='tl-grip' />}
                </div>
            </div>
            {dialog}
        </LunaWindow>
    )
}
