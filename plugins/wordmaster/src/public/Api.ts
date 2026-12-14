import { API_V1, IApiErrorBody, IGuessRequest, IGuessResponse, IToday, PLAYER_HEADER, ROOMS } from '../common/WordmasterTypes'

// The public API, relative to the page (always served with its trailing slash).

export const isError = (body: unknown): body is IApiErrorBody =>
    typeof body === 'object' && body !== null && 'error' in body

export const getToday = async (): Promise<IToday | IApiErrorBody> => {
    const res = await fetch(`.${API_V1}/today`, { cache: 'no-store' })
    return await res.json() as IToday | IApiErrorBody
}

// F6: a call of the party API, as the player whose id is given (RF22).
export const partyCall = async <T>(method: 'GET' | 'POST', path: string, body?: object, playerId?: string): Promise<T | IApiErrorBody> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (playerId) headers[PLAYER_HEADER] = playerId
    const res = await fetch(`.${API_V1}${ROOMS}${path}`, { method, cache: 'no-store', headers, body: body ? JSON.stringify(body) : undefined })
    return await res.json() as T | IApiErrorBody
}

// D25: the room, live. EventSource sends no headers: the player goes in the query.
export const roomStream = (token: string, playerId: string): EventSource =>
    new EventSource(`.${API_V1}${ROOMS}/${encodeURIComponent(token)}/events?player=${encodeURIComponent(playerId)}`)

export const postGuess = async (request: IGuessRequest): Promise<IGuessResponse | IApiErrorBody> => {
    const res = await fetch(`.${API_V1}/guess`, {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request)
    })
    return await res.json() as IGuessResponse | IApiErrorBody
}
