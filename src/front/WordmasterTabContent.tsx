import React, { useEffect, useMemo, useRef, useState } from 'react'
import { IContentProps, ChannelNotStarted, ENotifyLevel, MsgBoxButtons, MsgBoxOk, MsgBoxYesNo, TableToolbar } from '@kwirthmagnify/kwirth-common-front'
import { EInstanceMessageAction, EInstanceMessageFlow, EInstanceMessageType } from '@kwirthmagnify/kwirth-common'
import { Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, Switch, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, Tabs, TextField, Tooltip, Typography, useTheme } from '@mui/material'
import { BarChart as BarChartIcon, ContentCopy, Delete, Description, Download, Edit, Launch, Refresh, Save, Schedule, Settings, Upload } from '@kwirthmagnify/kwirth-common-front/icons'
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts'
import { WordmasterTile } from './icons'
import { EWordmasterTab, IWordmasterData } from './WordmasterData'
import { useStandardTable } from './useStandardTable'
import { API_V1, EWordmasterCommand, ICalendarDay, IDailyStats, IWordmasterRequest, IWordmasterSettings, IWordmasterWord, MAX_ATTEMPTS, WORDMASTER_REQUEST, WORDMASTER_ROUTER_ALIAS } from '../common/WordmasterTypes'
import { addDays, daysBetween, gameNumber, isValidDate } from '../common/Days'
import { normalizeWord } from '../common/Engine'
import { settingsProblem } from '../common/Settings'

const PAGE_SIZE = 100                   // the back's default page
const CALENDAR_DAYS = 30                // RF16: the past and the next 30 days (the back sends the same range)
const STATS_DAYS = 30                   // the statistics open on the last 30 days
const MAX_STATS_DAYS = 366              // the back refuses a longer range
const SEARCH_DELAY_MS = 300             // the search runs in the back: it waits for the user to stop typing

const cellText = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

export const WordmasterTabContent: React.FC<IContentProps> = (props: IContentProps) => {
    const channelObject = props.channelObject
    const data = channelObject?.data as IWordmasterData
    const theme = useTheme()
    const [, setRepaint] = useState(0)
    const [msgBox, setMsgBox] = useState<JSX.Element>(<></>)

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

    // Statistics
    const [statsFrom, setStatsFrom] = useState('')
    const [statsTo, setStatsTo] = useState('')

    // Settings: the form, from what the back last sent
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

    // A new instance: the overview (counts, settings, today, what the user may do).
    useEffect(() => {
        if (data?.started && instanceId) sendCommand(EWordmasterCommand.OVERVIEW)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [instanceId, data?.started])

    // Each tab asks for its own data when it is shown.
    useEffect(() => {
        if (!data?.started || !instanceId) return
        switch (data.tab) {
            case EWordmasterTab.CALENDAR:
                sendCommand(EWordmasterCommand.GET_CALENDAR)
                break
            case EWordmasterTab.STATISTICS:
                sendCommand(EWordmasterCommand.GET_STATS, statsFrom && statsTo ? { from: statsFrom, to: statsTo } : {})
                break
            case EWordmasterTab.SETTINGS:
                sendCommand(EWordmasterCommand.GET_SETTINGS)
                break
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [instanceId, data?.started, data?.tab])

    // The page of words: again after every change of the dictionary (the counts come back with each one).
    useEffect(() => {
        if (data?.started && instanceId && data.counts) {
            sendCommand(EWordmasterCommand.LIST_WORDS, { search: data.search, offset: page * PAGE_SIZE, limit: PAGE_SIZE, solutionsOnly: data.solutionsOnly })
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [instanceId, data?.counts, data?.search, data?.solutionsOnly, page])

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

    // The statistics open on the last days, once the game's today is known.
    useEffect(() => {
        if (data?.today && !statsTo) {
            setStatsTo(data.today)
            setStatsFrom(addDays(data.today, -(STATS_DAYS - 1)))
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [data?.today])

    useEffect(() => { setForm(data?.settings) }, [data?.settings])

    // An export arrives as text: it is downloaded, then forgotten.
    useEffect(() => {
        if (data?.exportText === undefined) return
        const blob = new Blob([data.exportText], { type: 'text/plain;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = data.solutionsOnly ? 'wordmaster-solutions.txt' : 'wordmaster-words.txt'
        a.click()
        URL.revokeObjectURL(url)
        data.exportText = undefined
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [data?.exportText])

    // An import's result is shown once.
    useEffect(() => {
        const result = data?.importResult
        if (!result) return
        const rejected = result.rejected.length === 0 ? '' : ` ${result.rejected.length} rejected (not a ${5}-letter word): ${result.rejected.slice(0, 20).join(', ')}${result.rejected.length > 20 ? '…' : ''}.`
        setMsgBox(MsgBoxOk('Import words', `${result.received} lines read, ${result.imported} words imported.${rejected}`, setMsgBox))
        data.importResult = undefined
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [data?.importResult])

    // The calendar shows every day of its range: the days not drawn yet too (their word is drawn on the day).
    const calendarRows = useMemo<ICalendarDay[]>(() => {
        if (!data?.today || !data.settings) return []
        const known = new Map((data.calendar ?? []).map(d => [d.date, d]))
        const rows: ICalendarDay[] = []
        for (let i = -CALENDAR_DAYS; i <= CALENDAR_DAYS; i++) {
            const date = addDays(data.today, i)
            rows.push(known.get(date) ?? { date, number: gameNumber(data.settings.startDate, date), word: '', display: '', pinned: false })
        }
        return rows
    }, [data?.calendar, data?.today, data?.settings])

    const words = useStandardTable<IWordmasterWord>(data?.words ?? [], w => [w.display, w.word], 'display', { display: 200, word: 200, isSolution: 120 }, 'wordmaster-words')
    const calendar = useStandardTable<ICalendarDay>(calendarRows, d => [d.date, String(d.number), d.display], 'date', { date: 140, number: 100, display: 200, pinned: 120 }, 'wordmaster-calendar', undefined, 'desc')
    const stats = useStandardTable<IDailyStats>(data?.stats ?? [], s => [s.date], 'date', { date: 140, started: 110, finished: 110, won: 110 }, 'wordmaster-stats', undefined, 'desc')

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
            <Box ref={containerRef} sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', height: `calc(100vh - ${containerTop}px - 8px)`, px: 4 }}>
                <ChannelNotStarted icon={<WordmasterTile color='primary' />} name='Wordmaster' hint='Wordmaster not started. Start the channel to manage the dictionary, the calendar and the settings.' channelObject={props.channelObject} />
            </Box>
        )
    }

    const canWrite = data.canAdmin && !data.busy
    const baseUrl = `${(channelObject.clusterUrl ?? '').replace(/\/+$/, '')}/channel/${WORDMASTER_ROUTER_ALIAS}`
    const publicUrl = `${baseUrl}/`
    const apiUrl = `${baseUrl}${API_V1}`
    const openApiUrl = `${apiUrl}/openapi.json`

    const changeTab = (tab: EWordmasterTab): void => {
        data.tab = tab
        setRepaint(n => n + 1)
    }

    const copy = (text: string): void => {
        navigator.clipboard.writeText(text)
            .then(() => channelObject.notify?.(channelObject.channelId, ENotifyLevel.SUCCESS, 'Copied to the clipboard'))
            .catch(() => channelObject.notify?.(channelObject.channelId, ENotifyLevel.WARNING, 'The clipboard is not available here'))
    }

    const confirm = (title: string, message: string, onYes: () => void): void => {
        setMsgBox(MsgBoxYesNo(title, message, setMsgBox, (a: MsgBoxButtons) => { if (a === MsgBoxButtons.Yes) onYes() }))
    }

    const empty = (cols: number, text: string) => (
        <TableRow><TableCell colSpan={cols}><Typography variant='body2' sx={{ color: 'text.secondary' }}>{text}</Typography></TableCell></TableRow>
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
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Typography variant='body2' sx={{ color: 'text.secondary', flex: 1 }}>
                    Every word a player may try. The solutions are the words the calendar draws from: one a day, never twice.
                </Typography>
                <Button variant='outlined' size='small' startIcon={<Upload />} disabled={!canWrite} onClick={() => setImportOpen(true)} data-testid='wordmaster-import'>Import</Button>
                <Button variant='outlined' size='small' startIcon={<Download />} disabled={data.busy} onClick={() => sendCommand(EWordmasterCommand.EXPORT_WORDS, { solutionsOnly: data.solutionsOnly })} data-testid='wordmaster-export'>Export</Button>
            </Box>
            <TableToolbar title='Words' shown={data.words.length} total={data.wordsTotal} filter={searchText} onFilter={setSearchText} placeholder='Search words…' testId='wordmaster-words-toolbar'
                detail={`${data.counts?.words ?? 0} words, ${data.counts?.solutions ?? 0} solutions`}>
                <FormControlLabel sx={{ ml: 0 }} control={<Switch size='small' checked={data.solutionsOnly} onChange={(_e, v) => { data.solutionsOnly = v; setPage(0); setRepaint(n => n + 1) }} />} label='Solutions only' />
            </TableToolbar>
            <TableContainer sx={{ flex: 1, minHeight: 0, border: 1, borderColor: 'divider', borderRadius: 1, mr: 1 }}>
                <Table size='small' stickyHeader data-testid='wordmaster-words' sx={{ tableLayout: 'fixed', width: '100%' }}>
                    <TableHead><TableRow>
                        {words.header('display', 'Word')}
                        {words.header('word', 'Normalized')}
                        {words.header('isSolution', 'Solution')}
                        <TableCell sx={{ width: 80 }} align='right'>Actions</TableCell>
                    </TableRow></TableHead>
                    <TableBody>
                        {words.shown.length === 0 ? empty(4, data.wordsTotal === 0 && !data.search ? 'The dictionary is empty: import a word list.' : 'No word matches the search.')
                            : words.shown.map(w => (
                                <TableRow key={w.word} hover data-testid={`wordmaster-word-${w.word}`}>
                                    <TableCell sx={cellText}>{w.display}</TableCell>
                                    <TableCell sx={{ ...cellText, fontFamily: 'monospace' }}>{w.word}</TableCell>
                                    <TableCell sx={{ py: 0 }}>
                                        <Checkbox size='small' checked={w.isSolution} disabled={!canWrite} data-testid={`wordmaster-solution-${w.word}`}
                                            onChange={(_e, v) => sendCommand(EWordmasterCommand.SET_SOLUTION, { word: w.word, asSolutions: v }, true)} />
                                    </TableCell>
                                    <TableCell align='right' sx={{ py: 0 }}>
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
    const today = data.today ?? ''
    const pinProblem = (): string | undefined => {
        if (!pinWord.trim()) return undefined
        return normalizeWord(pinWord) ? undefined : `'${pinWord.trim()}' is not a 5-letter word of the alphabet`
    }

    const calendarTab = (
        <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, gap: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Typography variant='body2' sx={{ color: 'text.secondary', flex: 1 }}>
                    The word of each day, from {CALENDAR_DAYS} days ago to {CALENDAR_DAYS} days ahead. A day's word is drawn when the day comes, unless an admin fixes it before; today and the past never change.
                </Typography>
                <Button variant='outlined' size='small' startIcon={<Refresh />} onClick={() => sendCommand(EWordmasterCommand.GET_CALENDAR)} data-testid='wordmaster-calendar-refresh'>Refresh</Button>
            </Box>
            <TableToolbar title='Calendar' shown={calendar.shown.length} total={calendarRows.length} filter={calendar.filter} onFilter={calendar.setFilter} placeholder='Filter days…' testId='wordmaster-calendar-toolbar'
                detail={today ? `Today is ${today}, game #${gameNumber(data.settings?.startDate ?? today, today)}` : undefined} />
            <TableContainer sx={{ flex: 1, minHeight: 0, border: 1, borderColor: 'divider', borderRadius: 1, mr: 1 }}>
                <Table size='small' stickyHeader data-testid='wordmaster-calendar' sx={{ tableLayout: 'fixed', width: '100%' }}>
                    <TableHead><TableRow>
                        {calendar.header('date', 'Date')}
                        {calendar.header('number', 'Game', 'right')}
                        {calendar.header('display', 'Word')}
                        {calendar.header('pinned', 'Fixed by an admin')}
                        <TableCell sx={{ width: 80 }} align='right'>Actions</TableCell>
                    </TableRow></TableHead>
                    <TableBody>
                        {calendar.shown.length === 0 ? empty(5, 'No day to show.')
                            : calendar.shown.map(d => (
                                <TableRow key={d.date} hover selected={d.date === today} data-testid={`wordmaster-day-${d.date}`}>
                                    <TableCell sx={cellText}>{d.date}{d.date === today ? ' (today)' : ''}</TableCell>
                                    <TableCell align='right'>{d.number}</TableCell>
                                    <TableCell sx={{ ...cellText, color: d.display ? 'text.primary' : 'text.secondary' }}>{d.display || (d.date > today ? 'drawn on the day' : 'not played')}</TableCell>
                                    <TableCell>{d.pinned ? 'Yes' : ''}</TableCell>
                                    <TableCell align='right' sx={{ py: 0 }}>
                                        <Tooltip title='Fix the word of this day'><span>
                                            <IconButton size='small' disabled={!canWrite || d.date <= today} data-testid={`wordmaster-pin-${d.date}`}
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
    )

    // ── Statistics ───────────────────────────────────────────────────────────────────────────────────────────────
    const statsProblem = (): string | undefined => {
        if (!isValidDate(statsFrom) || !isValidDate(statsTo)) return 'The range needs two dates'
        if (statsFrom > statsTo) return 'The range starts after it ends'
        if (daysBetween(statsFrom, statsTo) >= MAX_STATS_DAYS) return `The range may span ${MAX_STATS_DAYS} days at most`
        return undefined
    }
    const statsRows = data.stats ?? []
    const totals = statsRows.reduce((t, s) => ({ started: t.started + s.started, finished: t.finished + s.finished, won: t.won + s.won }), { started: 0, finished: 0, won: 0 })
    const chartRows = [...statsRows].sort((a, b) => a.date.localeCompare(b.date))
    const percent = (part: number, whole: number): string => whole === 0 ? '—' : `${Math.round(100 * part / whole)}%`

    const statisticsTab = (
        <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, gap: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Typography variant='body2' sx={{ color: 'text.secondary', flex: 1 }}>
                    Anonymous counters per day: games started (first guess), finished (won or out of attempts) and won, and in how many attempts.
                </Typography>
                <TextField size='small' type='date' label='From' value={statsFrom} onChange={e => setStatsFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} data-testid='wordmaster-stats-from' />
                <TextField size='small' type='date' label='To' value={statsTo} onChange={e => setStatsTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} data-testid='wordmaster-stats-to' />
                <Tooltip title={statsProblem() ?? ''}><span>
                    <Button variant='outlined' size='small' startIcon={<Refresh />} disabled={statsProblem() !== undefined} onClick={() => sendCommand(EWordmasterCommand.GET_STATS, { from: statsFrom, to: statsTo })} data-testid='wordmaster-stats-refresh'>Refresh</Button>
                </span></Tooltip>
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
                        {stats.header('started', 'Started', 'right')}
                        {stats.header('finished', 'Finished', 'right')}
                        {stats.header('won', 'Won', 'right')}
                        <TableCell>{`Won in 1…${MAX_ATTEMPTS} attempts`}</TableCell>
                    </TableRow></TableHead>
                    <TableBody>
                        {stats.shown.length === 0 ? empty(5, 'No day to show.')
                            : stats.shown.map(s => (
                                <TableRow key={s.date} hover data-testid={`wordmaster-stats-${s.date}`}>
                                    <TableCell sx={cellText}>{s.date}</TableCell>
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

    // ── Settings ─────────────────────────────────────────────────────────────────────────────────────────────────
    const saved = data.settings
    const formProblem = form ? settingsProblem(form) : undefined
    const formChanged = form !== undefined && saved !== undefined && JSON.stringify(form) !== JSON.stringify(saved)
    const setField = (patch: Partial<IWordmasterSettings>): void => { if (form) setForm({ ...form, ...patch }) }
    const urlRow = (label: string, url: string, testId: string) => (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Typography variant='body2' sx={{ width: 140, color: 'text.secondary' }}>{label}</Typography>
            <Typography variant='body2' sx={{ ...cellText, fontFamily: 'monospace', flex: 1 }} data-testid={testId}>{url}</Typography>
            <Tooltip title='Copy'><IconButton size='small' onClick={() => copy(url)}><ContentCopy fontSize='small' /></IconButton></Tooltip>
            <Tooltip title='Open'><IconButton size='small' component='a' href={url} target='_blank' rel='noopener noreferrer'><Launch fontSize='small' /></IconButton></Tooltip>
        </Box>
    )

    const settingsTab = (
        <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, gap: 2, overflowY: 'auto', pr: 1, maxWidth: 760 }}>
            <Typography variant='body2' sx={{ color: 'text.secondary' }}>
                How the public game behaves. The page and the API need no login: anyone with the URL can play.
            </Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                {urlRow('Public page', publicUrl, 'wordmaster-url-page')}
                {urlRow('API', apiUrl, 'wordmaster-url-api')}
                {urlRow('OpenAPI', openApiUrl, 'wordmaster-url-openapi')}
            </Box>
            <FormControlLabel sx={{ ml: 0 }} control={<Switch checked={form?.publicEnabled ?? false} disabled={!canWrite} onChange={(_e, v) => setField({ publicEnabled: v })} data-testid='wordmaster-settings-enabled' />}
                label='Public game enabled (off: the page and the API answer that the game is closed)' />
            <TextField size='small' label='Page title' value={form?.pageTitle ?? ''} disabled={!canWrite} onChange={e => setField({ pageTitle: e.target.value })} data-testid='wordmaster-settings-title' />
            <TextField size='small' label='Time zone (IANA)' value={form?.timeZone ?? ''} disabled={!canWrite} onChange={e => setField({ timeZone: e.target.value })}
                helperText='When the day changes for every player, e.g. Europe/Madrid' data-testid='wordmaster-settings-timezone' />
            <Alert severity='warning' sx={{ visibility: form && saved && form.timeZone !== saved.timeZone ? 'visible' : 'hidden' }}>
                Changing the time zone moves the moment the day changes: players may see today's game end early, or a day twice.
            </Alert>
            <TextField size='small' type='date' label='Date of game #1' value={form?.startDate ?? ''} disabled={!canWrite} onChange={e => setField({ startDate: e.target.value })}
                slotProps={{ inputLabel: { shrink: true } }} helperText='The game numbers count from this day' data-testid='wordmaster-settings-start' />
            <Alert severity='warning' sx={{ visibility: form && saved && form.startDate !== saved.startDate ? 'visible' : 'hidden' }}>
                Changing the first day renumbers every game, the ones already played and shared too.
            </Alert>
            <TextField size='small' type='number' label='Requests per minute per player' value={form?.rateLimitPerMinute ?? ''} disabled={!canWrite}
                onChange={e => setField({ rateLimitPerMinute: Number(e.target.value) })} helperText='Above it, the API answers 429 for the rest of the minute' data-testid='wordmaster-settings-ratelimit' />
            <Typography variant='body2' sx={{ color: 'error.main', minHeight: 20 }} data-testid='wordmaster-settings-error'>{formChanged ? formProblem ?? '' : ''}</Typography>
            <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1 }}>
                <Button variant='outlined' size='small' disabled={!formChanged || data.busy} onClick={() => setForm(saved)} data-testid='wordmaster-settings-undo'>Undo changes</Button>
                <Button variant='contained' size='small' startIcon={<Save />} disabled={!canWrite || !formChanged || formProblem !== undefined}
                    onClick={() => sendCommand(EWordmasterCommand.SET_SETTINGS, { settings: form }, true)} data-testid='wordmaster-settings-save'>Save</Button>
            </Box>
        </Box>
    )

    const tabs: Record<EWordmasterTab, JSX.Element> = {
        [EWordmasterTab.DICTIONARY]: dictionaryTab,
        [EWordmasterTab.CALENDAR]: calendarTab,
        [EWordmasterTab.STATISTICS]: statisticsTab,
        [EWordmasterTab.SETTINGS]: settingsTab
    }

    return (
        <Box ref={containerRef} sx={{ display: 'flex', flexDirection: 'column', height: `calc(100vh - ${containerTop}px - 8px)`, p: 2, pr: 1, gap: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mr: 1 }}>
                <WordmasterTile color='primary' />
                <Typography variant='h6'>Wordmaster</Typography>
                <Chip size='small' label={`${data.counts?.words ?? 0} words`} data-testid='wordmaster-count-words' />
                <Chip size='small' label={`${data.counts?.solutions ?? 0} solutions`} data-testid='wordmaster-count-solutions' />
                <Chip size='small' color={data.settings?.publicEnabled ? 'success' : 'default'} label={data.settings?.publicEnabled ? 'Public' : 'Closed'} data-testid='wordmaster-public-state' />
                <Box sx={{ flex: 1 }} />
                <Typography variant='body2' sx={{ color: 'text.secondary', visibility: data.canAdmin ? 'hidden' : 'visible' }}>Read only</Typography>
                <Button size='small' startIcon={<Launch />} component='a' href={publicUrl} target='_blank' rel='noopener noreferrer' data-testid='wordmaster-open-public'>Public page</Button>
            </Box>
            <Tabs value={data.tab} onChange={(_e, v: EWordmasterTab) => changeTab(v)} sx={{ minHeight: 40, mr: 1 }}>
                <Tab value={EWordmasterTab.DICTIONARY} label='Dictionary' icon={<Description fontSize='small' />} iconPosition='start' sx={{ minHeight: 40 }} data-testid='wordmaster-tab-dictionary' />
                <Tab value={EWordmasterTab.CALENDAR} label='Calendar' icon={<Schedule fontSize='small' />} iconPosition='start' sx={{ minHeight: 40 }} data-testid='wordmaster-tab-calendar' />
                <Tab value={EWordmasterTab.STATISTICS} label='Statistics' icon={<BarChartIcon fontSize='small' />} iconPosition='start' sx={{ minHeight: 40 }} data-testid='wordmaster-tab-statistics' />
                <Tab value={EWordmasterTab.SETTINGS} label='Settings' icon={<Settings fontSize='small' />} iconPosition='start' sx={{ minHeight: 40 }} data-testid='wordmaster-tab-settings' />
            </Tabs>
            {tabs[data.tab]}

            <Dialog open={importOpen} onClose={() => setImportOpen(false)} maxWidth={false} slotProps={{ paper: { sx: { width: 640, height: 560 } } }}>
                <DialogTitle>Import words</DialogTitle>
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
                <DialogActions>
                    <Button variant='contained' disabled={!importText.trim() || !canWrite} onClick={doImport} data-testid='wordmaster-import-ok'>Import</Button>
                    <Button onClick={() => setImportOpen(false)}>Cancel</Button>
                </DialogActions>
            </Dialog>

            <Dialog open={pinDate !== undefined} onClose={() => setPinDate(undefined)} maxWidth={false} slotProps={{ paper: { sx: { width: 480, height: 300 } } }}>
                <DialogTitle>{`Word of ${pinDate ?? ''} (game #${pinDate && data.settings ? gameNumber(data.settings.startDate, pinDate) : ''})`}</DialogTitle>
                <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <Typography variant='body2' sx={{ color: 'text.secondary' }}>
                        It must be a solution of the dictionary that is no other day's word.
                    </Typography>
                    <TextField size='small' label='Word' value={pinWord} onChange={e => setPinWord(e.target.value)} autoFocus data-testid='wordmaster-pin-word' />
                </DialogContent>
                <Typography variant='body2' sx={{ color: 'error.main', px: 3, minHeight: 20 }}>{pinProblem() ?? ''}</Typography>
                <DialogActions>
                    <Button variant='contained' disabled={!canWrite || !pinWord.trim() || pinProblem() !== undefined}
                        onClick={() => { sendCommand(EWordmasterCommand.PIN_DAY, { date: pinDate, word: pinWord.trim() }, true); setPinDate(undefined) }} data-testid='wordmaster-pin-ok'>Save</Button>
                    <Button onClick={() => setPinDate(undefined)}>Cancel</Button>
                </DialogActions>
            </Dialog>

            {msgBox}
        </Box>
    )
}
