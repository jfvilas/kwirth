import React, { useEffect, useMemo, useRef, useState } from 'react'
import { IContentProps, ChannelAppBar, ChannelNotStarted, EDialogKind, ENotifyLevel, KwirthDialog, MsgBoxButtons, MsgBoxOk, MsgBoxYesNo, TableToolbar, useStandardTable } from '@kwirthmagnify/kwirth-common-front'
import { EInstanceMessageAction, EInstanceMessageFlow, EInstanceMessageType } from '@kwirthmagnify/kwirth-common'
import { Box,Button, Checkbox, Chip, DialogContent, Drawer, FormControlLabel, IconButton, ListItemIcon, Menu, MenuItem, MenuList, Select, Switch, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, Tabs, TextField, Tooltip, Typography, useTheme } from '@mui/material'
import { BarChart as BarChartIcon, Block, ContentCopy, Delete, Description, Download, Edit, ExitToApp, Launch, Menu as MenuIcon, MoreVert, Refresh, Schedule, Settings, Subject, Upload } from '@kwirthmagnify/kwirth-common-front/icons'
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts'
import { WordmasterTile } from './icons'
import { EStatsPeriod, EWordmasterTab, IWordmasterData } from './WordmasterData'
import { API_DOCS, API_V1, ERoomStatus, EWordFilter, MAX_SOLUTION_ZIPF, MIN_SOLUTION_ZIPF, EWordmasterCommand, IRoomSummary, ICalendarDay, IDailyStats, IWordmasterRequest, IWordmasterSettings, IWordmasterWord, MAX_ATTEMPTS, WORDMASTER_REQUEST, WORDMASTER_ROUTER_ALIAS } from '../common/WordmasterTypes'
import { addDays, daysBetween, gameNumber, isValidDate } from '../common/Days'
import { normalizeWord } from '../common/Engine'
import { settingsProblem } from '../common/Settings'

const PAGE_SIZE = 100                   // the back's default page
const CALENDAR_DAYS = 30                // RF16: the past and the next 30 days (the back sends the same range)
const MAX_STATS_DAYS = 366              // the back refuses a longer range
const SEARCH_DELAY_MS = 300             // the search runs in the back: it waits for the user to stop typing
const SETTINGS_WIDTH = 600              // the settings dialog's content: fixed, no field or warning makes it jump
const SETTINGS_HEIGHT = 720

const cellText = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

// the RAE dictionary (DLE): the page of a word is this URL plus the word
const RAE_DLE_URL = 'https://dle.rae.es'

const FILTER_LABEL: Record<EWordFilter, string> = {
    [EWordFilter.ALL]: 'All words',
    [EWordFilter.SOLUTIONS]: 'Solutions',
    [EWordFilter.GUESSES]: 'Valid guesses'
}

// The export's file name, after what it takes.
const EXPORT_FILE: Record<EWordFilter, string> = {
    [EWordFilter.ALL]: 'wordmaster-words.txt',
    [EWordFilter.SOLUTIONS]: 'wordmaster-solutions.txt',
    [EWordFilter.GUESSES]: 'wordmaster-guesses.txt'
}

const PERIOD_LABEL: Record<EStatsPeriod, string> = {
    [EStatsPeriod.LAST_7_DAYS]: 'Last 7 days',
    [EStatsPeriod.LAST_30_DAYS]: 'Last 30 days',
    [EStatsPeriod.LAST_90_DAYS]: 'Last 90 days',
    [EStatsPeriod.THIS_MONTH]: 'This month',
    [EStatsPeriod.LAST_MONTH]: 'Last month',
    [EStatsPeriod.THIS_YEAR]: 'This year',
    [EStatsPeriod.CUSTOM]: 'Custom'
}

// The days of a period, as [from, to], both included, counted from the game's today (its time zone).
const periodRange = (period: EStatsPeriod, today: string, customFrom: string, customTo: string): [string, string] => {
    const firstOfMonth = `${today.slice(0, 8)}01`
    switch (period) {
        case EStatsPeriod.LAST_7_DAYS: return [addDays(today, -6), today]
        case EStatsPeriod.LAST_30_DAYS: return [addDays(today, -29), today]
        case EStatsPeriod.LAST_90_DAYS: return [addDays(today, -89), today]
        case EStatsPeriod.THIS_MONTH: return [firstOfMonth, today]
        case EStatsPeriod.LAST_MONTH: {
            const lastDay = addDays(firstOfMonth, -1)
            return [`${lastDay.slice(0, 8)}01`, lastDay]
        }
        case EStatsPeriod.THIS_YEAR: return [`${today.slice(0, 4)}-01-01`, today]
        case EStatsPeriod.CUSTOM: return [customFrom, customTo]
    }
}

const rangeProblem = (from: string, to: string): string | undefined => {
    if (!isValidDate(from) || !isValidDate(to)) return 'The range needs two dates'
    if (from > to) return 'The range starts after it ends'
    if (daysBetween(from, to) >= MAX_STATS_DAYS) return `The range may span ${MAX_STATS_DAYS} days at most`
    return undefined
}

export const WordmasterTabContent: React.FC<IContentProps> = (props: IContentProps) => {
    const channelObject = props.channelObject
    const data = channelObject?.data as IWordmasterData
    const theme = useTheme()
    const [, setRepaint] = useState(0)
    const [msgBox, setMsgBox] = useState<JSX.Element>(<></>)
    const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null)

    // Dictionary
    const [searchText, setSearchText] = useState('')
    const [page, setPage] = useState(0)
    const [importOpen, setImportOpen] = useState(false)
    const [importText, setImportText] = useState('')
    const [importAsSolutions, setImportAsSolutions] = useState(true)
    const fileRef = useRef<HTMLInputElement | null>(null)

    // Calendar: the day being given a word (undefined = the dialog is closed)
    const [pinDate, setPinDate] = useState<string | undefined>(undefined)
    const [pinWord, setPinWord] = useState('')

    // Statistics: a period; Custom uses the two dates
    const [statsPeriod, setStatsPeriod] = useState<EStatsPeriod>(EStatsPeriod.LAST_30_DAYS)
    const [customFrom, setCustomFrom] = useState('')
    const [customTo, setCustomTo] = useState('')

    // Settings: the dialog's form, from what the back last sent (undefined = the dialog is closed)
    const [form, setForm] = useState<IWordmasterSettings | undefined>(undefined)

    const sendCommand = (command: EWordmasterCommand, extra: Partial<IWordmasterRequest> = {}, write = false): void => {
        if (!channelObject?.instanceId || !data) return
        const request: IWordmasterRequest = {
            ...extra,
            msgtype: WORDMASTER_REQUEST,
            channel: 'wordmaster',
            action: EInstanceMessageAction.COMMAND,
            flow: EInstanceMessageFlow.REQUEST,
            type: EInstanceMessageType.DATA,
            accessKey: channelObject.accessString ?? '',
            instance: channelObject.instanceId,
            command
        }
        if (write) data.busy = true
        channelObject.webSocket?.send(JSON.stringify(request))
        setRepaint(n => n + 1)   // repaint now: the buttons wait for the answer
    }

    const instanceId = channelObject?.instanceId
    const today = data?.today ?? ''
    const [statsFrom, statsTo] = today ? periodRange(statsPeriod, today, customFrom, customTo) : ['', '']
    const statsProblem = today ? rangeProblem(statsFrom, statsTo) : undefined

    // A new instance: the overview (counts, settings, today, what the user may do).
    useEffect(() => {
        if (data?.started && instanceId) sendCommand(EWordmasterCommand.OVERVIEW)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [instanceId, data?.started])

    // The calendar asks for its days when it is shown; the rooms too.
    useEffect(() => {
        if (data?.started && instanceId && data.tab === EWordmasterTab.CALENDAR) sendCommand(EWordmasterCommand.GET_CALENDAR)
        if (data?.started && instanceId && data.tab === EWordmasterTab.ROOMS) sendCommand(EWordmasterCommand.LIST_ROOMS)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [instanceId, data?.started, data?.tab])

    // The statistics: again whenever the period (or a custom date) changes, once the range is valid.
    useEffect(() => {
        if (data?.started && instanceId && data.tab === EWordmasterTab.STATISTICS && today && !statsProblem) {
            sendCommand(EWordmasterCommand.GET_STATS, { from: statsFrom, to: statsTo })
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [instanceId, data?.started, data?.tab, statsFrom, statsTo])

    // The page of words: again after every change of the dictionary (the counts come back with each one).
    useEffect(() => {
        if (data?.started && instanceId && data.counts) {
            sendCommand(EWordmasterCommand.LIST_WORDS, { search: data.search, offset: page * PAGE_SIZE, limit: PAGE_SIZE, filter: data.filter })
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [instanceId, data?.counts, data?.search, data?.filter, page])

    // The search runs in the back, once the user stops typing.
    useEffect(() => {
        if (!data || searchText === data.search) return
        const timer = setTimeout(() => {
            data.search = searchText
            setPage(0)
            setRepaint(n => n + 1)
        }, SEARCH_DELAY_MS)
        return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [searchText])

    // An export arrives as text: it is downloaded, then forgotten.
    useEffect(() => {
        if (data?.exportText === undefined) return
        const blob = new Blob([data.exportText], { type: 'text/plain;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = EXPORT_FILE[data.filter]
        a.click()
        URL.revokeObjectURL(url)
        data.exportText = undefined
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [data?.exportText])

    // An import's result is shown once.
    useEffect(() => {
        const result = data?.importResult
        if (!result) return
        const rejected = result.rejected.length === 0 ? '' : ` ${result.rejected.length} rejected (not a 5-letter word): ${result.rejected.slice(0, 20).join(', ')}${result.rejected.length > 20 ? '…' : ''}.`
        setMsgBox(MsgBoxOk('Import words', `${result.received} lines read, ${result.imported} words imported.${rejected}`, setMsgBox))
        data.importResult = undefined
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [data?.importResult])

    // The calendar shows every day of its range: the days not drawn yet too (their word is drawn on the day).
    // Two tables: the next days (tomorrow on) and the played ones (today back to game #1, 30 days at most).
    const [futureRows, pastRows] = useMemo<[ICalendarDay[], ICalendarDay[]]>(() => {
        if (!data?.today || !data.settings) return [[], []]
        const known = new Map((data.calendar ?? []).map(d => [d.date, d]))
        const future: ICalendarDay[] = []
        const past: ICalendarDay[] = []
        for (let i = -CALENDAR_DAYS; i <= CALENDAR_DAYS; i++) {
            const date = addDays(data.today, i)
            if (date < data.settings.startDate) continue
            const day = known.get(date) ?? { date, number: gameNumber(data.settings.startDate, date), word: '', display: '', pinned: false }
            if (i > 0) future.push(day)
            else past.push(day)
        }
        return [future, past]
    }, [data?.calendar, data?.today, data?.settings])

    const words = useStandardTable<IWordmasterWord>(data?.words ?? [], w => [w.display, w.word], 'display', { display: 200, word: 200, isSolution: 150 }, 'wordmaster-words')
    const rooms = useStandardTable<IRoomSummary>(data?.rooms ?? [], r => [r.hostName, r.code ?? '', r.status, r.token], 'createdAt',
        { createdAt: 170, hostName: 160, status: 110, playing: 100, players: 90, matches: 100, code: 100, lastActivityAt: 170 }, 'wordmaster-rooms', undefined, 'desc')
    const nextDays = useStandardTable<ICalendarDay>(futureRows, d => [d.date, String(d.number), d.display], 'date', { date: 140, number: 80, display: 160, pinned: 90 }, 'wordmaster-calendar-next')
    const playedDays = useStandardTable<ICalendarDay>(pastRows, d => [d.date, String(d.number), d.display], 'date', { date: 160, number: 80, display: 160 }, 'wordmaster-calendar-played', undefined, 'desc')
    const stats = useStandardTable<IDailyStats>(data?.stats ?? [], s => [s.date, s.word], 'date', { date: 140, word: 140, started: 110, finished: 110, won: 110 }, 'wordmaster-stats', undefined, 'desc')

    // The tab fills the window from wherever it starts; the top is measured against the PAGE (+ scrollY), not the
    // viewport: measured against the viewport, any scroll of the page makes the tab grow by that much, for ever.
    const containerRef = useRef<HTMLDivElement | null>(null)
    const [containerTop, setContainerTop] = useState(0)
    useEffect(() => {
        const update = () => { if (containerRef.current) setContainerTop(containerRef.current.getBoundingClientRect().top + window.scrollY) }
        update()
        const ro = new ResizeObserver(update)
        ro.observe(document.body)
        return () => ro.disconnect()
    }, [])

    // Not started: the common screen every extension shows (icon and name, what starting gives, a Start button).
    if (!data?.started) {
        return (
            <>
            <ChannelAppBar channelObject={channelObject} icon={<WordmasterTile color='primary' />} name='Wordmaster' />
            <Box ref={containerRef} sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', height: `calc(100vh - ${containerTop}px - 8px)`, px: 4 }}>
                <ChannelNotStarted icon={<WordmasterTile color='primary' />} name='Wordmaster' hint='Wordmaster not started. Start the channel to manage the dictionary, the calendar and the settings.' channelObject={channelObject} />
            </Box>
            </>
        )
    }

    const canWrite = data.canAdmin && !data.busy
    const isFullscreen = channelObject.isFullscreen === true
    const baseUrl = `${(channelObject.clusterUrl ?? '').replace(/\/+$/, '')}/channel/${WORDMASTER_ROUTER_ALIAS}`
    const publicUrl = `${baseUrl}/`
    const apiUrl = `${baseUrl}${API_V1}`
    const openApiUrl = `${apiUrl}/openapi.json`
    const docsUrl = `${apiUrl}${API_DOCS}/`

    const changeTab = (tab: EWordmasterTab): void => {
        data.tab = tab
        setRepaint(n => n + 1)
    }

    const copy = (text: string): void => {
        navigator.clipboard.writeText(text)
            .then(() => channelObject.notify?.(channelObject.channelId, ENotifyLevel.SUCCESS, 'Copied to the clipboard'))
            .catch(() => channelObject.notify?.(channelObject.channelId, ENotifyLevel.WARNING, 'The clipboard is not available here'))
    }

    const openUrl = (url: string): void => { window.open(url, '_blank', 'noopener,noreferrer') }

    const confirm = (title: string, message: string, onYes: () => void): void => {
        setMsgBox(MsgBoxYesNo(title, message, setMsgBox, (a: MsgBoxButtons) => { if (a === MsgBoxButtons.Yes) onYes() }))
    }

    const empty = (cols: number, text: string) => (
        <TableRow><TableCell colSpan={cols}><Typography variant='body2' sx={{ color: 'text.secondary' }}>{text}</Typography></TableCell></TableRow>
    )

    // ── Menu: the ⋮ in a tab, the hamburger and a drawer in full screen. Every item is always there, enabled or not ─
    const closeMenu = (): void => setMenuAnchor(null)
    // The form starts from the settings the overview (or the last save) brought.
    const openSettings = (): void => setForm(data.settings)
    const menuItems = <>
        <MenuItem disabled={!data.canAdmin || !data.settings} data-testid='wordmaster-menu-settings' onClick={() => { closeMenu(); openSettings() }}>
            <ListItemIcon><Settings fontSize='small' /></ListItemIcon>Settings
        </MenuItem>
        <MenuItem data-testid='wordmaster-menu-public' onClick={() => { closeMenu(); openUrl(publicUrl) }}>
            <ListItemIcon><Launch fontSize='small' /></ListItemIcon>Public page
        </MenuItem>
        <MenuItem data-testid='wordmaster-menu-docs' onClick={() => { closeMenu(); openUrl(docsUrl) }}>
            <ListItemIcon><Subject fontSize='small' /></ListItemIcon>API docs
        </MenuItem>
        <MenuItem disabled={!channelObject.exit} data-testid='wordmaster-menu-exit' onClick={() => { closeMenu(); channelObject.exit?.() }}>
            <ListItemIcon><ExitToApp fontSize='small' /></ListItemIcon>Exit
        </MenuItem>
    </>
    const menuButton = (
        <IconButton size='small' data-testid='wordmaster-menu' aria-label='Wordmaster menu' onClick={e => setMenuAnchor(menuAnchor ? null : e.currentTarget)}>
            {isFullscreen ? <MenuIcon fontSize='small' /> : <MoreVert fontSize='small' />}
        </IconButton>
    )

    // ── Dictionary ───────────────────────────────────────────────────────────────────────────────────────────────
    const readFile = (file: File | undefined): void => {
        if (!file) return
        const reader = new FileReader()
        reader.onload = () => setImportText(String(reader.result ?? ''))
        reader.readAsText(file, 'utf-8')
    }

    const doImport = (): void => {
        sendCommand(EWordmasterCommand.IMPORT_WORDS, { text: importText, asSolutions: importAsSolutions }, true)
        setImportOpen(false)
        setImportText('')
    }

    const dictionaryTab = (
        <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, gap: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mr: 1 }}>
                <Typography variant='body2' sx={{ color: 'text.secondary', flex: 1 }}>
                    Every word a player may try. The solutions are the words the calendar draws from: one a day, never twice.
                </Typography>
                <Button variant='outlined' size='small' startIcon={<Upload />} disabled={!canWrite}
                    onClick={() => confirm('Load RLA-ES', `Import the Spanish dictionary that comes with Wordmaster (RLA-ES): the words Wiktionary gives as a lemma, at least as common as the settings say (Zipf ${data.settings?.solutionMinZipf ?? ''}), as solutions; every other word as a valid guess. Nothing is deleted and no word loses its mark.`, () => sendCommand(EWordmasterCommand.LOAD_RLA_ES, {}, true))}
                    data-testid='wordmaster-load-rlaes'>Load RLA-ES</Button>
                <Button variant='outlined' size='small' startIcon={<Refresh />} disabled={!canWrite}
                    onClick={() => confirm('Regenerate solutions', `Make solutions the words of RLA-ES that Wiktionary gives as a lemma and are at least as common as the settings say (Zipf ${data.settings?.solutionMinZipf ?? ''}), and stop the rest of them from being solutions, even if you marked one by hand. The words you imported and Wiktionary's keep their marks; the calendar does not change.`, () => sendCommand(EWordmasterCommand.REGENERATE_SOLUTIONS, {}, true))}
                    data-testid='wordmaster-regenerate'>Regenerate solutions</Button>
                <Button variant='outlined' size='small' startIcon={<Upload />} disabled={!canWrite}
                    onClick={() => confirm('Load Wiktionary', 'Import the words of the Spanish Wiktionary that RLA-ES does not have (pesto, biota…), as valid guesses only: none becomes a solution, and no verb conjugation comes in. Words already there keep their marks.', () => sendCommand(EWordmasterCommand.LOAD_WIKTIONARY, {}, true))}
                    data-testid='wordmaster-load-wiktionary'>Load Wiktionary</Button>
                <Button variant='outlined' size='small' startIcon={<Upload />} disabled={!canWrite} onClick={() => setImportOpen(true)} data-testid='wordmaster-import'>Import</Button>
                <Button variant='outlined' size='small' startIcon={<Download />} disabled={data.busy} onClick={() => sendCommand(EWordmasterCommand.EXPORT_WORDS, { filter: data.filter })} data-testid='wordmaster-export'>Export</Button>
            </Box>
            <TableToolbar title='Words' shown={data.words.length} total={data.wordsTotal} filter={searchText} onFilter={setSearchText} placeholder='Search words…' testId='wordmaster-words-toolbar'
                detail={`${data.counts?.words ?? 0} words: ${data.counts?.solutions ?? 0} solutions, ${(data.counts?.words ?? 0) - (data.counts?.solutions ?? 0)} valid guesses`}>
                <Select size='small' value={data.filter} onChange={e => { data.filter = e.target.value as EWordFilter; setPage(0); setRepaint(n => n + 1) }}
                    sx={{ width: 150, flexShrink: 0, '& .MuiSelect-select': { fontSize: 12, py: 0.5, lineHeight: '1.4375em' } }} data-testid='wordmaster-words-filter'>
                    {Object.values(EWordFilter).map(f => <MenuItem key={f} value={f}>{FILTER_LABEL[f]}</MenuItem>)}
                </Select>
            </TableToolbar>
            <TableContainer sx={{ flex: 1, minHeight: 0, border: 1, borderColor: 'divider', borderRadius: 1, mr: 1 }}>
                <Table size='small' stickyHeader data-testid='wordmaster-words' sx={{ tableLayout: 'fixed', width: '100%' }}>
                    <TableHead><TableRow>
                        {words.header('display', 'Word')}
                        {words.header('word', 'Normalized')}
                        {words.header('isSolution', 'Solution')}
                        <TableCell sx={{ width: 110 }} align='right'>Actions</TableCell>
                    </TableRow></TableHead>
                    <TableBody>
                        {words.shown.length === 0 ? empty(4, data.wordsTotal === 0 && !data.search ? 'The dictionary is empty: import a word list.' : 'No word matches the search.')
                            : words.shown.map(w => (
                                <TableRow key={w.word} hover data-testid={`wordmaster-word-${w.word}`}>
                                    <TableCell sx={cellText}>{w.display}</TableCell>
                                    <TableCell sx={{ ...cellText, fontFamily: 'monospace' }}>{w.word}</TableCell>
                                    <TableCell sx={{ ...cellText, py: 0 }}>
                                        <Checkbox size='small' checked={w.isSolution} disabled={!canWrite} data-testid={`wordmaster-solution-${w.word}`}
                                            onChange={(_e, v) => sendCommand(EWordmasterCommand.SET_SOLUTION, { word: w.word, asSolutions: v }, true)} />
                                        {/* a mark set here stays: Regenerate, Load RAE and an import leave it */}
                                        {w.manualSolution &&
                                            <Tooltip title='Set by hand: Regenerate solutions, Load RAE and an import leave it as it is'>
                                                <Typography component='span' variant='caption' sx={{ color: 'text.secondary' }} data-testid={`wordmaster-manual-${w.word}`}>by hand</Typography>
                                            </Tooltip>}
                                    </TableCell>
                                    <TableCell align='right' sx={{ py: 0 }}>
                                        <Tooltip title='Look up in the RAE dictionary'>
                                            <IconButton size='small' data-testid={`wordmaster-rae-${w.word}`}
                                                href={`${RAE_DLE_URL}/${encodeURIComponent(w.display.toLowerCase())}`} target='_blank' rel='noopener noreferrer'>
                                                <Launch fontSize='small' />
                                            </IconButton>
                                        </Tooltip>
                                        <Tooltip title='Delete'><span>
                                            <IconButton size='small' disabled={!canWrite} data-testid={`wordmaster-delete-${w.word}`}
                                                onClick={() => confirm('Delete word', `Delete '${w.display}' from the dictionary? A word that is some day's word cannot be deleted.`, () => sendCommand(EWordmasterCommand.DELETE_WORD, { word: w.word }, true))}>
                                                <Delete fontSize='small' />
                                            </IconButton>
                                        </span></Tooltip>
                                    </TableCell>
                                </TableRow>
                            ))}
                    </TableBody>
                </Table>
            </TableContainer>
            <TablePagination component='div' count={data.wordsTotal} page={Math.min(page, Math.max(0, Math.ceil(data.wordsTotal / PAGE_SIZE) - 1))} rowsPerPage={PAGE_SIZE} rowsPerPageOptions={[PAGE_SIZE]}
                onPageChange={(_e, p) => setPage(p)} sx={{ mr: 1 }} />
        </Box>
    )

    // ── Calendar ─────────────────────────────────────────────────────────────────────────────────────────────────
    const pinProblem = (): string | undefined => {
        if (!pinWord.trim()) return undefined
        return normalizeWord(pinWord) ? undefined : `'${pinWord.trim()}' is not a 5-letter word of the alphabet`
    }

    const calendarTab = (
        <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, gap: 1 }}>
            <Typography variant='body2' sx={{ color: 'text.secondary', mr: 1 }}>
                A day's word is drawn when the day comes, unless an admin fixes it before; today and the past never change.
            </Typography>
            <Box sx={{ display: 'flex', flex: 1, minHeight: 0, gap: 2, mr: 1 }}>
                {/* the next days: their words are not drawn yet, an admin may fix one */}
                <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: 0, gap: 1 }}>
                    <TableToolbar title='Next days' shown={nextDays.shown.length} total={futureRows.length} filter={nextDays.filter} onFilter={nextDays.setFilter} placeholder='Filter days…' testId='wordmaster-calendar-next-toolbar' />
                    <TableContainer sx={{ flex: 1, minHeight: 0, border: 1, borderColor: 'divider', borderRadius: 1 }}>
                        <Table size='small' stickyHeader data-testid='wordmaster-calendar-next' sx={{ tableLayout: 'fixed', width: '100%' }}>
                            <TableHead><TableRow>
                                {nextDays.header('date', 'Date')}
                                {nextDays.header('number', 'Game', 'right')}
                                {nextDays.header('display', 'Word')}
                                {nextDays.header('pinned', 'Fixed')}
                                <TableCell sx={{ width: 70 }} align='right'>Actions</TableCell>
                            </TableRow></TableHead>
                            <TableBody>
                                {nextDays.shown.length === 0 ? empty(5, 'No day to show.')
                                    : nextDays.shown.map(d => (
                                        <TableRow key={d.date} hover data-testid={`wordmaster-day-${d.date}`}>
                                            <TableCell sx={cellText}>{d.date}</TableCell>
                                            <TableCell align='right'>{d.number}</TableCell>
                                            <TableCell sx={{ ...cellText, color: d.display ? 'text.primary' : 'text.secondary' }}>{d.display || 'drawn on the day'}</TableCell>
                                            <TableCell>{d.pinned ? 'Yes' : ''}</TableCell>
                                            <TableCell align='right' sx={{ py: 0 }}>
                                                <Tooltip title='Fix the word of this day'><span>
                                                    <IconButton size='small' disabled={!canWrite} data-testid={`wordmaster-pin-${d.date}`}
                                                        onClick={() => { setPinDate(d.date); setPinWord(d.display) }}>
                                                        <Edit fontSize='small' />
                                                    </IconButton>
                                                </span></Tooltip>
                                            </TableCell>
                                        </TableRow>
                                    ))}
                            </TableBody>
                        </Table>
                    </TableContainer>
                </Box>
                {/* today and the days played, from game #1 (30 days back at most) */}
                <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: 0, gap: 1 }}>
                    <TableToolbar title='Played' shown={playedDays.shown.length} total={pastRows.length} filter={playedDays.filter} onFilter={playedDays.setFilter} placeholder='Filter days…' testId='wordmaster-calendar-played-toolbar'
                        detail={today ? `Today is ${today}, game #${gameNumber(data.settings?.startDate ?? today, today)}` : undefined} />
                    <TableContainer sx={{ flex: 1, minHeight: 0, border: 1, borderColor: 'divider', borderRadius: 1 }}>
                        <Table size='small' stickyHeader data-testid='wordmaster-calendar-played' sx={{ tableLayout: 'fixed', width: '100%' }}>
                            <TableHead><TableRow>
                                {playedDays.header('date', 'Date')}
                                {playedDays.header('number', 'Game', 'right')}
                                {playedDays.header('display', 'Word')}
                            </TableRow></TableHead>
                            <TableBody>
                                {playedDays.shown.length === 0 ? empty(3, 'No day to show.')
                                    : playedDays.shown.map(d => (
                                        <TableRow key={d.date} hover selected={d.date === today} data-testid={`wordmaster-day-${d.date}`}>
                                            <TableCell sx={cellText}>{d.date}{d.date === today ? ' (today)' : ''}</TableCell>
                                            <TableCell align='right'>{d.number}</TableCell>
                                            <TableCell sx={{ ...cellText, color: d.display ? 'text.primary' : 'text.secondary' }}>{d.display || 'not played'}</TableCell>
                                        </TableRow>
                                    ))}
                            </TableBody>
                        </Table>
                    </TableContainer>
                </Box>
            </Box>
        </Box>
    )

    // ── Rooms (F6, RF27) ─────────────────────────────────────────────────────────────────────────────────────────
    const activeRoom = (r: IRoomSummary): boolean => r.status === ERoomStatus.OPEN
    const when = (iso?: string): string => iso ? iso.replace('T', ' ').slice(0, 16) : ''
    const roomsTab = (
        <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, gap: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mr: 1 }}>
                <Typography variant='body2' sx={{ color: 'text.secondary', flex: 1 }}>
                    The party rooms players create on the public page, where their hosts launch matches. A room with no match for a day closes; a closed room is deleted after {data.settings?.partyRetentionDays ?? 30} days.
                </Typography>
                <Button variant='outlined' size='small' startIcon={<Refresh />} disabled={data.busy} onClick={() => sendCommand(EWordmasterCommand.LIST_ROOMS)} data-testid='wordmaster-rooms-refresh'>Refresh</Button>
            </Box>
            <TableToolbar title='Rooms' shown={rooms.shown.length} total={data.rooms?.length ?? 0} filter={rooms.filter} onFilter={rooms.setFilter} placeholder='Filter rooms…' testId='wordmaster-rooms-toolbar'
                detail={`${(data.rooms ?? []).filter(activeRoom).length} open · ${(data.rooms ?? []).filter(r => r.playing).length} playing`} />
            <TableContainer sx={{ flex: 1, minHeight: 0, border: 1, borderColor: 'divider', borderRadius: 1, mr: 1 }}>
                <Table size='small' stickyHeader data-testid='wordmaster-rooms' sx={{ tableLayout: 'fixed', width: '100%' }}>
                    <TableHead><TableRow>
                        {rooms.header('createdAt', 'Created')}
                        {rooms.header('hostName', 'Host')}
                        {rooms.header('status', 'Status')}
                        {rooms.header('playing', 'Match')}
                        {rooms.header('players', 'Players', 'right')}
                        {rooms.header('matches', 'Matches', 'right')}
                        {rooms.header('code', 'Code')}
                        {rooms.header('lastActivityAt', 'Last activity')}
                        <TableCell sx={{ width: 80 }} align='right'>Actions</TableCell>
                    </TableRow></TableHead>
                    <TableBody>
                        {rooms.shown.length === 0 ? empty(9, data.rooms?.length ? 'No room matches the filter.' : 'Nobody has created a room yet.')
                            : rooms.shown.map(r => (
                                <TableRow key={r.token} hover data-testid={`wordmaster-room-${r.token}`}>
                                    <TableCell sx={cellText}>{when(r.createdAt)}</TableCell>
                                    <TableCell sx={cellText}>{r.hostName}</TableCell>
                                    <TableCell sx={{ ...cellText, color: activeRoom(r) ? 'success.main' : 'text.secondary' }}>{r.status}</TableCell>
                                    <TableCell sx={{ ...cellText, color: r.playing ? 'success.main' : 'text.secondary' }}>{r.playing ? 'playing' : '—'}</TableCell>
                                    <TableCell align='right'>{r.players}</TableCell>
                                    <TableCell align='right'>{r.matches}</TableCell>
                                    <TableCell sx={{ ...cellText, fontFamily: 'monospace' }}>{r.code ?? ''}</TableCell>
                                    <TableCell sx={cellText}>{when(r.lastActivityAt)}</TableCell>
                                    <TableCell align='right' sx={{ py: 0 }}>
                                        <Tooltip title='Close the room'><span>
                                            <IconButton size='small' disabled={!canWrite || !activeRoom(r)} data-testid={`wordmaster-room-close-${r.token}`}
                                                onClick={() => confirm('Close room', `Close ${r.hostName}'s room for all its players? A match being played stops.`, () => sendCommand(EWordmasterCommand.CLOSE_ROOM, { token: r.token }, true))}>
                                                <Block fontSize='small' />
                                            </IconButton>
                                        </span></Tooltip>
                                    </TableCell>
                                </TableRow>
                            ))}
                    </TableBody>
                </Table>
            </TableContainer>
        </Box>
    )

    // ── Statistics ───────────────────────────────────────────────────────────────────────────────────────────────
    const changePeriod = (period: EStatsPeriod): void => {
        // Custom starts from the range that was shown, so that only the date that matters has to be changed.
        if (period === EStatsPeriod.CUSTOM && today) {
            setCustomFrom(statsFrom)
            setCustomTo(statsTo)
        }
        setStatsPeriod(period)
    }
    const statsRows = data.stats ?? []
    const totals = statsRows.reduce((t, s) => ({ started: t.started + s.started, finished: t.finished + s.finished, won: t.won + s.won }), { started: 0, finished: 0, won: 0 })
    const chartRows = [...statsRows].sort((a, b) => a.date.localeCompare(b.date))
    const percent = (part: number, whole: number): string => whole === 0 ? '—' : `${Math.round(100 * part / whole)}%`
    const custom = statsPeriod === EStatsPeriod.CUSTOM
    const dateFieldSx = { width: 150, '& .MuiInputBase-input': { fontSize: 13, py: 0.75 }, '& input::-webkit-calendar-picker-indicator': { filter: theme.palette.mode === 'dark' ? 'invert(1)' : 'none' } }

    const statisticsTab = (
        <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, gap: 1 }}>
            <Typography variant='body2' sx={{ color: 'text.secondary', mr: 1 }}>
                Anonymous counters per day: games started (first guess), finished (won or out of attempts) and won, and in how many attempts. Days in the game's time zone.
            </Typography>
            {/* Fixed row: the custom dates are always there, enabled only with Custom; a bad range says why below. */}
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mr: 1 }}>
                <Select size='small' value={statsPeriod} onChange={e => changePeriod(e.target.value as EStatsPeriod)} sx={{ width: 170, fontSize: 13 }} data-testid='wordmaster-stats-period'>
                    {Object.values(EStatsPeriod).map(p => <MenuItem key={p} value={p}>{PERIOD_LABEL[p]}</MenuItem>)}
                </Select>
                <TextField size='small' type='date' value={custom ? customFrom : statsFrom} disabled={!custom} onChange={e => setCustomFrom(e.target.value)}
                    sx={dateFieldSx} slotProps={{ htmlInput: { 'aria-label': 'From', 'data-testid': 'wordmaster-stats-from' } }} />
                <Typography variant='body2' sx={{ color: 'text.secondary' }}>to</Typography>
                <TextField size='small' type='date' value={custom ? customTo : statsTo} disabled={!custom} onChange={e => setCustomTo(e.target.value)}
                    sx={dateFieldSx} slotProps={{ htmlInput: { 'aria-label': 'To', 'data-testid': 'wordmaster-stats-to' } }} />
                <Typography variant='body2' sx={{ color: 'error.main', flex: 1 }} data-testid='wordmaster-stats-error'>{statsProblem ?? ''}</Typography>
            </Box>
            <Box sx={{ height: 240, flexShrink: 0, mr: 1 }} data-testid='wordmaster-stats-chart'>
                <ResponsiveContainer width='100%' height='100%'>
                    <LineChart data={chartRows} margin={{ top: 8, right: 16, bottom: 24, left: 0 }}>
                        <CartesianGrid strokeDasharray='3 3' stroke={theme.palette.divider} />
                        {/* Every day of the range on the axis, the days at zero included. */}
                        <XAxis dataKey='date' interval={0} angle={-45} textAnchor='end' height={48} tick={{ fontSize: 10, fill: theme.palette.text.secondary }} tickFormatter={(d: string) => d.slice(5)} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: theme.palette.text.secondary }} />
                        <ChartTooltip contentStyle={{ backgroundColor: theme.palette.background.paper, borderColor: theme.palette.divider }} />
                        <Legend verticalAlign='top' height={24} />
                        <Line type='monotone' dataKey='started' name='Started' stroke={theme.palette.info.main} dot={false} isAnimationActive={false} />
                        <Line type='monotone' dataKey='finished' name='Finished' stroke={theme.palette.warning.main} dot={false} isAnimationActive={false} />
                        <Line type='monotone' dataKey='won' name='Won' stroke={theme.palette.success.main} dot={false} isAnimationActive={false} />
                    </LineChart>
                </ResponsiveContainer>
            </Box>
            <TableToolbar title='Days' shown={stats.shown.length} total={statsRows.length} filter={stats.filter} onFilter={stats.setFilter} placeholder='Filter days…' testId='wordmaster-stats-toolbar'
                detail={`${totals.started} started, ${totals.finished} finished, ${totals.won} won (${percent(totals.won, totals.finished)} of the finished)`} />
            <TableContainer sx={{ flex: 1, minHeight: 0, border: 1, borderColor: 'divider', borderRadius: 1, mr: 1 }}>
                <Table size='small' stickyHeader data-testid='wordmaster-stats' sx={{ tableLayout: 'fixed', width: '100%' }}>
                    <TableHead><TableRow>
                        {stats.header('date', 'Date')}
                        {stats.header('word', 'Word')}
                        {stats.header('started', 'Started', 'right')}
                        {stats.header('finished', 'Finished', 'right')}
                        {stats.header('won', 'Won', 'right')}
                        <TableCell>{`Won in 1…${MAX_ATTEMPTS} attempts`}</TableCell>
                    </TableRow></TableHead>
                    <TableBody>
                        {stats.shown.length === 0 ? empty(6, 'No day to show.')
                            : stats.shown.map(s => (
                                <TableRow key={s.date} hover data-testid={`wordmaster-stats-${s.date}`}>
                                    <TableCell sx={cellText}>{s.date}</TableCell>
                                    <TableCell sx={{ ...cellText, color: s.word ? 'text.primary' : 'text.secondary' }} data-testid={`wordmaster-stats-word-${s.date}`}>{s.word ?? 'not played'}</TableCell>
                                    <TableCell align='right'>{s.started}</TableCell>
                                    <TableCell align='right'>{s.finished}</TableCell>
                                    <TableCell align='right'>{s.won}</TableCell>
                                    <TableCell sx={{ ...cellText, fontFamily: 'monospace' }}>{s.distribution.join(' · ')}</TableCell>
                                </TableRow>
                            ))}
                    </TableBody>
                </Table>
            </TableContainer>
        </Box>
    )

    // ── Settings (dialog) ────────────────────────────────────────────────────────────────────────────────────────
    const saved = data.settings
    const formProblem = form ? settingsProblem(form) : undefined
    const formChanged = form !== undefined && saved !== undefined && JSON.stringify(form) !== JSON.stringify(saved)
    const setField = (patch: Partial<IWordmasterSettings>): void => { if (form) setForm({ ...form, ...patch }) }
    const timeZoneChanged = form !== undefined && saved !== undefined && form.timeZone !== saved.timeZone
    const startDateChanged = form !== undefined && saved !== undefined && form.startDate !== saved.startDate
    const urlRow = (label: string, url: string, testId: string) => (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Typography variant='body2' sx={{ width: 100, flexShrink: 0, color: 'text.secondary' }}>{label}</Typography>
            <Typography variant='body2' sx={{ ...cellText, fontFamily: 'monospace', fontSize: 12, flex: 1 }} data-testid={testId}>{url}</Typography>
            <Tooltip title='Copy'><IconButton size='small' onClick={() => copy(url)}><ContentCopy fontSize='small' /></IconButton></Tooltip>
            <Tooltip title='Open'><IconButton size='small' onClick={() => openUrl(url)}><Launch fontSize='small' /></IconButton></Tooltip>
        </Box>
    )
    const saveSettings = (): void => {
        sendCommand(EWordmasterCommand.SET_SETTINGS, { settings: form }, true)
        setForm(undefined)
    }

    const tabs: Record<EWordmasterTab, JSX.Element> = {
        [EWordmasterTab.DICTIONARY]: dictionaryTab,
        [EWordmasterTab.CALENDAR]: calendarTab,
        [EWordmasterTab.STATISTICS]: statisticsTab,
        [EWordmasterTab.ROOMS]: roomsTab
    }

    return (
        <>
        {/* In full screen the core hides its tab bar: the common bar says what this is and where, with the hamburger on it (nothing otherwise). */}
        <ChannelAppBar channelObject={channelObject} icon={<WordmasterTile color='primary' />} name='Wordmaster' menu={menuButton} />
        <Box ref={containerRef} sx={{ display: 'flex', flexDirection: 'column', height: `calc(100vh - ${containerTop}px - 8px)`, p: 2, pr: 1, gap: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mr: 1 }}>
                <Chip size='small' label={`${data.counts?.words ?? 0} words`} data-testid='wordmaster-count-words' />
                <Chip size='small' label={`${data.counts?.solutions ?? 0} solutions`} data-testid='wordmaster-count-solutions' />
                <Chip size='small' color={data.settings?.publicEnabled ? 'success' : 'default'} label={data.settings?.publicEnabled ? 'Public' : 'Closed'} data-testid='wordmaster-public-state' />
                <Box sx={{ flex: 1 }} />
                <Typography variant='body2' sx={{ color: 'text.secondary', visibility: data.canAdmin ? 'hidden' : 'visible' }}>Read only</Typography>
                {/* in a tab, the ⋮ at the far right; in full screen the hamburger is on the bar */}
                {isFullscreen ? null : menuButton}
            </Box>
            <Tabs value={data.tab} onChange={(_e, v: EWordmasterTab) => changeTab(v)} sx={{ minHeight: 40, mr: 1 }}>
                <Tab value={EWordmasterTab.DICTIONARY} label='Dictionary' icon={<Description fontSize='small' />} iconPosition='start' sx={{ minHeight: 40 }} data-testid='wordmaster-tab-dictionary' />
                <Tab value={EWordmasterTab.CALENDAR} label='Calendar' icon={<Schedule fontSize='small' />} iconPosition='start' sx={{ minHeight: 40 }} data-testid='wordmaster-tab-calendar' />
                <Tab value={EWordmasterTab.STATISTICS} label='Statistics' icon={<BarChartIcon fontSize='small' />} iconPosition='start' sx={{ minHeight: 40 }} data-testid='wordmaster-tab-statistics' />
                <Tab value={EWordmasterTab.ROOMS} label='Rooms' icon={<Subject fontSize='small' />} iconPosition='start' sx={{ minHeight: 40 }} data-testid='wordmaster-tab-rooms' />
            </Tabs>
            {tabs[data.tab] ?? dictionaryTab}

            {isFullscreen
                ? <Drawer anchor='left' open={Boolean(menuAnchor)} onClose={closeMenu} sx={{ '& .MuiDrawer-paper': { mt: '64px', height: 'calc(100% - 64px)', width: 260 } }}>
                    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                        <MenuList sx={{ flex: 1 }}>{menuItems}</MenuList>
                        <Typography variant='caption' sx={{ px: 1, pb: 0.5, color: 'text.disabled', fontSize: 10, fontWeight: 100 }}>
                            {channelObject.kwirthVersion ? `Kwirth v${channelObject.kwirthVersion}` : ''}
                        </Typography>
                    </Box>
                  </Drawer>
                : <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={closeMenu}>{menuItems}</Menu>
            }

            <KwirthDialog open={form !== undefined} kind={EDialogKind.SAVE} title='Wordmaster settings' width='auto' height='auto' onClose={() => setForm(undefined)}
                dirty={formChanged} onSave={saveSettings} saveDisabled={!canWrite || !formChanged || formProblem !== undefined}
                error={formChanged ? formProblem : undefined} testId='wordmaster-settings-dialog'>
                <DialogContent dividers sx={{ width: SETTINGS_WIDTH, height: SETTINGS_HEIGHT, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <Typography variant='body2' sx={{ color: 'text.secondary' }}>
                        How the public game behaves. The page and the API need no login: anyone with the URL can play.
                    </Typography>
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                        {urlRow('Public page', publicUrl, 'wordmaster-url-page')}
                        {urlRow('API', apiUrl, 'wordmaster-url-api')}
                        {urlRow('OpenAPI', openApiUrl, 'wordmaster-url-openapi')}
                        {urlRow('API docs', docsUrl, 'wordmaster-url-docs')}
                    </Box>
                    <FormControlLabel sx={{ ml: 0 }} control={<Switch checked={form?.publicEnabled ?? false} onChange={(_e, v) => setField({ publicEnabled: v })} data-testid='wordmaster-settings-enabled' />}
                        label='Public game enabled (off: the page and the API answer that the game is closed)' />
                    <TextField size='small' label='Page title' value={form?.pageTitle ?? ''} onChange={e => setField({ pageTitle: e.target.value })} data-testid='wordmaster-settings-title' />
                    {/* A risky change says so in the field's own help line (warning colour): no space kept for it, nothing jumps. */}
                    <TextField size='small' label='Time zone (IANA)' value={form?.timeZone ?? ''} onChange={e => setField({ timeZone: e.target.value })}
                        helperText={timeZoneChanged ? 'Moves when the day changes: today\'s game may end early, or a day repeat' : 'When the day changes for every player, e.g. Europe/Madrid'}
                        slotProps={{ formHelperText: { sx: { color: timeZoneChanged ? 'warning.main' : undefined } } }} data-testid='wordmaster-settings-timezone' />
                    <TextField size='small' type='date' label='Date of game #1' value={form?.startDate ?? ''} onChange={e => setField({ startDate: e.target.value })}
                        sx={{ '& input::-webkit-calendar-picker-indicator': { filter: theme.palette.mode === 'dark' ? 'invert(1)' : 'none' } }}
                        helperText={startDateChanged ? 'Renumbers every game, the ones already played and shared too' : 'The game numbers count from this day'}
                        slotProps={{ inputLabel: { shrink: true }, formHelperText: { sx: { color: startDateChanged ? 'warning.main' : undefined } } }} data-testid='wordmaster-settings-start' />
                    <TextField size='small' type='number' label='Requests per minute per player' value={form?.rateLimitPerMinute ?? ''}
                        onChange={e => setField({ rateLimitPerMinute: Number(e.target.value) })} helperText='Above it, the API answers 429 for the rest of the minute' data-testid='wordmaster-settings-ratelimit' />
                    <TextField size='small' type='number' label='Minimum frequency of a solution (Zipf)' value={form?.solutionMinZipf ?? ''}
                        onChange={e => setField({ solutionMinZipf: Number(e.target.value) })} slotProps={{ htmlInput: { step: 0.25, min: MIN_SOLUTION_ZIPF, max: MAX_SOLUTION_ZIPF } }}
                        helperText='3: once per million words (cupón); 2: once per ten million (acebo, ácaro). Applied by Dictionary → Regenerate solutions'
                        data-testid='wordmaster-settings-zipf' />
                    <FormControlLabel sx={{ ml: 0 }} control={<Switch checked={form?.partyEnabled ?? false} onChange={(_e, v) => setField({ partyEnabled: v })} data-testid='wordmaster-settings-party' />}
                        label='Party rooms (players create rooms and play in turns)' />
                    <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>
                        <TextField size='small' type='number' label='Players per room' value={form?.partyMaxPlayers ?? ''}
                            onChange={e => setField({ partyMaxPlayers: Number(e.target.value) })} data-testid='wordmaster-settings-party-players' />
                        <TextField size='small' type='number' label='Rooms per player a day' value={form?.partyRoomsPerClientPerDay ?? ''}
                            onChange={e => setField({ partyRoomsPerClientPerDay: Number(e.target.value) })} data-testid='wordmaster-settings-party-daily' />
                        <TextField size='small' type='number' label='Open rooms at a time' value={form?.partyMaxActiveRooms ?? ''}
                            onChange={e => setField({ partyMaxActiveRooms: Number(e.target.value) })} data-testid='wordmaster-settings-party-active' />
                        <TextField size='small' type='number' label='Days a closed room is kept' value={form?.partyRetentionDays ?? ''}
                            onChange={e => setField({ partyRetentionDays: Number(e.target.value) })} data-testid='wordmaster-settings-party-retention' />
                    </Box>
                </DialogContent>
            </KwirthDialog>

            <KwirthDialog open={importOpen} kind={EDialogKind.ACTION} title='Import words' width={640} height={560} onClose={() => setImportOpen(false)}
                actionLabel='Import' actionDisabled={!importText.trim() || !canWrite} onAction={doImport} testId='wordmaster-import-dialog'>
                <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                    <Typography variant='body2' sx={{ color: 'text.secondary' }}>
                        One word per line, with its accents (they are shown in the link to the RAE). Lines that are not a 5-letter word of the Spanish alphabet are rejected; a word already there is kept.
                    </Typography>
                    <Box>
                        <input ref={fileRef} type='file' accept='.txt,text/plain' style={{ display: 'none' }} onChange={e => { readFile(e.target.files?.[0]); e.target.value = '' }} />
                        <Button variant='outlined' size='small' startIcon={<Upload />} onClick={() => fileRef.current?.click()} data-testid='wordmaster-import-file'>Read a file…</Button>
                    </Box>
                    <TextField multiline value={importText} onChange={e => setImportText(e.target.value)} placeholder={'árbol\nfácil\nnieve'}
                        sx={{ flex: 1, minHeight: 0, '& .MuiInputBase-root': { height: '100%', alignItems: 'flex-start', overflow: 'auto' } }} data-testid='wordmaster-import-text' />
                    <FormControlLabel sx={{ ml: 0 }} control={<Checkbox checked={importAsSolutions} onChange={(_e, v) => setImportAsSolutions(v)} data-testid='wordmaster-import-solutions' />}
                        label='Import them as solutions (otherwise, only as valid guesses)' />
                </DialogContent>
            </KwirthDialog>

            <KwirthDialog open={pinDate !== undefined} kind={EDialogKind.ACTION} title={`Word of ${pinDate ?? ''} (game #${pinDate && data.settings ? gameNumber(data.settings.startDate, pinDate) : ''})`}
                width={480} height={280} onClose={() => setPinDate(undefined)} actionLabel='Save' error={pinProblem()}
                actionDisabled={!canWrite || !pinWord.trim() || pinProblem() !== undefined}
                onAction={() => { sendCommand(EWordmasterCommand.PIN_DAY, { date: pinDate, word: pinWord.trim() }, true); setPinDate(undefined) }} testId='wordmaster-pin-dialog'>
                <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <Typography variant='body2' sx={{ color: 'text.secondary' }}>
                        It must be a solution of the dictionary that is no other day's word.
                    </Typography>
                    <TextField size='small' label='Word' value={pinWord} onChange={e => setPinWord(e.target.value)} autoFocus data-testid='wordmaster-pin-word' />
                </DialogContent>
            </KwirthDialog>

            {msgBox}
        </Box>
        </>
    )
}
