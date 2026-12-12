import {
    EApiError, EGuessRejection, EHint, EPartyMode, ERoomStatus, ERoundStatus, MAX_ATTEMPTS, PLAYER_HEADER, ROOMS, WORD_LENGTH
} from '../../common/WordmasterTypes'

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

// F6: the party rooms. The player is their id, in the x-wordmaster-player header.
const json = (ref: string) => ({ 'application/json': { schema: { $ref: `#/components/schemas/${ref}` } } })
const playerHeader = { name: PLAYER_HEADER, in: 'header', required: true, schema: { type: 'string', format: 'uuid' } }
const tokenPath = { name: 'token', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
const roundPath = { name: 'round', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }
const roomAction = (summary: string, extra: object = {}) => ({
    post: {
        summary,
        parameters: [tokenPath, playerHeader],
        ...extra,
        responses: { '200': { description: 'The room', content: json('Room') }, ...errors(400, 403, 404, 409, 429, 503) }
    }
})
const roomPaths = {
    [ROOMS]: {
        post: {
            summary: 'Create a party room',
            requestBody: { required: true, content: json('CreateRoom') },
            responses: { '201': { description: 'The host, in the room', content: json('RoomEntry') }, ...errors(400, 429, 503) }
        }
    },
    [`${ROOMS}/join`]: {
        post: {
            summary: 'Join a room by its token or its code',
            requestBody: { required: true, content: json('JoinRoom') },
            responses: { '201': { description: 'The player, in the room', content: json('RoomEntry') }, ...errors(400, 404, 409, 429, 503) }
        }
    },
    [`${ROOMS}/{token}`]: {
        get: {
            summary: 'The room as the player sees it',
            parameters: [tokenPath, playerHeader],
            responses: { '200': { description: 'The room', content: json('Room') }, ...errors(403, 404, 429, 503) }
        }
    },
    [`${ROOMS}/{token}/events`]: {
        get: {
            summary: 'The room, live (server-sent events: one "room" event per change)',
            parameters: [tokenPath, { name: 'player', in: 'query', required: true, schema: { type: 'string', format: 'uuid' } }],
            responses: { '200': { description: 'text/event-stream' }, ...errors(404, 429, 503) }
        }
    },
    [`${ROOMS}/{token}/start`]: roomAction('Start the room (the host)'),
    [`${ROOMS}/{token}/propose`]: roomAction("Propose the word of your turn", {
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['word'], properties: { word: { type: 'string' } } } } } }
    }),
    [`${ROOMS}/{token}/rounds/{round}/open`]: {
        post: { ...roomAction('Open a round: in window mode, your clock starts').post, parameters: [tokenPath, roundPath, playerHeader] }
    },
    [`${ROOMS}/{token}/rounds/{round}/guess`]: {
        post: {
            summary: 'A guess in a round',
            parameters: [tokenPath, roundPath, playerHeader],
            requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['guess'], properties: { guess: { type: 'string' } } } } } },
            responses: { '200': { description: 'The guess, taken or rejected, and the room', content: json('PartyGuessReply') }, ...errors(400, 403, 404, 409, 429, 503) }
        }
    },
    [`${ROOMS}/{token}/remove`]: roomAction('Take a player out (the host)', {
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['seat'], properties: { seat: { type: 'integer' } } } } } }
    }),
    [`${ROOMS}/{token}/cancel`]: roomAction('Cancel the room (the host)')
}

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
        },
        ...roomPaths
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
            RevealedWord: revealed,
            CreateRoom: {
                type: 'object',
                required: ['name', 'mode'],
                properties: {
                    name: { type: 'string', maxLength: 20, description: "The host's visible name" },
                    mode: { type: 'string', enum: Object.values(EPartyMode) },
                    proposeSeconds: { type: 'integer', description: 'Time to propose a word: 60 live, 900 in window mode by default' },
                    playSeconds: { type: 'integer', description: 'Live modes: time to play a round, 180 by default' },
                    windowMinutes: { type: 'integer', description: 'Window mode: how long the room lasts, 240 by default' }
                }
            },
            JoinRoom: {
                type: 'object',
                required: ['room', 'name'],
                properties: {
                    room: { type: 'string', description: "The room's token, or its 6-letter code while it may be joined" },
                    name: { type: 'string', maxLength: 20 }
                }
            },
            RoomEntry: {
                type: 'object',
                required: ['playerId', 'room'],
                properties: {
                    playerId: { type: 'string', format: 'uuid', description: 'Keep it: it is the player in this room (x-wordmaster-player)' },
                    room: { $ref: '#/components/schemas/Room' }
                }
            },
            Room: {
                type: 'object',
                description: 'The room as the player sees it. A round\'s word only to its proposer, to a player who finished it, or to all once closed.',
                properties: {
                    token: { type: 'string', format: 'uuid' },
                    code: { type: 'string' },
                    mode: { type: 'string', enum: Object.values(EPartyMode) },
                    status: { type: 'string', enum: Object.values(ERoomStatus) },
                    now: { type: 'string', format: 'date-time' },
                    me: { type: 'object' },
                    players: { type: 'array', items: { type: 'object' } },
                    rounds: { type: 'array', items: { type: 'object', properties: { status: { type: 'string', enum: Object.values(ERoundStatus) } } } }
                }
            },
            PartyGuessReply: {
                type: 'object',
                required: ['accepted', 'room'],
                properties: {
                    accepted: { type: 'boolean' },
                    rejection: { type: 'string', enum: Object.values(EGuessRejection) },
                    room: { $ref: '#/components/schemas/Room' }
                }
            }
        }
    }
})
