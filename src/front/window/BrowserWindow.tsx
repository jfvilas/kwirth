import React, { useEffect, useRef, useState } from 'react'
import RFB from '@novnc/novnc/core/rfb'
import { EBrowserKey, ETasklistCommand } from '../../common/TasklistTypes'
import { ChannelSocket } from '../ChannelSocket'
import { TasklistSession } from '../TasklistSession'
import { IBrowserWindow } from '../TasklistSessionTypes'
import { IMenuBarEntry, IMenuItem, MenuBar } from '../luna/LunaControls'
import { BrowserIcon, PwaIcon } from '../luna/LunaIcons'
import { LunaWindow } from '../luna/LunaWindow'
import { hostOf, normalizeUrl } from '../Urls'

export const BROWSER_WIDTH = 800
export const BROWSER_HEIGHT = 560
// a new browser pod may have to pull its image: its start is waited for longer than a command
export const BROWSER_OPEN_TIMEOUT_MS = 150000
// how often the page shown is asked for (its address and title), while the window shows it
export const BROWSER_STATE_MS = 2000
// how long the window has to stay the same size before its page is made that size
export const BROWSER_RESIZE_WAIT_MS = 300

// The window's title, and its taskbar button's: the PWA's name, or the page's title (its host until it has one)
export const browserTitle = (browser: IBrowserWindow): string =>
    browser.pwa ? browser.pwa.name : `${browser.title || (browser.url ? hostOf(browser.url) : 'about:blank')} - Web Browser`

// Where the window's screen is, for its status bar
enum EScreen {
    STARTING = 'starting',
    CONNECTING = 'connecting',
    READY = 'ready',
    FAILED = 'failed'
}

export interface IBrowserWindowProps {
    session: TasklistSession
    browser: IBrowserWindow
    desktop: HTMLElement | null
    desktopWidth: number
    desktopHeight: number
    zIndex: number
}

/*
    A browser window (D28, D33): a window of the user's own Chromium, running in a pod of the cluster, its page drawn
    here by noVNC — so every site loads, framed or not. The Web Browser has XP's menus, the Back / Forward / Refresh
    bar and the address bar; a PWA's window, only its page. Each XP window is a Chromium window of its own, and its
    page is the XP window's size: resizing the XP window resizes it, and its screen is connected again for the new
    size. The address bar and the title follow what Chromium says the page is.

    The screen's VNC goes through KubernetesXP's channel (ChannelSocket), never straight to the pod. While the window
    is not in front a transparent shield takes the click that brings it forward.
*/
export const BrowserWindow: React.FC<IBrowserWindowProps> = ({ session, browser, desktop, desktopWidth, desktopHeight, zIndex }) => {
    const { id, pwa } = browser
    const screenRef = useRef<HTMLDivElement>(null)
    const pageRef = useRef<HTMLDivElement>(null)
    const [screen, setScreen] = useState(EScreen.STARTING)
    const [message, setMessage] = useState<string>()
    const [address, setAddress] = useState(browser.url)
    const [editing, setEditing] = useState(false)
    useEffect(() => { if (!editing) setAddress(browser.url) }, [browser.url, editing])
    const active = session.activeWindow() === id

    /*
        The pod and this window's Chromium window, at the page's size and on its first address; then its screen. When
        the XP window changes size (and stays so a moment), the page is made that size and the screen connected again,
        as its clip has changed. Once per window.
    */
    useEffect(() => {
        let alive = true
        let rfb: RFB | undefined
        let stopListening: (() => void) | undefined
        let sequence = 0
        let size = ''
        let timer: ReturnType<typeof setTimeout> | undefined
        let observer: ResizeObserver | undefined
        const fail = (text: string) => {
            if (!alive) return
            setScreen(EScreen.FAILED)
            setMessage(text)
        }
        const sizeOf = () => ({ width: Math.floor(pageRef.current?.clientWidth ?? 0), height: Math.floor(pageRef.current?.clientHeight ?? 0) })
        const disconnect = () => {
            stopListening?.()
            stopListening = undefined
            // no longer the current one before it is let go: its 'disconnect' is not a lost connection
            const old = rfb
            rfb = undefined
            old?.disconnect()
        }
        const connect = async () => {
            disconnect()
            if (!screenRef.current) return
            const stream = `${id}-${Date.now().toString(36)}-${++sequence}`
            const socket = new ChannelSocket(vnc => session.browserInput(stream, vnc),
                () => void session.browserCommand({ command: ETasklistCommand.BROWSER_DISCONNECT, stream }))
            stopListening = session.onBrowserStream(stream, response => {
                if (response.command === ETasklistCommand.BROWSER_DATA) socket.received(response.vnc ?? '')
                else socket.ended('The browser closed the connection.')
            })
            const view = new RFB(screenRef.current, socket as unknown as WebSocket, { shared: true })
            view.scaleViewport = true
            view.resizeSession = false
            view.addEventListener('connect', () => { if (alive) { setScreen(EScreen.READY); setMessage(undefined) } })
            // a screen let go here (a new size, the window closed) is not a lost connection
            view.addEventListener('disconnect', () => { if (rfb === view) fail('The connection with your browser was lost: close the window and open it again.') })
            rfb = view
            const notConnected = await session.browserCommand({ command: ETasklistCommand.BROWSER_CONNECT, window: id, stream })
            if (notConnected) fail(notConnected)
        }
        const resized = async () => {
            const { width, height } = sizeOf()
            if (width <= 0 || height <= 0 || `${width}x${height}` === size) return
            size = `${width}x${height}`
            const notResized = await session.browserCommand({ command: ETasklistCommand.BROWSER_RESIZE, window: id, width, height })
            if (!alive) return
            if (notResized) { setMessage(notResized); return }
            await connect()
        }
        const start = async () => {
            const { width, height } = sizeOf()
            size = `${width}x${height}`
            const notOpened = await session.browserCommand({ command: ETasklistCommand.BROWSER_OPEN, window: id, url: browser.url, width, height }, BROWSER_OPEN_TIMEOUT_MS)
            if (!alive) return
            if (notOpened) { fail(notOpened); return }
            setScreen(EScreen.CONNECTING)
            await connect()
            if (!alive || !pageRef.current) return
            observer = new ResizeObserver(() => {
                clearTimeout(timer)
                timer = setTimeout(() => void resized(), BROWSER_RESIZE_WAIT_MS)
            })
            observer.observe(pageRef.current)
        }
        void start()
        return () => {
            alive = false
            clearTimeout(timer)
            observer?.disconnect()
            disconnect()
        }
    // once per window: the address it opens on is read when it opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id, session])

    // What Chromium shows: the address bar and the title follow it.
    useEffect(() => {
        if (screen !== EScreen.READY) return
        const timer = setInterval(() => {
            void session.request({ command: ETasklistCommand.BROWSER_STATE, window: id }).then(r => {
                if (r.ok) session.setPage(id, r.url ?? '', r.title ?? '')
            }).catch(() => { /* the next one will say */ })
        }, BROWSER_STATE_MS)
        return () => clearInterval(timer)
    }, [screen, id, session])

    const go = (text: string) => {
        const url = normalizeUrl(text)
        if (!url) { setMessage('Only http and https addresses can be opened.'); return }
        setMessage(undefined)
        setEditing(false)
        void session.navigate(id, url).then(setMessage)
    }
    const key = (k: EBrowserKey) => { void session.browserKey(id, k).then(setMessage) }
    const ready = screen === EScreen.READY
    const title = browserTitle(browser)
    const favorites: IMenuItem[] = session.pwas.length === 0
        ? [{ label: '(no programs added)', disabled: true }]
        : session.pwas.map(p => ({ label: p.name, onClick: () => void session.navigate(id, p.url).then(setMessage) }))
    const menus: IMenuBarEntry[] = [
        { label: 'File', items: [{ label: 'New Window', onClick: () => session.openBrowser() }, {}, { label: 'Close', onClick: () => session.closeBrowser(id) }] },
        { label: 'Edit', items: [{ label: 'Select All', disabled: true }] },
        { label: 'View', items: [{ label: 'Refresh', disabled: !ready, onClick: () => key(EBrowserKey.RELOAD) }] },
        { label: 'Favorites', items: favorites },
        { label: 'Tools', items: [{ label: 'Internet Options...', disabled: true }] },
        { label: 'Help', items: [{ label: 'About', disabled: true }] }
    ]
    const tool = (label: string, k: EBrowserKey) => (
        <span className={'tl-cp-tool' + (ready ? '' : ' tl-disabled')} role='button' aria-label={label} aria-disabled={!ready}
            onClick={() => { if (ready) key(k) }}>{label}</span>
    )
    const status = message ?? (screen === EScreen.STARTING ? 'Starting your browser...' : screen === EScreen.CONNECTING ? 'Connecting...' : 'Done')

    return (
        <LunaWindow title={title} icon={pwa ? <PwaIcon /> : <BrowserIcon />} frame={browser.frame} firstWidth={BROWSER_WIDTH} firstHeight={BROWSER_HEIGHT}
            desktop={desktop} desktopWidth={desktopWidth} desktopHeight={desktopHeight} active={active} zIndex={zIndex}
            onFrame={patch => session.setFrame(id, patch)} onActivate={() => session.activate(id)} onClose={() => session.closeBrowser(id)}
            testId={pwa ? `tl-pwa-${pwa.id}` : 'tl-browser'}>
            <div className='tl-frame tl-browser'>
                {!pwa && <>
                    <MenuBar entries={menus} />
                    <div className='tl-term-toolbar'>
                        {tool('Back', EBrowserKey.BACK)}
                        {tool('Forward', EBrowserKey.FORWARD)}
                        {tool('Refresh', EBrowserKey.RELOAD)}
                    </div>
                    <div className='tl-cp-address'>
                        <span className='tl-cp-address-label'>Address</span>
                        <input className='tl-input tl-browser-address' value={address} aria-label='Address' spellCheck={false}
                            placeholder='Type an address (http or https)' onFocus={() => setEditing(true)} onBlur={() => setEditing(false)}
                            onChange={e => setAddress(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') go(address) }} />
                        <span className='tl-cp-go' role='button' aria-label='Go' onMouseDown={e => e.preventDefault()} onClick={() => go(address)}>Go</span>
                    </div>
                </>}
                <div className='tl-browser-page' data-testid='tl-browser-page' data-screen={screen} ref={pageRef}>
                    <div className='tl-browser-screen' ref={screenRef} />
                    {screen !== EScreen.READY && <div className='tl-browser-blank'>{status}</div>}
                    {!active && <div className='tl-browser-shield' onMouseDown={() => session.activate(id)} />}
                </div>
                <div className='tl-status'>
                    <div className='tl-status-panel' style={{ flex: 1 }} data-testid='tl-browser-status'>{status}</div>
                    {!browser.frame.maximized && <span className='tl-grip' />}
                </div>
            </div>
        </LunaWindow>
    )
}
