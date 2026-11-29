import React, { useCallback, useEffect, useRef, useState } from 'react'
import { AppBar, Box, Button, Chip, Divider, Paper, Stack, Toolbar, Typography } from '@mui/material'
import { ChannelNotStarted, IContentProps, HelpButton as _HelpButton, pluginDocsUrl as _pluginDocsUrl } from '@kwirthmagnify/kwirth-common-front'
import { ENotifyLevel } from '@kwirthmagnify/kwirth-common'
import { IPacmanData } from './PacmanData'
import { IPacmanConfig } from './PacmanConfig'
import { BackScoreStore, MAX_NAME, qualifies } from './PacmanScores'
import { PacmanIcon } from './PacmanSetup'

/*
    Runtime guard: the core global may serve a version of common-front earlier than
    these exports.
*/
const HelpButton: typeof _HelpButton = typeof _HelpButton === 'function' ? _HelpButton : () => null
const pluginDocsUrl: typeof _pluginDocsUrl = typeof _pluginDocsUrl === 'function' ? _pluginDocsUrl : () => ''

interface IHudState {
    score: number
    lives: number
    level: number
    best: number
    over: boolean
    started: boolean
    paused: boolean
}

/**
 * The tab's component.
 *
 * It mounts and unmounts every time the user switches tabs. The game machine
 * lives in `channelObject.data`, outside React's tree.
 */
export const PacmanTabContent: React.FC<IContentProps> = (props: IContentProps) => {
    const pacmanData: IPacmanData = props.channelObject.data
    const pacmanConfig: IPacmanConfig = props.channelObject.config

    const containerRef = useRef<HTMLDivElement | null>(null)
    const gameAreaRef = useRef<HTMLDivElement | null>(null)

    const [hud, setHud] = useState<IHudState>({
        score: pacmanData.score,
        lives: pacmanData.lives,
        level: pacmanData.level,
        best: pacmanData.highScore,
        over: pacmanData.gameOver,
        started: pacmanData.started,
        paused: pacmanData.paused,
    })
    const [scoreSaved, setScoreSaved] = useState(false)
    const [boxTop, setBoxTop] = useState(0)

    const playerName = props.channelObject.userName || 'anon'

    const syncHud = useCallback(() => {
        setHud({
            score: pacmanData.score,
            lives: pacmanData.lives,
            level: pacmanData.level,
            best: pacmanData.highScore,
            over: pacmanData.gameOver,
            started: pacmanData.started,
            paused: pacmanData.paused,
        })
    }, [pacmanData])

    useEffect(() => {
        const id = setInterval(syncHud, 250)
        return () => clearInterval(id)
    }, [syncHud])

    useEffect(() => {
        const measure = () => { if (containerRef.current) setBoxTop(containerRef.current.getBoundingClientRect().top) }
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(document.body)
        return () => observer.disconnect()
    }, [])

    // Attach/detach the machine when the tab mounts/unmounts
    useEffect(() => {
        const area = gameAreaRef.current
        if (!area || !pacmanData.machine) return
        pacmanData.machine.attach(area)
        return () => { pacmanData.machine?.detach() }
    }, [pacmanData, pacmanData.machine, hud.started])

    /*
        pauseOnBlur. The game lives in an iframe OUTSIDE this tab's container, so the container's own
        blur/focus events cannot tell "the user clicked the game to play" from "the user went elsewhere".
        What decides is where the focus really is: in the game, in this tab, or neither. Only a pause this
        put is lifted by it — a pause asked from the channel menu stays.
    */
    useEffect(() => {
        if (!pacmanConfig?.pauseOnBlur) return
        const id = setInterval(() => {
            const machine = pacmanData.machine
            if (!pacmanData.started || !machine) return
            const focused = document.hasFocus()
                && (machine.hasFocus() || (containerRef.current?.contains(document.activeElement) ?? false))
            if (!focused && !pacmanData.paused) {
                pacmanData.paused = true
                pacmanData.autoPaused = true
                machine.setPaused(true)
            }
            else if (focused && pacmanData.autoPaused) {
                pacmanData.paused = false
                pacmanData.autoPaused = false
                machine.setPaused(false)
            }
        }, 250)
        return () => clearInterval(id)
    }, [pacmanConfig, pacmanData])

    const saveScore = useCallback(async () => {
        if (!pacmanData.pendingScore) return
        const name = (playerName.trim() || 'anon').slice(0, MAX_NAME)
        pacmanData.pendingScore = false
        setScoreSaved(true)
        const updated = await pacmanData.scoreStore?.submit({
            name,
            score: pacmanData.score,
            level: pacmanData.level,
            date: new Date().toISOString(),
        })
        if (updated && updated.length) {
            pacmanData.scores = updated
            pacmanData.highScore = Math.max(pacmanData.highScore, updated[0].score)
            return
        }
        const store = pacmanData.scoreStore
        const failure = store instanceof BackScoreStore ? store.lastFailure : undefined
        const detail = failure === 'not-connected'
            ? 'the channel is not connected'
            : 'the server did not answer'
        props.channelObject.notify?.(props.channelObject.channelId, ENotifyLevel.ERROR,
            `The score could not be saved: ${detail}. Stop and start the channel and try again.`)
    }, [pacmanData, playerName])

    const isFullscreen = (props.channelObject as unknown as { isFullscreen?: boolean }).isFullscreen === true

    return (
        <>
        {isFullscreen && (
            <AppBar position='sticky' color='default' elevation={1} sx={{ zIndex: 1300 }}>
                <Toolbar sx={{ gap: 1.5 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center' }}>{PacmanIcon}</Box>
                    <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1 }}>
                        <Typography variant='h6' sx={{ fontWeight: 700 }}>Pac-Man</Typography>
                        {props.channelObject.clusterName && <Typography variant='subtitle1' sx={{ fontWeight: 600, color: 'text.secondary' }}>· {props.channelObject.clusterName}</Typography>}
                    </Box>
                    <Box sx={{ flex: 1 }} />
                    {props.channelObject.clusterUrl && <Typography variant='caption' color='text.secondary'>{props.channelObject.clusterUrl}</Typography>}
                </Toolbar>
            </AppBar>
        )}
        <Box
            ref={containerRef}
            tabIndex={0}
            sx={{
                width: '100%',
                height: `calc(100vh - ${boxTop}px - 35px)`,
                minHeight: 220,
                display: 'flex', flexDirection: 'column',
                outline: 'none',
            }}
        >
            {hud.started &&
            <Stack direction='row' spacing={1}
                sx={{ alignItems: 'center', px: 1, height: 44, flexShrink: 0, borderBottom: 1, borderColor: 'divider' }}>
                <Chip size='small' label={`Score ${hud.score}`} />
                {/* the game reports -1 in practice mode, where lives are infinite */}
                <Chip size='small' label={`Lives ${hud.lives < 0 ? '∞' : hud.lives}`} variant='outlined' />
                <Chip size='small' label={`Level ${hud.level}`} variant='outlined' />
                <Chip size='small' label={`Best ${hud.best}`} variant='outlined' />
                <Box sx={{ flex: 1 }} />
                {hud.paused && <Chip size='small' color='warning' label='paused' />}
                <HelpButton docsUrl={pluginDocsUrl(props.channelObject?.clusterUrl, 'pacman')} section='user/04-playing' />
            </Stack>
            }

            {/* With the channel stopped there is no game to paint: the shared not-started screen says so, with a
                Start button, centred in the play area (this box has the tab's height and is a flex column). */}
            {!hud.started &&
                <Stack sx={{ flex: 1, alignItems: 'center', justifyContent: 'center', px: 4 }}>
                    <ChannelNotStarted icon={<Box sx={{ display: 'flex', color: 'primary.main' }}>{PacmanIcon}</Box>} name='Pac-Man'
                        hint='Pac-Man not started. Start the channel to play.' channelObject={props.channelObject} />
                </Stack>
            }

            {hud.started &&
            <Box ref={gameAreaRef} sx={{ flex: 1, display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: 0, position: 'relative' }}>
                {/* The PacmanMachine iframe attaches here via the effect above. */}

                {hud.over &&
                    <Paper
                        elevation={8}
                        sx={{
                            position: 'absolute', minWidth: 260, maxWidth: '80%',
                            p: 2, opacity: 0.97,
                        }}
                    >
                        <Typography variant='subtitle2' gutterBottom>High scores</Typography>
                        <Divider sx={{ mb: 1 }} />

                        {pacmanData.scores.length === 0 &&
                            <Typography variant='caption' color='text.secondary'>No scores yet.</Typography>
                        }
                        {pacmanData.scores.map((entry, index) => (
                            <Stack key={`${entry.name}-${entry.date}-${index}`} direction='row' spacing={1} sx={{ py: 0.25 }}>
                                <Typography variant='caption' sx={{ width: 20, color: 'text.secondary' }}>{index + 1}</Typography>
                                <Typography variant='caption' sx={{ flex: 1 }}>{entry.name}</Typography>
                                <Typography variant='caption' sx={{ color: 'text.secondary' }}>L{entry.level}</Typography>
                                <Typography variant='caption' sx={{ width: 56, textAlign: 'right' }}>{entry.score}</Typography>
                            </Stack>
                        ))}

                        {pacmanData.pendingScore && !scoreSaved &&
                            <>
                                <Divider sx={{ my: 1 }} />
                                <Typography variant='caption' color='text.secondary'>
                                    {hud.score} points — you made the table
                                </Typography>
                                <Stack direction='row' spacing={1} sx={{ mt: 1, alignItems: 'center' }}>
                                    <Typography variant='caption' sx={{ flex: 1 }}>
                                        Saving as <b>{playerName}</b>
                                    </Typography>
                                    <Button size='small' variant='contained' onClick={() => void saveScore()}>Save</Button>
                                </Stack>
                            </>
                        }

                        <Divider sx={{ my: 1 }} />
                        <Typography variant='caption' color='text.secondary'>
                            Press Space to insert coin, 1 to play
                        </Typography>
                    </Paper>
                }
            </Box>
            }

            {hud.started &&
                <Stack direction='row' spacing={2}
                    sx={{ justifyContent: 'center', alignItems: 'center', px: 1, height: 28, flexShrink: 0, borderTop: 1, borderColor: 'divider' }}>
                    <Typography variant='caption' color='text.secondary'>
                        <b>←</b> <b>→</b> <b>↑</b> <b>↓</b> Move &nbsp; <b>Space</b> Insert Coin &nbsp; <b>1</b> 1P Start &nbsp; <b>2</b> 2P Start
                    </Typography>
                </Stack>
            }
        </Box>
        </>
    )
}
