import { createChannelInstance, EChannelRefreshAction, IChannel, IChannelObject, TChannelConstructor } from '@kwirthmagnify/kwirth-common-front'
import {
    EInstanceConfigObject, EInstanceConfigScope, EInstanceConfigView, EInstanceMessageAction, EInstanceMessageFlow, EInstanceMessageType,
    IInstanceConfig, IInstanceMessage
} from '@kwirthmagnify/kwirth-common'

/*
    Another plugin's channel, run inside KubernetesXP (the 3270 Terminal runs SDSF), as Magnify runs its windows'
    channels: an instance made from the constructor the core lends (frontChannels), its own channelObject and its
    own websocket to the same back end, the START signal with the setup's config, and its messages handed to it.
    The host (KubernetesXP) is told when the embedded channel asks for a repaint.
*/
export class EmbeddedChannel {
    readonly channel: IChannel
    readonly channelObject: IChannelObject
    private ws?: WebSocket
    private readonly host: IChannelObject
    private readonly onChange: () => void
    private stopped = false

    constructor(ctor: TChannelConstructor, host: IChannelObject, onChange: () => void) {
        const channel = createChannelInstance(ctor)
        if (!channel) throw new Error('The channel could not be created')
        this.channel = channel
        this.host = host
        this.onChange = onChange
        this.channelObject = {
            clusterName: host.clusterName,
            instanceId: '',
            view: EInstanceConfigView.CLUSTER,
            namespace: '',
            group: '',
            pod: '',
            container: '',
            config: undefined,
            data: undefined,
            instanceConfig: undefined,
            channelId: channel.channelId,
            // the terminal fills its box: the box it is drawn in makes the 'fixed' of full screen its own (see the CSS)
            isFullscreen: true
        } as IChannelObject
        const requirements = channel.requirements
        if (requirements.notifier) this.channelObject.notify = host.notify
        if (requirements.accessString) this.channelObject.accessString = host.accessString
        // read through to KubernetesXP's own channelObject: the core keeps its route ticket current
        if (requirements.clusterUrl) Object.defineProperty(this.channelObject, 'clusterUrl', { configurable: true, enumerable: true, get: () => host.clusterUrl })
    }

    // Init, then the websocket and, once it is open, the START with the setup's answer as the instance's config.
    start = async (instanceConfig: object): Promise<void> => {
        await this.channel.initChannel(this.channelObject)
        this.channelObject.instanceConfig = instanceConfig
        const ws = new WebSocket(this.host.clusterUrl ?? '')
        this.ws = ws
        if (this.channel.requirements.webSocket) this.channelObject.webSocket = ws
        ws.onmessage = (event: MessageEvent) => this.message(event)
        ws.onopen = () => {
            if (this.stopped) return
            this.channel.startChannel(this.channelObject)
            ws.send(JSON.stringify(this.signal(EInstanceMessageAction.START, '', instanceConfig)))
            this.onChange()
        }
        ws.onclose = () => {
            if (this.stopped) return
            this.channel.socketDisconnected(this.channelObject)
            this.onChange()
        }
    }

    // The STOP signal, the channel's own stop, and the socket closed.
    stop = (): void => {
        if (this.stopped) return
        this.stopped = true
        if (this.ws?.readyState === WebSocket.OPEN && this.channelObject.instanceId) {
            this.ws.send(JSON.stringify(this.signal(EInstanceMessageAction.STOP, this.channelObject.instanceId)))
        }
        this.channel.stopChannel(this.channelObject)
        this.ws?.close()
        this.ws = undefined
    }

    private message = (event: MessageEvent): void => {
        let message: IInstanceMessage
        try { message = JSON.parse(event.data) as IInstanceMessage }
        catch { return }
        if (message.action === EInstanceMessageAction.PING || message.channel !== this.channel.channelId) return
        const refresh = this.channel.processChannelMessage(this.channelObject, event)
        if (refresh?.action === EChannelRefreshAction.REFRESH) this.onChange()
        else if (refresh?.action === EChannelRefreshAction.STOP) { this.stop(); this.onChange() }
    }

    private signal = (action: EInstanceMessageAction, instance: string, data?: object): IInstanceConfig => ({
        channel: this.channel.channelId,
        objects: EInstanceConfigObject.PODS,
        action,
        flow: EInstanceMessageFlow.REQUEST,
        type: EInstanceMessageType.SIGNAL,
        instance,
        accessKey: this.host.accessString ?? '',
        scope: this.channel.getScope() || EInstanceConfigScope.NONE,
        view: EInstanceConfigView.CLUSTER,
        namespace: '',
        group: '',
        pod: '',
        container: '',
        data
    })
}
