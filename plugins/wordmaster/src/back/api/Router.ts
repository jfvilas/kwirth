import express, { NextFunction, Request, Response, Router } from 'express'
import { getDce, hasDce } from '@kwirthmagnify/kwirth-common-back'
import type { ISwaggerUi } from '@kwirthmagnify/kwirth-dce-swagger-ui'
import { API_V1, API_DOCS, EApiError, IApiErrorBody, IRoomView, PLAYER_HEADER, ROOMS, SWAGGER_UI_DCE } from '../../common/WordmasterTypes'
import {
    IReply, answerCancelMatch, answerClose, answerCreate, answerJoin, answerLaunch, answerPartyGuess, answerPropose,
    answerLeave, answerRemove, answerRoom, streamStart, subscribe
} from '../party/Rooms'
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

// apiBase is the API's own path (req.baseUrl of its router): the link works with or without a trailing slash.
const noDcePage = (apiBase: string): string => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Wordmaster API</title></head><body style="font-family:sans-serif;max-width:40em;margin:3em auto">
<h1>Wordmaster API</h1>
<p>The page to try the API needs the <b>swagger-ui</b> DCE, which is not installed in this Kwirth. Install it from Kwirth's extensions (type <i>DCE</i>).</p>
<p>The OpenAPI document is still here: <a href="${apiBase}/openapi.json">openapi.json</a>.</p>
</body></html>`

const errorBody = (error: EApiError, message: string): IApiErrorBody => ({ error, message })

// A live stream says it is alive this often, so that no proxy closes it for being idle.
const STREAM_PING_MS = 25_000

/*
    F6 — the party rooms (PRD §11). The player is their id (RF22), in the x-wordmaster-player header; the live
    stream (D25, an EventSource, which cannot send headers) takes it as ?player=.
*/
const addRoomRoutes = (api: Router, log: (text: string) => void): void => {
    const player = (req: Request): unknown => req.headers[PLAYER_HEADER]
    const send = <T>(res: Response, reply: IReply<T>): void => { res.status(reply.status).json(reply.body) }
    const roundOf = (req: Request): number => Number.parseInt(req.params.round, 10)

    api.post(ROOMS, async (req: Request, res: Response) => send(res, await answerCreate(log, req.body, clientOf(req.headers['x-forwarded-for'], req.socket.remoteAddress))))
    api.post(`${ROOMS}/join`, async (req: Request, res: Response) => send(res, await answerJoin(log, req.body)))
    api.get(`${ROOMS}/:token`, async (req: Request, res: Response) => send(res, await answerRoom(log, req.params.token, player(req))))
    api.post(`${ROOMS}/:token/matches`, async (req: Request, res: Response) => send(res, await answerLaunch(log, req.params.token, player(req), req.body)))
    api.post(`${ROOMS}/:token/matches/current/cancel`, async (req: Request, res: Response) => send(res, await answerCancelMatch(log, req.params.token, player(req))))
    api.post(`${ROOMS}/:token/propose`, async (req: Request, res: Response) => send(res, await answerPropose(log, req.params.token, player(req), req.body)))
    api.post(`${ROOMS}/:token/rounds/:round/guess`, async (req: Request, res: Response) => send(res, await answerPartyGuess(log, req.params.token, player(req), roundOf(req), req.body)))
    api.post(`${ROOMS}/:token/remove`, async (req: Request, res: Response) => send(res, await answerRemove(log, req.params.token, player(req), req.body)))
    api.post(`${ROOMS}/:token/leave`, async (req: Request, res: Response) => send(res, await answerLeave(log, req.params.token, player(req))))
    api.post(`${ROOMS}/:token/close`,async (req: Request, res: Response) => send(res, await answerClose(log, req.params.token, player(req))))

    // D25: the room as this player sees it, again on every change, as server-sent events.
    api.get(`${ROOMS}/:token/events`, async (req: Request, res: Response) => {
        const playerId = req.query.player
        let first: IRoomView | undefined
        try {
            first = await streamStart(req.params.token, playerId)
        }
        catch (err) {
            log(`[wordmaster] party stream: ${err instanceof Error ? err.message : String(err)}`)
            res.status(503).json(errorBody(EApiError.NOT_READY, 'Wordmaster is not ready: try again in a moment'))
            return
        }
        if (!first) {
            res.status(404).json(errorBody(EApiError.NOT_FOUND, 'There is no such room, or you are not in it'))
            return
        }
        res.status(200)
        res.setHeader('Content-Type', 'text/event-stream')
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Connection', 'keep-alive')
        res.setHeader('X-Accel-Buffering', 'no')        // nginx: do not hold the events back
        res.flushHeaders()
        const write = (view: IRoomView): void => { res.write(`event: room\ndata: ${JSON.stringify(view)}\n\n`) }
        write(first)
        const unsubscribe = subscribe(req.params.token, { playerId: String(playerId), send: write })
        const ping = setInterval(() => res.write(': ping\n\n'), STREAM_PING_MS)
        req.on('close', () => {
            clearInterval(ping)
            unsubscribe()
        })
    })
}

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
    addRoomRoutes(api, log)
    api.get('/openapi.json', (req: Request, res: Response) => {
        res.json(openApiFor(`${req.baseUrl}`))
    })
    // The page to read and try the API: Swagger UI from the core's DCE (optional; without it, a page that says so).
    api.use(API_DOCS, (req: Request, res: Response, next: NextFunction) => {
        if (!hasDce(SWAGGER_UI_DCE)) {
            // req.baseUrl here is the docs' mount (…/api/v1/docs): the API is its parent.
            res.status(503).type('html').send(noDcePage(req.baseUrl.slice(0, -API_DOCS.length)))
            return
        }
        getDce<ISwaggerUi>(SWAGGER_UI_DCE).handler({ specUrl: '../openapi.json', title: 'Wordmaster API' })(req, res, next)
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
    addSpaRoutes(router, log)
    return router
}
