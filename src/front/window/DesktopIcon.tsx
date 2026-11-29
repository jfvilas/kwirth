import React, { useRef, useState } from 'react'
import { IDesktopIconPosition } from '../TasklistSessionTypes'

// A desktop icon's box: the picture over its name (see .tl-desk-icon)
export const DESKTOP_ICON_WIDTH = 76
export const DESKTOP_ICON_HEIGHT = 56
const MARGIN = 8
// how far the mouse must go, held down, before a click becomes a drag (XP's own drag threshold)
const DRAG_THRESHOLD = 4

export interface IDesktopIconProps {
    label: string
    icon: JSX.Element
    position?: IDesktopIconPosition        // where the user left it; none: the desktop's bottom right corner
    desktopWidth: number
    desktopHeight: number
    selected: boolean
    testId: string
    full?: boolean                          // the Recycle Bin's, for the e2e
    onSelect: () => void
    onOpen: () => void
    onContextMenu: (x: number, y: number) => void
    onMove: (position: IDesktopIconPosition) => void
}

// An icon on the desktop, kept whole inside it (the desktop may have shrunk since it was left there)
const clamp = (p: IDesktopIconPosition, width: number, height: number): IDesktopIconPosition => ({
    x: Math.max(0, Math.min(p.x, width - DESKTOP_ICON_WIDTH)),
    y: Math.max(0, Math.min(p.y, height - DESKTOP_ICON_HEIGHT))
})

/*
    An XP desktop icon (D34): a click selects it, a double click opens it, the right button gives its menu, and held
    down it is dragged anywhere on the desktop, where it stays — the user's preferences remember it.
*/
export const DesktopIcon: React.FC<IDesktopIconProps> = props => {
    const { label, icon, position, desktopWidth, desktopHeight, selected, testId, full } = props
    const home = { x: desktopWidth - DESKTOP_ICON_WIDTH - MARGIN, y: desktopHeight - DESKTOP_ICON_HEIGHT - MARGIN }
    const [dragged, setDragged] = useState<IDesktopIconPosition>()
    const drag = useRef<{ startX: number; startY: number; from: IDesktopIconPosition; moving: boolean }>()
    const at = clamp(dragged ?? position ?? home, desktopWidth, desktopHeight)

    const down = (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return
        props.onSelect()
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { startX: e.clientX, startY: e.clientY, from: at, moving: false }
    }
    const move = (e: React.PointerEvent<HTMLDivElement>) => {
        const d = drag.current
        if (!d) return
        const dx = e.clientX - d.startX
        const dy = e.clientY - d.startY
        if (!d.moving && Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) return
        d.moving = true
        setDragged(clamp({ x: d.from.x + dx, y: d.from.y + dy }, desktopWidth, desktopHeight))
    }
    const up = (e: React.PointerEvent<HTMLDivElement>) => {
        const d = drag.current
        drag.current = undefined
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
        if (d?.moving && dragged) props.onMove(dragged)
        setDragged(undefined)
    }

    return (
        <div className={`tl-desk-icon${selected ? ' tl-selected' : ''}${dragged ? ' tl-dragging' : ''}`} style={{ left: at.x, top: at.y }}
            data-testid={testId} data-full={full} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
            onDoubleClick={props.onOpen}
            onContextMenu={e => {
                e.preventDefault()
                props.onSelect()
                props.onContextMenu(e.clientX, e.clientY)
            }}>
            {icon}
            <span className='tl-desk-icon-label'>{label}</span>
        </div>
    )
}
