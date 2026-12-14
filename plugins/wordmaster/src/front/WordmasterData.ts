import { ICalendarDay, IDailyStats, IDleState, IImportResult, IRoomSummary, IWordmasterSettings, IWordmasterWord } from '../common/WordmasterTypes'

// The console's tabs; the value is what MUI Tabs carries. The settings are a dialog (the ⋮ menu), not a tab.
export enum EWordmasterTab {
    DICTIONARY = 'dictionary',
    CALENDAR = 'calendar',
    STATISTICS = 'statistics',
    ROOMS = 'rooms'                 // F6: the party rooms (RF27)
}

// The periods the statistics offer, counted back from the game's today (its time zone).
export enum EStatsPeriod {
    LAST_7_DAYS = 'last7days',
    LAST_30_DAYS = 'last30days',
    LAST_90_DAYS = 'last90days',
    THIS_MONTH = 'thismonth',
    LAST_MONTH = 'lastmonth',
    THIS_YEAR = 'thisyear',
    CUSTOM = 'custom'
}

export interface IWordmasterData {
    started: boolean
    busy: boolean                                   // a write is on its way: its buttons wait for the answer
    canAdmin: boolean                               // what the back said; it checks it again on every command
    tab: EWordmasterTab
    search: string                                  // the dictionary's search, run by the back
    solutionsOnly: boolean
    counts?: { words: number, solutions: number }
    today?: string                                  // today in the game's time zone
    settings?: IWordmasterSettings
    words: IWordmasterWord[]                        // the page shown
    wordsTotal: number                              // the whole search
    calendar?: ICalendarDay[]
    stats?: IDailyStats[]
    importResult?: IImportResult                    // the last import, until the tab shows it
    exportText?: string                             // the last export, until the tab downloads it
    dle?: IDleState                                 // F5: the DLE check of the solutions
    rooms?: IRoomSummary[]                          // F6: the party rooms, the active ones first
}

export class WordmasterData implements IWordmasterData {
    started = false
    busy = false
    canAdmin = false
    tab = EWordmasterTab.DICTIONARY
    search = ''
    solutionsOnly = false
    counts: { words: number, solutions: number } | undefined = undefined
    today: string | undefined = undefined
    settings: IWordmasterSettings | undefined = undefined
    words: IWordmasterWord[] = []
    wordsTotal = 0
    calendar: ICalendarDay[] | undefined = undefined
    stats: IDailyStats[] | undefined = undefined
    importResult: IImportResult | undefined = undefined
    exportText: string | undefined = undefined
    dle: IDleState | undefined = undefined
    rooms: IRoomSummary[] | undefined = undefined
}
