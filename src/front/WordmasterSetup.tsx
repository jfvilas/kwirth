import React from 'react'
import { Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material'
import { WordmasterTile } from './icons'
import { ISetupProps } from '@kwirthmagnify/kwirth-common-front'
import { WordmasterConfig, WordmasterInstanceConfig } from './WordmasterConfig'

const WordmasterIcon = <WordmasterTile />

const WordmasterSetup: React.FC<ISetupProps> = (props: ISetupProps) => {
    const instanceConfig: WordmasterInstanceConfig = props.setupConfig?.channelInstanceConfig || new WordmasterInstanceConfig()
    const config: WordmasterConfig = props.setupConfig?.channelConfig || new WordmasterConfig()

    const ok = () => {
        props.onChannelSetupClosed(props.channel, { channelId: props.channel.channelId, channelConfig: config, channelInstanceConfig: instanceConfig }, true, false)
    }

    const cancel = () => {
        props.onChannelSetupClosed(props.channel, { channelId: props.channel.channelId, channelConfig: undefined, channelInstanceConfig: undefined }, false, false)
    }

    return (
        // never shown (requirements.setup = false): the minimal dialog the IChannel contract asks for
        <Dialog open={true}>
            <DialogTitle>Wordmaster</DialogTitle>
            <DialogContent>
            </DialogContent>
            <DialogActions>
                <Button variant='contained' onClick={ok}>OK</Button>
                <Button onClick={cancel}>Cancel</Button>
            </DialogActions>
        </Dialog>
    )
}

export { WordmasterSetup, WordmasterIcon }
