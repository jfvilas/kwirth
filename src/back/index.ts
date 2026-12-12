import {
    IInstanceConfig, ISignalMessage, IInstanceMessage, AccessKey, accessKeyDeserialize,
    EClusterType, BackChannelData, EInstanceMessageType,
    EInstanceMessageAction, EInstanceMessageFlow, ESignalMessageLevel,
    IBackChannelRequirements, IExtensionScope
} from '@kwirthmagnify/kwirth-common'
import { IChannelInstances } from '@kwirthmagnify/kwirth-common'
import { IBackChannelObject, IChannel } from '@kwirthmagnify/kwirth-common-back'
import { Request, Response, Router } from 'express'
import {
    EWordmasterScope, IWordmasterInstanceConfig, IWordmasterRequest, IWordmasterResponse, WORDMASTER_REQUEST, WORDMASTER_RESPONSE,
    WORDMASTER_ROUTER_ALIAS, WORDMASTER_SCOPES, hasWordmasterScope
} from '../common/WordmasterTypes'
import { applyDleSetting, runCommand } from './Console'
import { replaceDleChecker } from './dictionary/Dle'
import { replaceRoomTicker } from './party/Rooms'
import { getSettings } from './db/SettingsRepository'
import { ensureSchemaOnce } from './db/Schema'
import { buildDelegatingRouter, buildRouter, registerRouter } from './api/Router'

declare const __WORDMASTER_VERSION__: string

interface IInstance {
    instanceId: string
    accessKey: AccessKey
    config: IWordmasterInstanceConfig
}

// 'implements IChannel' is what makes the compiler hold this class to the contract: without it, a method
// the core requires (getInstances, for instance) can be missing and the build still passes.
export class WordmasterChannel implements IChannel {
    readonly channelId = 'wordmaster'
    // Its data (dictionary, calendar, counters, settings) is in its own database (db/), never in the core's ConfigMaps.
    readonly requirements: IBackChannelRequirements = { storage: false, providers: [] }
    /*
        Its own router, at the stable <kwirth>/channel/wordmaster (PRD D7): the public game and its API, for anybody,
        with no Kwirth login. What the core mounts is the delegating router of the first instance; every instance
        registers its own as the latest, so that a hot reload is served by the new code.
    */
    readonly providesRouter = true
    readonly routerAlias = WORDMASTER_ROUTER_ALIAS
    router: Router = buildDelegatingRouter()

    clusterInfo: unknown
    backChannelObject: IBackChannelObject
    private webSockets: { ws: WebSocket; lastRefresh: number; instances: IInstance[] }[] = []

    constructor(clusterInfo: unknown, backChannelObject: IBackChannelObject) {
        this.clusterInfo = clusterInfo
        this.backChannelObject = backChannelObject
        registerRouter(buildRouter(this.logWarning, __WORDMASTER_VERSION__))
        replaceDleChecker()
        // F6: the rooms' clock (deadlines of the turns and rounds) and their retention (D24)
        replaceRoomTicker(this.logWarning)
    }

    private logWarning = (text: string): void => { this.backChannelObject.logWarning?.(text) }

    getChannelData = (): BackChannelData => ({
        id: 'wordmaster',
        routable: false,
        pauseable: false,
        modifiable: false,
        reconnectable: true,
        metrics: false,
        sources: [EClusterType.KUBERNETES],
        endpoints: [],
        websocket: false,
        cluster: false,         // standalone (PRD D8): nothing of the cluster, the selector picks the 'none' view
        resourced: false
    })

    // 'admin' at the top of the ladder: without it an administrator key is worth -1 here.
    getChannelScopeLevel = (scope: string): number => ['', 'none', 'cluster', 'admin'].indexOf(scope)

    // The console's RBAC scopes (security editor + validation), checked by the channel on every command (F4).
    getScopeCatalog = (): IExtensionScope[] => WORDMASTER_SCOPES

    // The schema is made at start, so that the first player does not wait for it. A database that is not there yet
    // is not fatal: every answer retries it and says NOT_READY meanwhile.
    startChannel = async (): Promise<void> => {
        try {
            await ensureSchemaOnce()
            // F5: the DLE check goes on where it was, with this code (a hot reload replaced the old checker).
            applyDleSetting(await getSettings())
        }
        catch (err) {
            this.backChannelObject.logWarning?.(`[wordmaster] the database is not reachable yet: ${err}`)
        }
    }

    processProviderEvent = (_providerId: string, _obj: unknown): void => {}
    endpointRequest = async (_endpoint: string, _req: Request, _res: Response): Promise<void> => {}
    websocketRequest = async (_ws: WebSocket): Promise<void> => {}

    /*
        The console's commands (F4). Authorization is the channel's, on every command: VIEW to read anything, ADMIN
        to change anything (runCommand checks canAdmin again). A refusal or a failure reaches the admin as a warning.
    */
    processCommand = async (webSocket: WebSocket, instanceMessage: IInstanceMessage): Promise<boolean> => {
        const instance = this.getInstance(webSocket, instanceMessage.instance)
        if (!instance) {
            this.sendSignal(webSocket, EInstanceMessageAction.NONE, EInstanceMessageFlow.RESPONSE, ESignalMessageLevel.ERROR, instanceMessage.instance, 'Instance not found')
            return false
        }
        const request = instanceMessage as IWordmasterRequest
        if (request.msgtype !== WORDMASTER_REQUEST) return false
        const warn = (text: string): boolean => {
            this.sendSignal(webSocket, EInstanceMessageAction.NONE, EInstanceMessageFlow.RESPONSE, ESignalMessageLevel.WARNING, request.instance, text)
            return false
        }
        if (!hasWordmasterScope(instance.accessKey?.resources, EWordmasterScope.VIEW)) {
            return warn(`You are not allowed to use Wordmaster's console (scope '${EWordmasterScope.VIEW}' needed)`)
        }
        const canAdmin = hasWordmasterScope(instance.accessKey?.resources, EWordmasterScope.ADMIN)
        try {
            const payload = await runCommand(request, canAdmin, instance.accessKey?.id ?? 'console')
            const response: IWordmasterResponse = {
                msgtype: WORDMASTER_RESPONSE,
                channel: this.channelId,
                action: EInstanceMessageAction.COMMAND,
                flow: EInstanceMessageFlow.RESPONSE,
                type: EInstanceMessageType.DATA,
                instance: request.instance,
                ...payload
            }
            webSocket.send(JSON.stringify(response))
            return true
        }
        catch (err) {
            const text = err instanceof Error ? err.message : String(err)
            this.backChannelObject.logWarning?.(`[wordmaster] ${request.command} refused or failed: ${text}`)
            return warn(text)
        }
    }

    addObject = async (webSocket: WebSocket, instanceConfig: IInstanceConfig, _ns: string, _pod: string, _ctr: string): Promise<boolean> => {
        let socket = this.webSockets.find(s => s.ws === webSocket)
        if (!socket) {
            const len = this.webSockets.push({ ws: webSocket, lastRefresh: Date.now(), instances: [] })
            socket = this.webSockets[len - 1]
        }
        if (socket.instances.find(i => i.instanceId === instanceConfig.instance)) return true
        socket.instances.push({
            instanceId: instanceConfig.instance,
            accessKey: accessKeyDeserialize(instanceConfig.accessKey),
            config: instanceConfig.data as IWordmasterInstanceConfig
        })
        return true
    }

    deleteObject = async (webSocket: WebSocket, instanceConfig: IInstanceConfig, _ns: string, _pod: string, _ctr: string): Promise<boolean> => {
        this.removeInstance(webSocket, instanceConfig.instance)
        return true
    }

    pauseContinueInstance = (_webSocket: WebSocket, _instanceConfig: IInstanceConfig, _action: EInstanceMessageAction): void => {}

    modifyInstance = (_ws: WebSocket, _cfg: IInstanceConfig): void => {}

    stopInstance = (webSocket: WebSocket, instanceConfig: IInstanceConfig): void => {
        if (this.getInstance(webSocket, instanceConfig.instance)) {
            this.removeInstance(webSocket, instanceConfig.instance)
            this.sendSignal(webSocket, EInstanceMessageAction.STOP, EInstanceMessageFlow.RESPONSE, ESignalMessageLevel.INFO, instanceConfig.instance, 'Wordmaster stopped')
        }
        else {
            this.sendSignal(webSocket, EInstanceMessageAction.STOP, EInstanceMessageFlow.RESPONSE, ESignalMessageLevel.ERROR, instanceConfig.instance, 'Wordmaster instance not found')
        }
    }

    removeInstance = (webSocket: WebSocket, instanceId: string): void => {
        const socket = this.webSockets.find(s => s.ws === webSocket)
        if (socket) socket.instances = socket.instances.filter(i => i.instanceId !== instanceId)
    }

    containsAsset = (_ws: WebSocket, _ns: string, _pod: string, _ctr: string): boolean => false

    containsInstance = (instanceId: string): boolean =>
        this.webSockets.some(s => s.instances.some(i => i.instanceId === instanceId))

    // What this channel has running, for the Status channel's Plugins tab. A connection counts while it
    // carries an instance: one left with none is on its way out.
    getInstances = (): IChannelInstances => {
        const carrying = this.webSockets.filter(s => s.instances.length > 0)
        return { instances: carrying.reduce((n, s) => n + s.instances.length, 0), connections: carrying.length }
    }

    containsConnection = (webSocket: WebSocket): boolean =>
        Boolean(this.webSockets.find(s => s.ws === webSocket))

    removeConnection = (webSocket: WebSocket): void => {
        this.webSockets = this.webSockets.filter(s => s.ws !== webSocket)
    }

    refreshConnection = (webSocket: WebSocket): boolean => {
        const socket = this.webSockets.find(s => s.ws === webSocket)
        if (socket) {
            socket.lastRefresh = Date.now()
            return true
        }
        return false
    }

    updateConnection = (newWebSocket: WebSocket, instanceId: string): boolean => {
        for (const entry of this.webSockets) {
            if (entry.instances.some(i => i.instanceId === instanceId)) {
                entry.ws = newWebSocket
                return true
            }
        }
        return false
    }

    private sendSignal = (ws: WebSocket, action: EInstanceMessageAction, flow: EInstanceMessageFlow, level: ESignalMessageLevel, instanceId: string, text: string): void => {
        const msg: ISignalMessage = { action, flow, channel: 'wordmaster', instance: instanceId, type: EInstanceMessageType.SIGNAL, text, level }
        ws.send(JSON.stringify(msg))
    }

    private getInstance = (webSocket: WebSocket, instanceId: string): IInstance | undefined => {
        const socket = this.webSockets.find(s => s.ws === webSocket)
        return socket?.instances.find(i => i.instanceId === instanceId)
    }
}
