import { IWordmasterSettings } from '../../common/WordmasterTypes'
import { defaultSettings } from '../../common/Settings'
import { getDb } from './Connection'
import { TABLE_SETTINGS } from './Schema'

const SCOPE = 'global'

/*
    The settings (RF18). The first read writes the defaults, so that the start date (game #1) is the day Wordmaster
    first ran and does not move on every restart.
    A saved row read by a newer version keeps the defaults for the fields it did not have yet.
*/
export const getSettings = async (now: Date = new Date()): Promise<IWordmasterSettings> => {
    const row: { settings_json: string } | undefined = await getDb()(TABLE_SETTINGS).select('settings_json').where({ scope: SCOPE }).first()
    if (row) return { ...defaultSettings(now), ...(JSON.parse(row.settings_json) as Partial<IWordmasterSettings>) }
    const settings = defaultSettings(now)
    await getDb()(TABLE_SETTINGS)
        .insert({ scope: SCOPE, settings_json: JSON.stringify(settings), updated_by: 'wordmaster', updated_at: now.toISOString() })
        .onConflict('scope')
        .ignore()
    // Another process may have written them first: what is stored rules.
    return getSettings(now)
}

export const saveSettings = async (settings: IWordmasterSettings, user: string): Promise<void> => {
    await getDb()(TABLE_SETTINGS)
        .insert({ scope: SCOPE, settings_json: JSON.stringify(settings), updated_by: user, updated_at: new Date().toISOString() })
        .onConflict('scope')
        .merge(['settings_json', 'updated_by', 'updated_at'])
}
