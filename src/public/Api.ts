import { API_V1, IApiErrorBody, IGuessRequest, IGuessResponse, IToday } from '../common/WordmasterTypes'

// The public API, relative to the page (always served with its trailing slash).

export const isError = (body: unknown): body is IApiErrorBody =>
    typeof body === 'object' && body !== null && 'error' in body

export const getToday = async (): Promise<IToday | IApiErrorBody> => {
    const res = await fetch(`.${API_V1}/today`, { cache: 'no-store' })
    return await res.json() as IToday | IApiErrorBody
}

export const postGuess = async (request: IGuessRequest): Promise<IGuessResponse | IApiErrorBody> => {
    const res = await fetch(`.${API_V1}/guess`, {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request)
    })
    return await res.json() as IGuessResponse | IApiErrorBody
}
