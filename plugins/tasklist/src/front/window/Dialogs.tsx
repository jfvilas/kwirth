import React, { useState } from 'react'
import { EShutDownAction, ITasklistNode, ITasklistProcess, ITasklistUser } from '../../common/TasklistTypes'
import { EProcessColumn, IPwaApp } from '../TasklistSessionTypes'
import { normalizeUrl } from '../Urls'
import { Button, Checkbox, Dialog, IListColumn, ListView, TabStrip } from '../luna/LunaControls'
import { KubernetesLogo, ProcessIcon, RunIcon, WindowIcon } from '../luna/LunaIcons'
import { version as VERSION } from '../../../package.json'
import { cpuColumn, kilobytes } from '../Format'
import { PROCESS_COLUMN_LABELS } from './ProcessesTab'

// ─── Properties of a process (a pod): General, and its containers (PRD D3, RF4) ────────────────────

enum EPropertiesTab {
    GENERAL = 'general',
    CONTAINERS = 'containers'
}

export const PropertiesDialog: React.FC<{ process: ITasklistProcess; onClose: () => void }> = ({ process, onClose }) => {
    const [tab, setTab] = useState(EPropertiesTab.GENERAL)
    const [selected, setSelected] = useState<string[]>([])
    const [widths, setWidths] = useState<Record<string, number>>({})
    const columns: IListColumn<ITasklistProcess['containers'][number]>[] = [
        { key: 'name', label: 'Name', width: 80, text: c => c.name, sortValue: c => c.name },
        { key: 'image', label: 'Image', width: 100, text: c => c.image, sortValue: c => c.image },
        { key: 'state', label: 'State', width: 95, text: c => c.state, sortValue: c => c.state },
        { key: 'ready', label: 'Ready', width: 45, text: c => c.ready ? 'Yes' : 'No', sortValue: c => c.ready ? 1 : 0 },
        { key: 'restarts', label: 'Restarts', width: 55, right: true, text: c => String(c.restarts), sortValue: c => c.restarts },
        { key: 'cpu', label: 'CPU', width: 35, right: true, text: c => cpuColumn(c.cpu), sortValue: c => c.cpu ?? -1 },
        { key: 'mem', label: 'Mem Usage', width: 75, right: true, text: c => kilobytes(c.memory), sortValue: c => c.memory ?? -1 }
    ]
    const [sort, setSort] = useState({ column: 'name', descending: false })
    return (
        <Dialog title={`${process.name} Properties`} onClose={onClose} testId='tl-properties'>
            <div className='tl-props'>
                <div className='tl-body'>
                    <TabStrip tabs={[{ id: EPropertiesTab.GENERAL, label: 'General' }, { id: EPropertiesTab.CONTAINERS, label: 'Containers' }]} selected={tab} onSelect={setTab} />
                    <div className='tl-tabpanel'>
                        {tab === EPropertiesTab.GENERAL && (
                            <div className='tl-props-general'>
                                <ProcessIcon /><span style={{ alignSelf: 'center' }}>{process.name}</span>
                                <span className='tl-props-sep' />
                                <span>Type:</span><span>Pod</span>
                                <span>User:</span><span>{process.namespace}</span>
                                <span>Computer:</span><span>{process.node || '(not scheduled)'}</span>
                                <span>PID:</span><span>{process.pid}</span>
                                <span className='tl-props-sep' />
                                <span>Status:</span><span>{process.phase}</span>
                                <span>Started:</span><span>{process.startTime ? new Date(process.startTime).toLocaleString() : ''}</span>
                                <span>Parent:</span><span>{process.owner ? `${process.owner.kind} ${process.owner.name}` : '(none)'}</span>
                                <span className='tl-props-sep' />
                                <span>Threads:</span><span>{process.containers.length} container(s)</span>
                                <span>Mem Usage:</span><span>{kilobytes(process.memory)}</span>
                                <span>Peak:</span><span>{kilobytes(process.peakMemory)}</span>
                            </div>
                        )}
                        {tab === EPropertiesTab.CONTAINERS && (
                            <ListView columns={columns} rows={process.containers} rowKey={c => c.name} selected={selected} onSelect={setSelected}
                                widths={widths} onWidth={(k, w) => setWidths({ ...widths, [k]: w })} sort={sort} onSort={setSort} testId='tl-containers' />
                        )}
                    </div>
                </div>
                <div className='tl-buttons'>
                    <Button label='OK' onClick={onClose} autoFocus />
                    <Button label='Cancel' onClick={onClose} />
                </div>
            </div>
        </Dialog>
    )
}

// ─── View → Select Columns ────────────────────────────────────────────────────────────────────────

export const SelectColumnsDialog: React.FC<{ columns: EProcessColumn[]; onOk: (columns: EProcessColumn[]) => void; onClose: () => void }> = ({ columns, onOk, onClose }) => {
    const [chosen, setChosen] = useState<EProcessColumn[]>(columns)
    // the order is always the catalogue's, Image Name first and fixed — as in XP
    const toggle = (c: EProcessColumn, on: boolean) => setChosen(Object.values(EProcessColumn).filter(x => x === c ? on : chosen.includes(x)))
    return (
        <Dialog title='Select Columns' onClose={onClose} testId='tl-select-columns'>
            <div style={{ width: 300 }}>
                <div>Select the columns that will appear on the Process page of the Task Manager.</div>
                <div className='tl-columns-list'>
                    {Object.values(EProcessColumn).map(c => (
                        <Checkbox key={c} label={PROCESS_COLUMN_LABELS[c]} checked={chosen.includes(c)} disabled={c === EProcessColumn.IMAGE_NAME}
                            onChange={(on) => toggle(c, on)} />
                    ))}
                </div>
                <div className='tl-buttons'>
                    <Button label='OK' onClick={() => { onOk(chosen); onClose() }} autoFocus />
                    <Button label='Cancel' onClick={onClose} />
                </div>
            </div>
        </Dialog>
    )
}

// ─── File → New Task (Run...) (PRD D12) ───────────────────────────────────────────────────────────

export interface INewTask {
    image: string
    name: string
    namespace: string
}

const nameOfImage = (image: string): string => {
    const last = image.split('/').pop() ?? ''
    const base = last.split('@')[0].split(':')[0].toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '')
    return `${base || 'task'}-${Math.random().toString(36).slice(2, 7)}`
}

export const CreateNewTaskDialog: React.FC<{ users: ITasklistUser[]; onOk: (task: INewTask) => void; onClose: () => void }> = ({ users, onOk, onClose }) => {
    const [image, setImage] = useState('')
    const [name, setName] = useState('')
    const [namespace, setNamespace] = useState(users.find(u => u.name === 'default')?.name ?? users[0]?.name ?? '')
    const ok = () => { if (image.trim()) { onOk({ image: image.trim(), name: name.trim() || nameOfImage(image.trim()), namespace }); onClose() } }
    return (
        <Dialog title='Create New Task' onClose={onClose} testId='tl-new-task'>
            <div style={{ width: 360 }}>
                <div className='tl-message'>
                    <RunIcon />
                    <div>Type the name of a container image, and Kubernetes will run it for you as a new process.</div>
                </div>
                <div className='tl-form'>
                    <span>Open:</span>
                    <input className='tl-input' value={image} onChange={e => setImage(e.target.value)} autoFocus aria-label='Open'
                        onKeyDown={e => { if (e.key === 'Enter') ok() }} placeholder='busybox:1.36' />
                    <span>Name:</span>
                    <input className='tl-input' value={name} onChange={e => setName(e.target.value)} aria-label='Name' placeholder='(from the image)' />
                    <span>User:</span>
                    <select className='tl-input' value={namespace} onChange={e => setNamespace(e.target.value)} aria-label='User'>
                        {users.map(u => <option key={u.name} value={u.name}>{u.name}</option>)}
                    </select>
                </div>
                <div className='tl-buttons'>
                    <Button label='OK' onClick={ok} disabled={!image.trim() || !namespace} />
                    <Button label='Cancel' onClick={onClose} />
                    <Button label='Browse...' disabled />
                </div>
            </div>
        </Dialog>
    )
}

// ─── Shut Down, on a node (PRD D6) ────────────────────────────────────────────────────────────────

export const SHUT_DOWN_TITLES: Record<EShutDownAction, string> = {
    [EShutDownAction.STAND_BY]: 'Stand By',
    [EShutDownAction.TURN_OFF]: 'Turn Off',
    [EShutDownAction.RESTART]: 'Restart'
}

const SHUT_DOWN_TEXT: Record<EShutDownAction, string> = {
    [EShutDownAction.STAND_BY]: 'The computer (node) will be cordoned: what runs on it goes on running, but nothing new will be scheduled there.',
    [EShutDownAction.TURN_OFF]: 'The computer (node) will be drained: cordoned, and every process on it but a DaemonSet\'s evicted.',
    [EShutDownAction.RESTART]: 'The computer (node) will be uncordoned: new processes can be scheduled on it again.'
}

export const ShutDownDialog: React.FC<{ action: EShutDownAction; nodes: ITasklistNode[]; onOk: (node: string) => void; onClose: () => void }> = ({ action, nodes, onOk, onClose }) => {
    const [node, setNode] = useState(nodes[0]?.name ?? '')
    return (
        <Dialog title={SHUT_DOWN_TITLES[action]} onClose={onClose} testId='tl-shut-down'>
            <div style={{ width: 340 }}>
                <div>{SHUT_DOWN_TEXT[action]}</div>
                <div className='tl-form'>
                    <span>Computer:</span>
                    <select className='tl-input' value={node} onChange={e => setNode(e.target.value)} aria-label='Computer'>
                        {nodes.map(n => <option key={n.name} value={n.name}>{n.name}{n.unschedulable ? ' (cordoned)' : ''}</option>)}
                    </select>
                </div>
                <div className='tl-buttons'>
                    <Button label='OK' onClick={() => { onOk(node); onClose() }} disabled={!node} />
                    <Button label='Cancel' onClick={onClose} autoFocus />
                </div>
            </div>
        </Dialog>
    )
}

// ─── Help → About Task Manager ────────────────────────────────────────────────────────────────────

export const AboutDialog: React.FC<{ cluster: string; onClose: () => void }> = ({ cluster, onClose }) =>
    <Dialog title='About Task Manager' onClose={onClose} testId='tl-about'>
        <div className='tl-about'>
            <WindowIcon />
            <div>
                <div style={{ fontWeight: 700 }}>Task Manager</div>
                <div>Part of KubernetesXP {VERSION}.</div>
                <div style={{ marginTop: 8 }}>This computer is the cluster <b>{cluster}</b>: its pods are the processes, its Deployments, StatefulSets and DaemonSets the applications, its nodes the CPUs and network adapters, and its namespaces the users.</div>
            </div>
        </div>
        <div className='tl-buttons'><Button label='OK' onClick={onClose} autoFocus /></div>
    </Dialog>

// ─── Control Panel → Add or Remove Programs: the user's PWAs (D28) ─────────────────────────────────

const PWA_COLUMNS: IListColumn<IPwaApp>[] = [
    { key: 'name', label: 'Name', width: 160, text: p => p.name, sortValue: p => p.name },
    { key: 'url', label: 'Address', width: 270, text: p => p.url, sortValue: p => p.url }
]

/*
    The user's own programs: PWAs, a name and an address each. Add and Edit open the same small form; Remove asks
    nothing (it only takes the program off the list). What is saved goes to the user's Kwirth preferences, so every
    KubernetesXP of theirs, on any cluster, has the same programs.
*/
export const AddRemoveProgramsDialog: React.FC<{ pwas: IPwaApp[]; onSave: (pwas: IPwaApp[]) => Promise<string | undefined>; onClose: () => void }> = ({ pwas, onSave, onClose }) => {
    const [list, setList] = useState<IPwaApp[]>(pwas)
    const [selected, setSelected] = useState<string[]>([])
    const [widths, setWidths] = useState<Record<string, number>>({})
    const [sort, setSort] = useState({ column: 'name', descending: false })
    const [editing, setEditing] = useState<IPwaApp>()
    const [name, setName] = useState('')
    const [address, setAddress] = useState('')
    const [error, setError] = useState<string>()
    const chosen = list.find(p => p.id === selected[0])

    const edit = (pwa?: IPwaApp) => {
        setEditing(pwa ?? { id: '', name: '', url: '' })
        setName(pwa?.name ?? '')
        setAddress(pwa?.url ?? '')
        setError(undefined)
    }
    const accept = () => {
        const url = normalizeUrl(address)
        if (!name.trim()) { setError('Type a name for the program.'); return }
        if (!url) { setError('The address must be an http or https one.'); return }
        const pwa: IPwaApp = { id: editing?.id || `pwa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, name: name.trim(), url }
        setList(editing?.id ? list.map(p => p.id === pwa.id ? pwa : p) : [...list, pwa])
        setSelected([pwa.id])
        setEditing(undefined)
    }
    const save = async () => {
        const failed = await onSave(list)
        if (failed) setError(failed)
        else onClose()
    }

    return (
        <Dialog title='Add or Remove Programs' onClose={onClose} testId='tl-add-remove'>
            <div style={{ width: 470 }}>
                <div>Your programs: web applications (PWAs) that open in a window of their own, from Start → All Programs.</div>
                <div style={{ height: 180, display: 'flex', marginTop: 8 }}>
                    <ListView columns={PWA_COLUMNS} rows={list} rowKey={p => p.id} selected={selected} onSelect={setSelected} testId='tl-pwa-list'
                        widths={widths} onWidth={(k, w) => setWidths({ ...widths, [k]: w })} sort={sort} onSort={setSort} onActivate={edit} />
                </div>
                {editing && (
                    <div className='tl-form' data-testid='tl-pwa-form'>
                        <span>Name:</span>
                        <input className='tl-input' value={name} onChange={e => setName(e.target.value)} aria-label='Name' autoFocus />
                        <span>Address:</span>
                        <input className='tl-input' value={address} onChange={e => setAddress(e.target.value)} aria-label='Address' placeholder='https://'
                            onKeyDown={e => { if (e.key === 'Enter') accept() }} />
                        <span />
                        <div className='tl-buttons' style={{ marginTop: 0 }}>
                            <Button label={editing.id ? 'Apply' : 'Add'} onClick={accept} />
                            <Button label='Cancel' onClick={() => setEditing(undefined)} />
                        </div>
                    </div>
                )}
                {error && <div className='tl-error-text' data-testid='tl-pwa-error'>{error}</div>}
                <div className='tl-buttons' style={{ justifyContent: 'space-between' }}>
                    <span style={{ display: 'flex', gap: 6 }}>
                        <Button label='Add...' onClick={() => edit()} testId='tl-pwa-add' />
                        <Button label='Edit...' onClick={() => edit(chosen)} disabled={!chosen} />
                        <Button label='Remove' onClick={() => { setList(list.filter(p => p.id !== chosen?.id)); setSelected([]) }} disabled={!chosen} />
                    </span>
                    <span style={{ display: 'flex', gap: 6 }}>
                        <Button label='OK' onClick={() => void save()} disabled={!!editing} />
                        <Button label='Cancel' onClick={onClose} />
                    </span>
                </div>
            </div>
        </Dialog>
    )
}

// ─── Start → Turn Off Computer: XP's own box (D27) ─────────────────────────────────────────────────

const TurnOffGlyph = ({ kind }: { kind: 'standby' | 'off' | 'restart' }): JSX.Element => {
    const colour = { standby: ['#f6c544', '#c98a0a'], off: ['#e8553a', '#a52a12'], restart: ['#56b84a', '#2a7a22'] }[kind]
    return (
        <svg viewBox='0 0 32 32' className='tl-off-glyph'>
            <defs>
                <linearGradient id={`tl-off-${kind}`} x1='0' y1='0' x2='0' y2='1'>
                    <stop offset='0' stopColor='#fff' stopOpacity='.6' /><stop offset='.45' stopColor={colour[0]} /><stop offset='1' stopColor={colour[1]} />
                </linearGradient>
            </defs>
            <rect x='1.5' y='1.5' width='29' height='29' rx='5' fill={`url(#tl-off-${kind})`} stroke='#fff' strokeWidth='1.5' />
            {kind === 'restart'
                ? Array.from({ length: 8 }, (_, i) => <rect key={i} x='15' y='6' width='2.2' height='5.5' rx='1' fill='#fff' opacity={.35 + i * .09} transform={`rotate(${i * 45} 16 16)`} />)
                : <><path d='M10.8 10.5a7.5 7.5 0 1 0 10.4 0' fill='none' stroke='#fff' strokeWidth='2.6' strokeLinecap='round' /><path d='M16 7v8.5' stroke='#fff' strokeWidth='2.6' strokeLinecap='round' /></>}
        </svg>
    )
}

/*
    The box XP shows from Start → Turn Off Computer, over a desktop that greys behind it: Stand By, Turn Off and
    Restart, and Cancel. Here the computer is this channel: Turn Off stops it, Restart stops and starts it again;
    Stand By has no equivalent and is shown disabled. Escape or Cancel leaves everything as it was.
*/
export const TurnOffDialog: React.FC<{ onTurnOff: () => void; onRestart?: () => void; onClose: () => void }> = ({ onTurnOff, onRestart, onClose }) => {
    React.useEffect(() => {
        const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
        window.addEventListener('keydown', key, true)
        return () => window.removeEventListener('keydown', key, true)
    }, [onClose])
    const choice = (kind: 'standby' | 'off' | 'restart', label: string, onClick?: () => void) =>
        <span className={'tl-off-choice' + (onClick ? '' : ' tl-disabled')} role='button' aria-label={label} aria-disabled={!onClick} onClick={onClick}>
            <TurnOffGlyph kind={kind} />
            <span>{label}</span>
        </span>
    return (
        <div className='tl-off-screen' onMouseDown={e => e.stopPropagation()} onContextMenu={e => e.preventDefault()}>
            <div className='tl-off' role='dialog' aria-label='Turn off computer' data-testid='tl-turn-off'>
                <div className='tl-off-head'>
                    <span>Turn off computer</span>
                    <span className='tl-off-logo'><KubernetesLogo /></span>
                </div>
                <div className='tl-off-body'>
                    {choice('standby', 'Stand By')}
                    {choice('off', 'Turn Off', onTurnOff)}
                    {choice('restart', 'Restart', onRestart)}
                </div>
                <div className='tl-off-foot'>
                    <button type='button' className='tl-button tl-off-cancel' onClick={onClose} autoFocus>Cancel</button>
                </div>
            </div>
        </div>
    )
}

// ─── Start → About KubernetesXP: the product, as XP's "About Windows" said who it was ───────────────

export const AboutKubernetesXPDialog: React.FC<{ cluster: string; onClose: () => void }> = ({ cluster, onClose }) =>
    <Dialog title='About KubernetesXP' onClose={onClose} testId='tl-about-kxp'>
        <div className='tl-about'>
            <span className='tl-about-logo'><KubernetesLogo /></span>
            <div>
                <div style={{ fontWeight: 700, fontSize: 13 }}>KubernetesXP</div>
                <div>Version {VERSION}</div>
                <div style={{ marginTop: 8 }}>A small XP desktop over the cluster <b>{cluster}</b>, inside Kwirth: the Task Manager and Notepad, a taskbar and a Start menu.</div>
                <div style={{ marginTop: 8 }}>A Kwirth plugin by jfvilas, under the MIT licence. Its font is Wine's Tahoma replacement (LGPL-2.1).</div>
                <div style={{ marginTop: 8, color: '#716f64' }}>Not affiliated with Microsoft. Kubernetes is a trademark of The Linux Foundation, used here to name it.</div>
            </div>
        </div>
        <div className='tl-buttons'><Button label='OK' onClick={onClose} autoFocus /></div>
    </Dialog>
