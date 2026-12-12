import { ERoomStatus, IRoomSummary } from '../../common/WordmasterTypes'
import { IStoredRoom, nextDeadline, summaryOf } from '../party/RoomEngine'
import { getDb } from './Connection'
import { TABLE_ROOMS } from './Schema'

/*
    F6: the party rooms. A room is one document; every change goes through withRoom(), which reads it under a row
    lock (SELECT … FOR UPDATE), lets the engine change it and writes it back in the same transaction: two players
    moving at the same moment are applied one after the other, never one over the other.
*/

const ACTIVE = [ERoomStatus.LOBBY, ERoomStatus.PLAYING]

const columnsOf = (room: IStoredRoom) => ({
    code: room.code ?? null,
    status: room.status,
    mode: room.mode,
    host_name: room.players.find(p => p.host)?.name ?? '',
    players: room.players.filter(p => !p.removed).length,
    created_at: room.createdAt,
    ended_at: room.endedAt ?? null,
    next_deadline: nextDeadline(room) ?? null,
    state_json: JSON.stringify(room)
})

export const insertRoom = async (room: IStoredRoom): Promise<void> => {
    await getDb()(TABLE_ROOMS).insert({ token: room.token, ...columnsOf(room) })
}

export const codeInUse = async (code: string): Promise<boolean> =>
    (await getDb()(TABLE_ROOMS).select('token').where({ code }).first()) !== undefined

export const readRoom = async (token: string): Promise<IStoredRoom | undefined> => {
    const row: { state_json: string } | undefined = await getDb()(TABLE_ROOMS).select('state_json').where({ token }).first()
    return row ? JSON.parse(row.state_json) as IStoredRoom : undefined
}

// The token of a room by its short code (P4 b), which only exists while players may join.
export const tokenOfCode = async (code: string): Promise<string | undefined> => {
    const row: { token: string } | undefined = await getDb()(TABLE_ROOMS).select('token').where({ code }).first()
    return row?.token
}

/*
    Changes a room under its lock. 'change' says whether it changed anything (it may also throw: nothing is
    written). undefined: there is no such room.
*/
export const withRoom = async <T>(token: string, change: (room: IStoredRoom) => [boolean, T]): Promise<{ room: IStoredRoom, changed: boolean, result: T } | undefined> =>
    getDb().transaction(async trx => {
        const row: { state_json: string } | undefined = await trx(TABLE_ROOMS).select('state_json').where({ token }).forUpdate().first()
        if (!row) return undefined
        const room = JSON.parse(row.state_json) as IStoredRoom
        const [changed, result] = change(room)
        if (changed) await trx(TABLE_ROOMS).where({ token }).update(columnsOf(room))
        return { room, changed, result }
    })

export const countActiveRooms = async (): Promise<number> => {
    const row: { n?: string | number } | undefined = await getDb()(TABLE_ROOMS).count({ n: '*' }).whereIn('status', ACTIVE).first()
    return Number(row?.n ?? 0)
}

// The rooms whose clock has something to do.
export const dueRooms = async (now: Date): Promise<string[]> => {
    const rows: { token: string }[] = await getDb()(TABLE_ROOMS).select('token').whereIn('status', ACTIVE).where('next_deadline', '<=', now.toISOString())
    return rows.map(r => r.token)
}

// RF27: the active rooms first, then the latest.
export const listRooms = async (limit: number): Promise<IRoomSummary[]> => {
    const rows: { state_json: string }[] = await getDb()(TABLE_ROOMS)
        .select('state_json')
        .orderByRaw('(status in (?, ?)) desc, created_at desc', ACTIVE)
        .limit(limit)
    return rows.map(r => summaryOf(JSON.parse(r.state_json) as IStoredRoom))
}

// D24: what ended before the cutoff goes, everything in it. How many rooms.
export const deleteEndedBefore = async (cutoff: Date): Promise<number> =>
    getDb()(TABLE_ROOMS).whereNotIn('status', ACTIVE).where('ended_at', '<', cutoff.toISOString()).delete()
