import { IBrowserWindow } from '../TasklistSessionTypes'
import { hostOf } from '../Urls'

/*
    A browser window's title, and its taskbar button's: the PWA's name; a popup's page title; or the page's title (its
    host until it has one) and "Web Browser".
*/
export const browserTitle = (browser: IBrowserWindow): string => {
    const page = browser.title || (browser.url ? hostOf(browser.url) : 'about:blank')
    if (browser.pwa) return browser.pwa.name
    // a popup is its page's own window: its title alone
    return browser.target ? page : `${page} - Web Browser`
}
