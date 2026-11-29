import { IDesktopIconPosition, ITasklistPreferences } from './TasklistSessionTypes'
import { pwasOf } from './Urls'

/*
    The icons' positions as read back from the user's preferences (D34): only those with whole, non negative
    coordinates are taken; anything else is dropped, and the icon goes back to where it starts.
*/
export const iconsOf = (data: unknown): Record<string, IDesktopIconPosition> => {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
    return Object.fromEntries(Object.entries(data as Record<string, unknown>).flatMap(([id, value]) => {
        const p = value as Partial<IDesktopIconPosition> | null
        const valid = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0
        return p && valid(p.x) && valid(p.y) ? [[id, { x: Math.round(p.x), y: Math.round(p.y) }]] : []
    }))
}

// KubernetesXP's preferences as read back: whatever is not what it should be is left out, never shown.
export const preferencesOf = (data: unknown): ITasklistPreferences => {
    const p = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as Partial<Record<keyof ITasklistPreferences, unknown>>
    return { pwas: pwasOf(p.pwas), icons: iconsOf(p.icons) }
}
