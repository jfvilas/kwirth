import { FC } from 'react'
import { IChannel, IChannelRequirements, IChannelObject, IContentProps, ISetupProps, EChannelRefreshAction, IChannelMessageAction, ENotifyLevel } from '@kwirthmagnify/kwirth-common-front'
import { EInstanceConfigScope, EInstanceMessageAction, EInstanceMessageFlow, EInstanceMessageType, ESignalMessageLevel, IInstanceMessage, ISignalMessage } from '@kwirthmagnify/kwirth-common'
import { WordmasterSetup, WordmasterIcon } from './WordmasterSetup'
import { WordmasterTabContent } from './WordmasterTabContent'
import { WordmasterConfig, WordmasterInstanceConfig } from './WordmasterConfig'
import { IWordmasterData, WordmasterData } from './WordmasterData'
import { EWordmasterMessageSubtype, IWordmasterResponse, WORDMASTER_RESPONSE } from '../common/WordmasterTypes'

export class WordmasterChannel implements IChannel {
    private setupVisible = false
    SetupDialog: FC<ISetupProps> = WordmasterSetup
    TabContent: FC<IContentProps> = WordmasterTabContent
    channelId = 'wordmaster'

    requirements: IChannelRequirements = {
        accessString: true,     // every command carries it: without it the core drops the command silently
        clusterUrl: true,       // the public page's and the API's URLs are built on it
        clusterInfo: false,
        exit: true,             // the core wires channelObject.exit(): "Exit" in the ⋮ menu / the fullscreen drawer
        frontChannels: false,
        backChannels: false,
        metrics: false,
        notifier: true,         // channelObject.notify(): what the back refuses (not allowed, a word in use…)
        notifications: false,
        setup: false,           // nothing to configure per instance: the game's settings live in the console's Settings tab
        settings: false,
        palette: false,
        userSettings: false,
        webSocket: true,        // the tab's socket: the console's commands go through it
    }

    getScope = () => EInstanceConfigScope.NONE
    getChannelIcon = (): JSX.Element => WordmasterIcon
    getSetupVisibility = (): boolean => this.setupVisible
    setSetupVisibility = (v: boolean): void => { this.setupVisible = v }

    processChannelMessage = (channelObject: IChannelObject, wsEvent: MessageEvent): IChannelMessageAction => {
        const message = JSON.parse(wsEvent.data) as IInstanceMessage
        const data = channelObject.data as IWordmasterData
        switch (message.type) {
            case EInstanceMessageType.SIGNAL: {
                const signal = message as ISignalMessage
                if (signal.flow === EInstanceMessageFlow.RESPONSE && signal.action === EInstanceMessageAction.START) channelObject.instanceId = signal.instance
                // What the back refuses reaches the user, by its level; the buttons stop waiting.
                if (signal.level === ESignalMessageLevel.WARNING || signal.level === ESignalMessageLevel.ERROR) {
                    channelObject.notify?.(channelObject.channelId, signal.level === ESignalMessageLevel.ERROR ? ENotifyLevel.ERROR : ENotifyLevel.WARNING, signal.text ?? '')
                    data.busy = false
                    return { action: EChannelRefreshAction.REFRESH }
                }
                // START answered: the tab asks for its first data as soon as it has an instance.
                return { action: signal.action === EInstanceMessageAction.START ? EChannelRefreshAction.REFRESH : EChannelRefreshAction.NONE }
            }
            case EInstanceMessageType.DATA: {
                const response = message as IWordmasterResponse
                if (response.msgtype !== WORDMASTER_RESPONSE) return { action: EChannelRefreshAction.NONE }
                if (response.canAdmin !== undefined) data.canAdmin = response.canAdmin
                if (response.dle) data.dle = response.dle
                switch (response.subtype) {
                    case EWordmasterMessageSubtype.OVERVIEW:
                        data.counts = response.counts
                        data.settings = response.settings
                        data.today = response.today
                        break
                    case EWordmasterMessageSubtype.WORDS:
                        data.words = response.words ?? []
                        data.wordsTotal = response.total ?? 0
                        break
                    case EWordmasterMessageSubtype.IMPORT:
                        data.importResult = response.importResult
                        data.counts = response.counts
                        break
                    case EWordmasterMessageSubtype.EXPORT:
                        data.exportText = response.exportText ?? ''
                        break
                    case EWordmasterMessageSubtype.CALENDAR:
                        data.calendar = response.calendar ?? []
                        data.today = response.today
                        break
                    case EWordmasterMessageSubtype.STATS:
                        data.stats = response.stats ?? []
                        break
                    case EWordmasterMessageSubtype.SETTINGS:
                        data.settings = response.settings
                        break
                    case EWordmasterMessageSubtype.ROOMS:
                        data.rooms = response.rooms ?? []
                        break
                }
                data.busy = false
                return { action: EChannelRefreshAction.REFRESH }
            }
        }
        return { action: EChannelRefreshAction.NONE }
    }

    initChannel = async (channelObject: IChannelObject): Promise<boolean> => {
        channelObject.data = new WordmasterData()
        channelObject.instanceConfig = new WordmasterInstanceConfig()
        channelObject.config = new WordmasterConfig()
        return false
    }

    startChannel = (channelObject: IChannelObject): boolean => {
        const data = channelObject.data as IWordmasterData
        // A new instance: whatever the previous one showed is gone; the tab asks again.
        Object.assign(data, new WordmasterData(), { tab: data.tab })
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
