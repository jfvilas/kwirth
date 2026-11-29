import { IChannelObject } from '@kwirthmagnify/kwirth-common-front'
import { EInstanceMessageAction, EInstanceMessageFlow, EInstanceMessageType } from '@kwirthmagnify/kwirth-common'
import { ITasklistMessage, ITasklistMessageResponse, ITasklistRequest } from '../common/TasklistTypes'

export const REQUEST_TIMEOUT_MS = 30000

interface IPending {
    resolve: (response: ITasklistMessageResponse) => void
    reject: (reason: Error) => void
    timer: ReturnType<typeof setTimeout>
}

// What the session asks through: the tab's websocket in the browser, a fake in the tests.
export interface ITasklistDataSource {
    // timeout: how long the answer is waited for (REQUEST_TIMEOUT_MS when not said)
    request(request: ITasklistRequest, timeout?: number): Promise<ITasklistMessageResponse>
    // sent and not waited for: its answer, if any, is dropped (the remote browser's screen bytes, D33)
    send(request: ITasklistRequest): void
}

/*
    The tab's websocket. Each request carries an id and waits for the response with that id, which
    processChannelMessage hands in.

    ⚠️ The socket and the instance are read on EVERY request, never kept: stopping and starting the channel opens a
    new websocket, and a source holding the old one would send into a closed socket.
*/
export class TasklistBackSource implements ITasklistDataSource {
    private readonly channelObject: IChannelObject
    private pending = new Map<string, IPending>()
    private sequence = 0

    constructor(channelObject: IChannelObject) {
        this.channelObject = channelObject
    }

    // The message for a request, with an id of its own; undefined while the socket is not there to take it.
    private messageOf = (request: ITasklistRequest): { ws: WebSocket; message: ITasklistMessage } | undefined => {
        const ws = this.channelObject.webSocket
        const instance = this.channelObject.instanceId
        if (!ws || ws.readyState !== WebSocket.OPEN || !instance) return undefined
        const message: ITasklistMessage = {
            ...request,
            action: EInstanceMessageAction.COMMAND,
            flow: EInstanceMessageFlow.REQUEST,
            type: EInstanceMessageType.DATA,
            channel: 'tasklist',
            instance,
            msgtype: 'tasklistmessage',
            id: `${Date.now()}-${++this.sequence}`,
            accessKey: this.channelObject.accessString ?? ''
        }
        return { ws, message }
    }

    send = (request: ITasklistRequest): void => {
        const out = this.messageOf(request)
        out?.ws.send(JSON.stringify(out.message))
    }

    request = (request: ITasklistRequest, timeout: number = REQUEST_TIMEOUT_MS): Promise<ITasklistMessageResponse> => {
        const out = this.messageOf(request)
        if (!out) return Promise.reject(new Error('The channel is not connected to Kwirth: start it again.'))
        const { ws, message } = out
        const id = message.id
        return new Promise<ITasklistMessageResponse>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id)
                reject(new Error(`Kwirth did not answer in ${timeout / 1000} seconds.`))
            }, timeout)
            this.pending.set(id, { resolve, reject, timer })
            ws.send(JSON.stringify(message))
        })
    }

    // A response arrived: to whoever asked. Returns false when nobody was waiting for it (late or foreign).
    resolve = (response: ITasklistMessageResponse): boolean => {
        const pending = this.pending.get(response.id)
        if (!pending) return false
        clearTimeout(pending.timer)
        this.pending.delete(response.id)
        pending.resolve(response)
        return true
    }

    // The socket went away: nobody will answer what is pending.
    rejectAll = (reason: string): void => {
        for (const pending of this.pending.values()) {
            clearTimeout(pending.timer)
            pending.reject(new Error(reason))
        }
        this.pending.clear()
    }
}
