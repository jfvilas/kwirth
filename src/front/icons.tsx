import React from 'react'
import { SvgIcon, SvgIconProps } from '@mui/material'

/*
    Wordmaster's icon (the user's design, 2026-12-12): a W on a letter tile, as a word-game tile, in line art.
    Its own SVG, as the project does for an icon only one plugin uses; the same drawing is the 'icon' of
    package.json and, filled, the SPA's favicon (src/back/spa/Page.ts).
*/
export const WordmasterTile = (props: SvgIconProps) => (
    <SvgIcon {...props}>
        <g fill='none' stroke='currentColor' strokeWidth={1.8} strokeLinecap='round' strokeLinejoin='round'>
            <rect x='3' y='3' width='18' height='18' rx='3' />
            <path d='M7 8l2.5 8 2.5-6 2.5 6 2.5-8' />
        </g>
    </SvgIcon>
)
