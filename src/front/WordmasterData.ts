export interface IWordmasterData {
    messages: string[]
    paused: boolean
    started: boolean
}

export class WordmasterData implements IWordmasterData {
    messages: string[] = []
    paused = false
    started = false
}
