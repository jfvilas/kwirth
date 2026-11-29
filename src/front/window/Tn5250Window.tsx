import React, { useState } from 'react'
import type { IChannelObject } from '@kwirthmagnify/kwirth-common-front'
import { TasklistSession } from '../TasklistSession'
import { ITerminalConnect, TN5250_WINDOW } from '../TasklistSessionTypes'
import { Button, Dialog, IMenuBarEntry, MenuBar } from '../luna/LunaControls'
import { TerminalIcon } from '../luna/LunaIcons'
import { LunaWindow } from '../luna/LunaWindow'
import { EmbeddedChannel } from '../EmbeddedChannel'

export const TN5250_WIDTH = 760
export const TN5250_HEIGHT = 540
// the plugin the 5250 Terminal runs (D30): WRKACTJOB, when it is installed
export const WRKACTJOB_CHANNEL = 'wrkactjob'

const MODELS: { value: ITerminalConnect['model']; label: string }[] = [
    { value: '24x80', label: '3179-2 (24x80)' },
    { value: '27x132', label: '3477-FC (27x132)' }
]
const DISPLAYS: { value: ITerminalConnect['display']; label: string }[] = [
    { value: 'color', label: 'Colour' },
    { value: 'green', label: 'Green monochrome (5251)' }
]

const disabled = (label: string, items: string[]) => ({ label, items: items.map(i => i ? { label: i, disabled: true } : {}) })

// Open: the session's model and display, as WRKACTJOB's own setup asks them.
const OpenDialog: React.FC<{ last?: ITerminalConnect; onOpen: (c: ITerminalConnect) => void; onClose: () => void }> = ({ last, onOpen, onClose }) => {
    const [model, setModel] = useState<ITerminalConnect['model']>(last?.model ?? '24x80')
    const [display, setDisplay] = useState<ITerminalConnect['display']>(last?.display ?? 'color')
    return (
        <Dialog title='Open session' onClose={onClose} testId='tl-tn5250-open'>
            <div style={{ width: 300 }}>
                <div>The session connects to WRKACTJOB on this cluster.</div>
                <fieldset className='tl-group tl-term-fieldset'>
                    <legend className='tl-group-label'>Screen</legend>
                    {MODELS.map(m => <label key={m.value} className='tl-radio'><input type='radio' name='model' checked={model === m.value} onChange={() => setModel(m.value)} />{m.label}</label>)}
                </fieldset>
                <fieldset className='tl-group tl-term-fieldset'>
                    <legend className='tl-group-label'>Display</legend>
                    {DISPLAYS.map(d => <label key={d.value} className='tl-radio'><input type='radio' name='display' checked={display === d.value} onChange={() => setDisplay(d.value)} />{d.label}</label>)}
                </fieldset>
                <div className='tl-buttons'>
                    <Button label='Open' onClick={() => { onClose(); onOpen({ model, display }) }} autoFocus />
                    <Button label='Cancel' onClick={onClose} />
                </div>
            </div>
        </Dialog>
    )
}

export interface ITn5250WindowProps {
    session: TasklistSession
    host: IChannelObject
    desktop: HTMLElement | null
    desktopWidth: number
    desktopHeight: number
    zIndex: number
}

/*
    The 5250 Terminal (D30): a TN5250 emulator's window — the menus, the toolbar of Mocha's (Open, Close, Cut, Copy,
    Paste, Print, About, Dup, Clear, Erase, Attn, Sysreq, Help, Hex) and its status bar, ONLINE — whose screen is the
    WRKACTJOB plugin, run inside as the 3270 Terminal runs SDSF. Open connects, Close disconnects; the keys of the bar
    that are the 5250's own are shown, and the terminal's keyboard is where they are pressed.
*/
export const Tn5250Window: React.FC<ITn5250WindowProps> = ({ session, host, desktop, desktopWidth, desktopHeight, zIndex }) => {
    const [dialog, setDialog] = useState<JSX.Element>()
    const embedded = session.tn5250Session
    const connected = !!embedded
    const ctor = host.frontChannels?.get(WRKACTJOB_CHANNEL)
    const open = (c: ITerminalConnect) => {
        if (!ctor) return
        void session.connectTerminal(TN5250_WINDOW, new EmbeddedChannel(ctor, host, session.changed), c)
    }
    const askOpen = () => setDialog(<OpenDialog last={session.tn5250.connect} onOpen={open} onClose={() => setDialog(undefined)} />)
    const disconnect = () => session.disconnectTerminal(TN5250_WINDOW)

    const menus: IMenuBarEntry[] = [
        { label: 'File', items: [{ label: 'Open...', disabled: connected || !ctor, onClick: askOpen }, { label: 'Close', disabled: !connected, onClick: disconnect }, {}, { label: 'Print', disabled: true }] },
        disabled('Edit', ['Cut', 'Copy', 'Paste']),
        disabled('View', ['Toolbar', 'Status Bar', 'Font...']),
        disabled('Settings', ['Keyboard...', 'Colours...']),
        disabled('Help', ['About'])
    ]
    const tool = (label: string, onClick?: () => void) =>
        <span key={label} className={'tl-cp-tool tl-mocha-tool' + (onClick ? '' : ' tl-disabled')} role='button' aria-label={label} aria-disabled={!onClick} onClick={onClick}>{label}</span>
    const ChannelContent = embedded?.channel.TabContent

    return (
        <LunaWindow title={`5250 Terminal - ${connected ? 'WRKACTJOB' : 'Not connected'}`} icon={<TerminalIcon />} frame={session.tn5250.frame}
            firstWidth={TN5250_WIDTH} firstHeight={TN5250_HEIGHT} desktop={desktop} desktopWidth={desktopWidth} desktopHeight={desktopHeight}
            active={session.activeWindow() === TN5250_WINDOW} zIndex={zIndex}
            onFrame={patch => session.setFrame(TN5250_WINDOW, patch)} onActivate={() => session.activate(TN5250_WINDOW)}
            onClose={() => session.closeTerminal(TN5250_WINDOW)} testId='tl-tn5250'>
            <div className='tl-frame tl-term'>
                <MenuBar entries={menus} />
                <div className='tl-term-toolbar'>
                    {tool('Open', connected || !ctor ? undefined : askOpen)}
                    {tool('Close', connected ? disconnect : undefined)}
                    {['Cut', 'Copy', 'Paste', 'Print', 'About', 'Dup', 'Clear', 'Erase', 'Attn', 'Sysreq', 'Help', 'Hex'].map(t => tool(t))}
                </div>
                <div className='tl-term-screen' data-testid='tl-tn5250-screen'>
                    {ChannelContent && embedded
                        ? <ChannelContent channelObject={embedded.channelObject} />
                        : <div className='tl-term-off'>{ctor ? 'Not connected. File → Open... starts WRKACTJOB.' : 'WRKACTJOB is not installed in this Kwirth.'}</div>}
                </div>
                <div className='tl-status' data-testid='tl-tn5250-status'>
                    <div className='tl-status-panel' style={{ flex: 1 }} />
                    <div className='tl-status-panel' style={{ width: 80, textAlign: 'center' }}>{connected ? 'ONLINE' : 'OFFLINE'}</div>
                    <div className='tl-status-panel' style={{ width: 110 }}>{connected ? MODELS.find(m => m.value === session.tn5250.connect?.model)?.label : ''}</div>
                    {!session.tn5250.frame.maximized && <span className='tl-grip' />}
                </div>
            </div>
            {dialog}
        </LunaWindow>
    )
}
