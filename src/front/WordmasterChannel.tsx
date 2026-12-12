import { FC } from 'react'
import { IChannel, IChannelRequirements, IChannelObject, IContentProps, ISetupProps, EChannelRefreshAction, IChannelMessageAction } from '@kwirthmagnify/kwirth-common-front'
import { EInstanceConfigScope } from '@kwirthmagnify/kwirth-common'
import { WordmasterSetup, WordmasterIcon } from './WordmasterSetup'
import { WordmasterTabContent } from './WordmasterTabContent'
import { WordmasterConfig, WordmasterInstanceConfig } from './WordmasterConfig'
import { IWordmasterData, WordmasterData } from './WordmasterData'
import { IWordmasterMessageResponse } from '../common/WordmasterTypes'

export class WordmasterChannel implements IChannel {
    private setupVisible = false
    SetupDialog: FC<ISetupProps> = WordmasterSetup
    TabContent: FC<IContentProps> = WordmasterTabContent
    channelId = 'wordmaster'

    requirements: IChannelRequirements = {
        accessString: false,
        clusterUrl: false,
        clusterInfo: false,
        exit: false,
        frontChannels: false,
        backChannels: false,
        metrics: false,
        notifier: false,
        notifications: false,
        setup: true,
        settings: false,
        palette: false,
        userSettings: false,
        webSocket: false,
    }

    getScope = () => EInstanceConfigScope.NONE
    getChannelIcon = (): JSX.Element => WordmasterIcon
    getSetupVisibility = (): boolean => this.setupVisible
    setSetupVisibility = (v: boolean): void => { this.setupVisible = v }

    processChannelMessage = (channelObject: IChannelObject, wsEvent: MessageEvent): IChannelMessageAction => {
        const msg = JSON.parse(wsEvent.data) as IWordmasterMessageResponse
        const data = channelObject.data as IWordmasterData
        if (msg.text) data.messages.push(msg.text)
        return { action: EChannelRefreshAction.REFRESH }
    }

    initChannel = async (channelObject: IChannelObject): Promise<boolean> => {
        channelObject.data = new WordmasterData()
        channelObject.instanceConfig = new WordmasterInstanceConfig()
        channelObject.config = new WordmasterConfig()
        return false
    }

    startChannel = (channelObject: IChannelObject): boolean => {
        const data = channelObject.data as IWordmasterData
        data.messages = []
        data.started = true
        return true
    }

    // 'started' is what the tab reads to show the common not-started screen (ChannelNotStarted) again.
    stopChannel = (channelObject: IChannelObject): boolean => {
        (channelObject.data as IWordmasterData).started = false
        return true
    }
    pauseChannel = (_channelObject: IChannelObject): boolean => true
    continueChannel = (_channelObject: IChannelObject): boolean => true
    socketDisconnected = (_channelObject: IChannelObject): boolean => false
    socketReconnect = (_channelObject: IChannelObject): boolean => false
}
