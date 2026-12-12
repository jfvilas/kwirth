import { NextFunction, Request, Response, Router } from 'express'
import SPA_JS from 'wordmaster-spa:js'
import SPA_CSS from 'wordmaster-spa:css'
import LANDING_SVG from '../../public/wordmaster.svg'
import FAVICON_SVG from '../../public/favicon.svg'
import { currentSettings } from '../api/Answers'

/*
    The public mobile SPA (F3), served by the channel's router at <root>/channel/wordmaster/ with no Kwirth login.
    D16: it may not be framed by another site (frame-ancestors 'none' + X-Frame-Options), and its own policy only
    lets it load what this same router serves.
*/

const PAGE_POLICY = [
    "default-src 'self'",
    "img-src 'self' data:",
    "style-src 'self'",
    "script-src 'self'",
    "connect-src 'self'",
    "font-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'"
].join('; ')

const escapeHtml = (text: string): string =>
    text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] ?? c))

// Relative URLs on purpose: the page is always reached with its trailing slash, wherever Kwirth is published.
export const pageHtml = (title: string, version: string): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#121a30">
<meta name="color-scheme" content="dark">
<title>${escapeHtml(title)}</title>
<link rel="icon" href="favicon.svg?v=${encodeURIComponent(version)}" type="image/svg+xml">
<link rel="stylesheet" href="app.css?v=${encodeURIComponent(version)}">
<script src="app.js?v=${encodeURIComponent(version)}" defer></script>
</head>
<body>
<main id="app" data-title="${escapeHtml(title)}"></main>
<noscript>Wordmaster needs JavaScript.</noscript>
</body>
</html>`

const OFF_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Wordmaster</title><link rel="stylesheet" href="app.css"></head>
<body><main class="off"><h1>Wordmaster</h1><p>The game is switched off. Come back later.</p></main></body></html>`

const protectPage = (res: Response): void => {
    res.setHeader('Content-Security-Policy', PAGE_POLICY)
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    // The page is tiny and names its assets by version: it is always asked again, the assets answer 304 by ETag.
    res.setHeader('Cache-Control', 'no-cache')
}

export const addSpaRoutes = (router: Router, version: string, log: (text: string) => void): void => {
    router.get('/', async (req: Request, res: Response) => {
        // <root>/channel/wordmaster without its slash: relative URLs would point one level up.
        const [path, query] = req.originalUrl.split('?')
        if (!path.endsWith('/')) {
            res.redirect(301, `${path}/${query ? `?${query}` : ''}`)
            return
        }
        protectPage(res)
        let title = 'Wordmaster'
        try {
            const settings = await currentSettings()
            if (!settings.publicEnabled) {
                res.status(503).type('html').send(OFF_PAGE)
                return
            }
            title = settings.pageTitle
        }
        catch (err) {
            // No database yet: the page is served anyway, and the SPA says "not ready" with the API's answer.
            log(`[wordmaster] page served without settings: ${err}`)
        }
        res.type('html').send(pageHtml(title, version))
    })

    const asset = (type: string, body: string) => (_req: Request, res: Response, _next: NextFunction): void => {
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.setHeader('Cache-Control', 'no-cache')
        res.type(type).send(body)
    }
    router.get('/app.js', asset('application/javascript', SPA_JS))
    router.get('/app.css', asset('text/css', SPA_CSS))
    router.get('/landing.svg', asset('image/svg+xml', LANDING_SVG))
    router.get('/favicon.svg', asset('image/svg+xml', FAVICON_SVG))
}
