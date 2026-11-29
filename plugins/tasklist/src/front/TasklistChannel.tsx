import { FC } from 'react'
import { IChannel, IChannelRequirements, IChannelObject, IContentProps, ISetupProps, EChannelRefreshAction, IChannelMessageAction } from '@kwirthmagnify/kwirth-common-front'
import { EInstanceMessageAction, EInstanceMessageFlow, EInstanceMessageType, ENotifyLevel, ESignalMessageLevel, IInstanceMessage, IExtensionScope, ISignalMessage } from '@kwirthmagnify/kwirth-common'
import { TasklistSetup, TasklistIcon } from './TasklistSetup'
import { TasklistTabContent } from './TasklistTabContent'
import { ITasklistData, TasklistData } from './TasklistData'
import { ETasklistCommand, ETasklistScope, ITasklistMessageResponse, TASKLIST_SCOPES } from '../common/TasklistTypes'
import { TasklistBackSource } from './TasklistBackSource'
import { TasklistSession } from './TasklistSession'
import { preferencesOf } from './Preferences'

export class TasklistChannel implements IChannel {
    private setupVisible = false
    SetupDialog: FC<ISetupProps> = TasklistSetup
    TabContent: FC<IContentProps> = TasklistTabContent
    channelId = 'tasklist'

    /*
        What KubernetesXP asks of the core is also what it can lend the programs it runs (D31, EmbeddedChannel): the
        Task Manager needs only some of it; the rest is Magnify's (clusterInfo, metrics, backChannels, notifications,
        palette, the clusters, the extension managers). Exit is not lent: it would log the user out of Kwirth.
    */
    requirements: IChannelRequirements = {
        accessString: true,
        clusterUrl: true,
        clusterInfo: true,
        exit: false,
        // the channels the core lends: the 3270 Terminal runs SDSF inside (D25), and the programs theirs (D31)
        frontChannels: true,
        backChannels: true,
        metrics: true,
        notifier: true,
        notifications: true,
        // nothing to ask: the Task Manager opens as XP did, on the Processes tab
        setup: false,
        settings: false,
        palette: true,
        // the user's PWAs (D28) and icons (D34) live in their Kwirth preferences
        userSettings: true,
        webSocket: true,
        clusterManagement: true,
        multiCluster: true,
        openManager: true,
    }

    // The scope the instance is opened with: the lowest that lets the Task Manager open.
    getScope = (): string => ETasklistScope.READ
    getScopeCatalog = (): IExtensionScope[] => TASKLIST_SCOPES
    getChannelIcon = (): JSX.Element => TasklistIcon
    getSetupVisibility = (): boolean => this.setupVisible
    setSetupVisibility = (v: boolean): void => { this.setupVisible = v }

    processChannelMessage = (channelObject: IChannelObject, wsEvent: MessageEvent): IChannelMessageAction => {
        const msg = JSON.parse(wsEvent.data) as IInstanceMessage
        const data = channelObject.data as ITasklistData
        if (msg.type === EInstanceMessageType.SIGNAL) {
            const signal = msg as ISignalMessage
            // A rejection from the core or the channel (no permission, for one): say it, do not swallow it.
            if (signal.level === ESignalMessageLevel.ERROR) {
                channelObject.notify?.(channelObject.channelId, ENotifyLevel.ERROR, signal.text || 'KubernetesXP reported an error')
                return { action: EChannelRefreshAction.NONE }
            }
            if (signal.flow === EInstanceMessageFlow.RESPONSE && signal.action === EInstanceMessageAction.START && signal.instance) {
                channelObject.instanceId = signal.instance
                // the instance exists now: the session can ask for its first snapshot
                data.session?.connected()
                return { action: EChannelRefreshAction.REFRESH }
            }
            return { action: EChannelRefreshAction.NONE }
        }
        // An answer to the session: it repaints by itself through its listeners, nothing to refresh here.
        const response = msg as ITasklistMessageResponse
        if (response.msgtype !== 'tasklistmessageresponse') return { action: EChannelRefreshAction.NONE }
        // a remote browser's screen (D33): its bytes, unasked, to the window showing it
        if (response.command === ETasklistCommand.BROWSER_DATA || response.command === ETasklistCommand.BROWSER_CLOSED) data.session?.browserMessage(response)
        else data.source?.resolve(response)
        return { action: EChannelRefreshAction.NONE }
    }

    initChannel = async (channelObject: IChannelObject): Promise<boolean> => {
        channelObject.data = new TasklistData()
        channelObject.instanceConfig = {}
        channelObject.config = {}
        return false
    }

    startChannel = (channelObject: IChannelObject): boolean => {
        const data = channelObject.data as ITasklistData
        // Restarting keeps nothing from the previous session.
        this.endSession(data, 'The channel was restarted.')
        data.source = new TasklistBackSource(channelObject)
        data.session = new TasklistSession(channelObject.clusterName || 'Kwirth', data.source)
        this.loadPreferences(channelObject, data.session)
        data.started = true
        return true
    }

    // The user's PWAs (D28), from their Kwirth preferences, into the desktop's Start menu.
    private loadPreferences = (channelObject: IChannelObject, session: TasklistSession): void => {
        Promise.resolve(channelObject.readChannelUserPreferences?.(this.channelId))
            .then(saved => session.setPreferences(preferencesOf(saved)))
            .catch(err => console.error('[tasklist] cannot read the user preferences', err))
    }

    stopChannel = (channelObject: IChannelObject): boolean => {
        const data = channelObject.data as ITasklistData
        this.endSession(data, 'The channel was stopped.')
        data.started = false
        return true
    }

    // Another cluster is another machine: nothing of the old one stays (its PIDs, its graphs).
    onClusterSwitch = (channelObject: IChannelObject): void => {
        const data = channelObject.data as ITasklistData
        if (!data.session) return
        const state = data.session.state
        this.endSession(data, 'The cluster was switched.')
        data.source = new TasklistBackSource(channelObject)
        data.session = new TasklistSession(channelObject.clusterName || 'Kwirth', data.source)
        this.loadPreferences(channelObject, data.session)
        // how the window is set is the user's, not the cluster's
        data.session.state = state
    }

    private endSession = (data: ITasklistData, reason: string): void => {
        data.source?.rejectAll(reason)
        data.session?.dispose()
        data.session = undefined
        data.source = undefined
    }

    pauseChannel = (_channelObject: IChannelObject): boolean => true
    continueChannel = (_channelObject: IChannelObject): boolean => true
    // Nobody will answer what was asked over a socket that is gone: the session gets its error now, not in 30 s.
    socketDisconnected = (channelObject: IChannelObject): boolean => {
        (channelObject.data as ITasklistData).source?.rejectAll('The connection to Kwirth was lost.')
        return false
    }
    socketReconnect = (_channelObject: IChannelObject): boolean => false
}
