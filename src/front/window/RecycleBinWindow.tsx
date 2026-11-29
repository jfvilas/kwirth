import React, { useState } from 'react'
import { TasklistSession } from '../TasklistSession'
import { IRecycledItem, RECYCLE_BIN_WINDOW } from '../TasklistSessionTypes'
import { IListColumn, IMenuBarEntry, ListView, MenuBar } from '../luna/LunaControls'
import { KubernetesLogo, RecycleBinIcon } from '../luna/LunaIcons'
import { LunaWindow } from '../luna/LunaWindow'
import { listState } from './ListState'

export const RECYCLE_BIN_WIDTH = 600
export const RECYCLE_BIN_HEIGHT = 380

// XP's: month/day/year and the time with AM/PM
const when = (date: Date): string =>
    date.toLocaleString('en-US', { month: 'numeric', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(',', '')

// The Recycle Bin's Details view, as XP had it
const COLUMNS: IListColumn<IRecycledItem>[] = [
    { key: 'name', label: 'Name', width: 170, text: r => r.name, sortValue: r => r.name },
    { key: 'location', label: 'Original Location', width: 140, text: r => r.namespace, sortValue: r => r.namespace },
    { key: 'deleted', label: 'Date Deleted', width: 140, text: r => when(r.deleted), sortValue: r => r.deleted.getTime() },
    { key: 'type', label: 'Type', width: 100, text: r => r.kind, sortValue: r => r.kind }
]

// A row's key: what it was, where, and when it went
const itemKey = (r: IRecycledItem): string => `${r.kind}/${r.namespace}/${r.name}/${r.deleted.getTime()}`

export interface IRecycleBinWindowProps {
    session: TasklistSession
    desktop: HTMLElement | null
    desktopWidth: number
    desktopHeight: number
    zIndex: number
    onEmpty: () => void                 // Empty Recycle Bin: asks first, as XP
}

/*
    XP's Recycle Bin (D32), an Explorer window as the Control Panel's: what was deleted from KubernetesXP in this
    session, in its Details view. File → Empty Recycle Bin forgets it; Restore is never there to be had, since what
    Kubernetes deleted does not come back.
*/
export const RecycleBinWindow: React.FC<IRecycleBinWindowProps> = ({ session, desktop, desktopWidth, desktopHeight, zIndex, onEmpty }) => {
    const [selected, setSelected] = useState<string[]>([])
    const full = session.recycled.length > 0
    const disabled = (label: string, items: string[]) => ({ label, items: items.map(i => i ? { label: i, disabled: true } : {}) })
    const menus: IMenuBarEntry[] = [
        { label: 'File', items: [
            { label: 'Empty Recycle Bin', disabled: !full, onClick: onEmpty },
            { label: 'Restore', disabled: true },
            {},
            { label: 'Close', onClick: session.closeRecycleBin }
        ] },
        disabled('Edit', ['Undo', '', 'Select All', 'Invert Selection']),
        disabled('View', ['Toolbars', 'Status Bar', '', 'Thumbnails', 'Tiles', 'Icons', 'List', 'Details', '', 'Refresh']),
        disabled('Favorites', ['Add to Favorites...', 'Organize Favorites...']),
        disabled('Tools', ['Map Network Drive...', 'Folder Options...']),
        disabled('Help', ['Help and Support Center'])
    ]
    return (
        <LunaWindow title='Recycle Bin' icon={<RecycleBinIcon full={full} title />} frame={session.recycleBin} firstWidth={RECYCLE_BIN_WIDTH} firstHeight={RECYCLE_BIN_HEIGHT}
            desktop={desktop} desktopWidth={desktopWidth} desktopHeight={desktopHeight} active={session.activeWindow() === RECYCLE_BIN_WINDOW} zIndex={zIndex}
            onFrame={patch => session.setFrame(RECYCLE_BIN_WINDOW, patch)} onActivate={() => session.activate(RECYCLE_BIN_WINDOW)}
            onClose={session.closeRecycleBin} testId='tl-recycle-bin-window'>
            <div className='tl-frame tl-cp'>
                <div className='tl-cp-menurow'>
                    <MenuBar entries={menus} />
                    <span className='tl-cp-throbber'><KubernetesLogo /></span>
                </div>
                <div className='tl-cp-toolbar'>
                    {['Back', 'Forward', 'Up', 'Search', 'Folders', 'Views'].map(b => (
                        <span key={b} className='tl-cp-tool tl-disabled' role='button' aria-label={b} aria-disabled='true'>{b}</span>
                    ))}
                </div>
                <div className='tl-cp-address'>
                    <span className='tl-cp-address-label'>Address</span>
                    <span className='tl-input tl-cp-address-box'><RecycleBinIcon full={full} title />Recycle Bin</span>
                    <span className='tl-cp-go tl-disabled' role='button' aria-label='Go' aria-disabled='true'>Go</span>
                </div>
                <div className='tl-rb-list'>
                    <ListView columns={COLUMNS} rows={session.recycled} rowKey={itemKey} selected={selected} onSelect={setSelected}
                        testId='tl-recycle-bin-list' {...listState(session, 'recyclebin', { column: 'deleted', descending: true })} />
                </div>
                <div className='tl-status'>
                    <div className='tl-status-panel' style={{ flex: 1 }} data-testid='tl-recycle-bin-status'>
                        {session.recycled.length} object{session.recycled.length === 1 ? '' : 's'}
                    </div>
                </div>
            </div>
        </LunaWindow>
    )
}
