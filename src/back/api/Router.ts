import express, { NextFunction, Request, Response, Router } from 'express'
import { API_V1, EApiError, IApiErrorBody } from '../../common/WordmasterTypes'
import { answerGuess, answerSolution, answerToday, currentSettings } from './Answers'
import { openApiFor } from './OpenApi'
import { clientOf, createRateLimiter } from './RateLimit'
import { addSpaRoutes } from '../spa/Page'

/*
    The public side of Wordmaster (PRD D7), under <root>/channel/wordmaster with NO Kwirth authentication: the core
    mounts the channel's router as is. Nothing of the console goes through here (its commands are channel commands,
    checked by the channel's scopes).
*/

/*
    🔴 The router the core mounts is the FIRST instance's and it is never replaced: a hot reload or an update builds
    a new instance whose router nobody mounts. So what is mounted only delegates, on every request, to the router of
    the LATEST instance, which each one registers when it is built (Specula's pattern).
*/
const LATEST_ROUTER = '__kwirth_wordmaster_router__'

export const registerRouter = (router: Router): void => {
    (globalThis as unknown as Record<string, Router | undefined>)[LATEST_ROUTER] = router
}

export const buildDelegatingRouter = (): Router => {
    const delegating = Router()
    delegating.use((req: Request, res: Response, next: NextFunction) => {
        const latest = (globalThis as unknown as Record<string, Router | undefined>)[LATEST_ROUTER]
        if (!latest) {
            next()
            return
        }
        latest(req, res, next)
    })
    return delegating
}

// Enough for six five-letter words and a date, with room to spare; anything bigger is not a game.
const BODY_LIMIT = '4kb'

const errorBody = (error: EApiError, message: string): IApiErrorBody => ({ error, message })

export const buildRouter = (log: (text: string) => void, version: string): Router => {
    const router = Router()

    // The limit follows the settings (RF18) without a restart; until they are read, the default of a fresh install.
    let limit = 60
    const allowed = createRateLimiter(() => limit)

    router.get('/health', (_req: Request, res: Response) => {
        res.setHeader('Cache-Control', 'no-store')
        res.json({ ok: true, version })
    })

    const api = Router()
    api.use(express.json({ limit: BODY_LIMIT }))
    api.use(async (req: Request, res: Response, next: NextFunction) => {
        res.setHeader('Cache-Control', 'no-store')
        try {
            limit = (await currentSettings()).rateLimitPerMinute
        }
        catch {
            // No settings (no database): the answers say NOT_READY themselves; the limit keeps its last value.
        }
        if (!allowed(clientOf(req.headers['x-forwarded-for'], req.socket.remoteAddress))) {
            res.status(429).json(errorBody(EApiError.RATE_LIMITED, 'Too many requests: wait a minute'))
            return
        }
        next()
    })

    api.get('/today', async (_req: Request, res: Response) => {
        const reply = await answerToday(log)
        res.status(reply.status).json(reply.body)
    })
    api.post('/guess', async (req: Request, res: Response) => {
        const reply = await answerGuess(log, req.body)
        res.status(reply.status).json(reply.body)
    })
    api.get('/solution/:date', async (req: Request, res: Response) => {
        const reply = await answerSolution(log, req.params.date)
        res.status(reply.status).json(reply.body)
    })
    api.get('/openapi.json', (req: Request, res: Response) => {
        res.json(openApiFor(`${req.baseUrl}`))
    })

    // Anything else under the API: its own 404 in JSON, never the core's HTML.
    api.use((_req: Request, res: Response) => {
        res.status(404).json(errorBody(EApiError.NOT_FOUND, 'No such route'))
    })
    // A body that is not JSON, or too big: the API's 400, not express's HTML page.
    api.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
        res.status(400).json(errorBody(EApiError.BAD_REQUEST, `The request could not be read: ${err.message}`))
    })

    router.use(API_V1, api)
    // The public mobile SPA (F3): the page, its script, its styles and the landing artwork.
    addSpaRoutes(router, version, log)
    return router
}
