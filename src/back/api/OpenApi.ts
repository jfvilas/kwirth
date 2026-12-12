import { EApiError, EGuessRejection, EHint, MAX_ATTEMPTS, WORD_LENGTH } from '../../common/WordmasterTypes'

// RF13: the public API's contract, served at /api/v1/openapi.json with this Kwirth's address as its server.

const errorBody = {
    type: 'object',
    required: ['error', 'message'],
    properties: {
        error: { type: 'string', enum: Object.values(EApiError) },
        message: { type: 'string' }
    }
}

const revealed = {
    type: 'object',
    required: ['date', 'number', 'word', 'display', 'raeUrl'],
    properties: {
        date: { type: 'string', format: 'date' },
        number: { type: 'integer', description: 'Game #, counted from the start date' },
        word: { type: 'string', description: 'Normalized: uppercase, no accents, Ñ kept' },
        display: { type: 'string', description: 'As written, lowercase, accents included' },
        raeUrl: { type: 'string', format: 'uri', description: 'Its entry in the RAE dictionary' }
    }
}

const errors = (...codes: number[]) => Object.fromEntries(codes.map(c => [String(c), { description: 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } }]))

export const openApiFor = (serverUrl: string) => ({
    openapi: '3.0.3',
    info: {
        title: 'Wordmaster API',
        version: '1',
        description: `The daily word game: one secret ${WORD_LENGTH}-letter Spanish word a day, the same for everybody, `
            + `${MAX_ATTEMPTS} attempts. No authentication; requests are rate limited per client. `
            + 'The word of the day is only returned once a game is over, or for a day already past.'
    },
    servers: [{ url: serverUrl, description: 'This Kwirth' }],
    paths: {
        '/today': {
            get: {
                summary: "Today's game (never its word)",
                responses: {
                    '200': { description: "Today's game", content: { 'application/json': { schema: { $ref: '#/components/schemas/Today' } } } },
                    ...errors(429, 503)
                }
            }
        },
        '/guess': {
            post: {
                summary: 'Score a guess',
                description: 'Send every guess of the game so far, the new one last. A rejected guess uses no attempt.',
                requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/GuessRequest' } } } },
                responses: {
                    '200': { description: 'The guess, scored or rejected', content: { 'application/json': { schema: { $ref: '#/components/schemas/GuessResponse' } } } },
                    ...errors(400, 409, 429, 503)
                }
            }
        },
        '/solution/{date}': {
            get: {
                summary: 'The word of a day already past',
                parameters: [{ name: 'date', in: 'path', required: true, schema: { type: 'string', format: 'date' } }],
                responses: {
                    '200': { description: 'The word', content: { 'application/json': { schema: { $ref: '#/components/schemas/RevealedWord' } } } },
                    ...errors(400, 403, 404, 429, 503)
                }
            }
        }
    },
    components: {
        schemas: {
            Error: errorBody,
            Today: {
                type: 'object',
                required: ['date', 'number', 'length', 'maxAttempts'],
                properties: {
                    date: { type: 'string', format: 'date' },
                    number: { type: 'integer' },
                    length: { type: 'integer', example: WORD_LENGTH },
                    maxAttempts: { type: 'integer', example: MAX_ATTEMPTS }
                }
            },
            GuessRequest: {
                type: 'object',
                required: ['date', 'guesses'],
                properties: {
                    date: { type: 'string', format: 'date', description: 'The day of the game, as /today gave it' },
                    guesses: { type: 'array', minItems: 1, maxItems: MAX_ATTEMPTS, items: { type: 'string' } }
                }
            },
            GuessResponse: {
                type: 'object',
                required: ['accepted', 'over', 'won'],
                properties: {
                    accepted: { type: 'boolean' },
                    rejection: { type: 'string', enum: Object.values(EGuessRejection) },
                    hints: { type: 'array', items: { type: 'string', enum: Object.values(EHint) } },
                    over: { type: 'boolean' },
                    won: { type: 'boolean' },
                    solution: { $ref: '#/components/schemas/RevealedWord' }
                }
            },
            RevealedWord: revealed
        }
    }
})
