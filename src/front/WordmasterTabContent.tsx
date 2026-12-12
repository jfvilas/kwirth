import React, { useEffect, useRef, useState } from 'react'
import { IContentProps, ChannelNotStarted } from '@kwirthmagnify/kwirth-common-front'
import { Box, List, ListItem, ListItemText, Typography } from '@mui/material'
import { Spellcheck } from '@mui/icons-material'
import { IWordmasterData } from './WordmasterData'

export const WordmasterTabContent: React.FC<IContentProps> = (props: IContentProps) => {
    const data = props.channelObject?.data as IWordmasterData
    const messages = data?.messages ?? []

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
                <ChannelNotStarted icon={<Spellcheck color='primary' />} name='Wordmaster' hint='Wordmaster not started. Start the channel to see its data.' channelObject={props.channelObject} />
            </Box>
        )
    }

    return (
        <Box ref={containerRef} sx={{ display: 'flex', flexDirection: 'column', height: `calc(100vh - ${containerTop}px - 8px)`, p: 2, gap: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Spellcheck color='primary' />
                <Typography variant='h6'>Wordmaster</Typography>
            </Box>
            <List dense sx={{ overflow: 'auto', flex: 1 }}>
                {messages.map((msg, i) => (
                    <ListItem key={i} disablePadding>
                        <ListItemText primary={msg} slotProps={{ primary: { variant: 'body2', sx: { fontFamily: 'monospace' } } }} />
                    </ListItem>
                ))}
            </List>
        </Box>
    )
}
