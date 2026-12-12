import { IInstanceMessage } from '@kwirthmagnify/kwirth-common'

export interface IWordmasterInstanceConfig {
}

export interface IWordmasterMessage extends IInstanceMessage {
    msgtype: 'wordmastermessage'
}

export interface IWordmasterMessageResponse extends IInstanceMessage {
    msgtype: 'wordmastermessageresponse'
    text: string
}
