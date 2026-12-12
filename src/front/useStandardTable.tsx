import React, { useMemo, useState } from 'react'
import { SortableHeaderCell, filterRows } from '@kwirthmagnify/kwirth-common-front'

/*
    One way for every table of the console to be the standard one (TableToolbar + SortableHeaderCell): the text
    filter, the sort by any column (front side) and the widths the user drags. The tab draws the toolbar and the rows;
    this keeps their state. The same hook as Agora's.

    - `texts`: what of a row the filter searches: what its cells SHOW.
    - `sortValue`: what a column sorts by, when it is not the field itself. Numbers sort as numbers, the rest as text;
      an absent value sorts first.
*/
export const useStandardTable = <T,>(
    rows: T[],
    texts: (row: T) => Array<string | undefined>,
    initialSort: keyof T,
    initialWidths: Partial<Record<keyof T, number>>,
    testIdPrefix: string,
    sortValue?: (row: T, column: keyof T) => unknown,
    initialDir: 'asc' | 'desc' = 'asc'
) => {
    const [filter, setFilter] = useState('')
    const [sort, setSort] = useState<keyof T>(initialSort)
    const [dir, setDir] = useState<'asc' | 'desc'>(initialDir)
    const [widths, setWidths] = useState<Partial<Record<keyof T, number>>>(initialWidths)

    const shown = useMemo(() => {
        const valueOf = (r: T): unknown => sortValue ? sortValue(r, sort) : r[sort]
        return [...filterRows(rows, filter, texts)].sort((a, b) => {
            const va = valueOf(a), vb = valueOf(b)
            const cmp = va === undefined || va === null ? (vb === undefined || vb === null ? 0 : -1)
                : vb === undefined || vb === null ? 1
                : typeof va === 'number' && typeof vb === 'number' ? va - vb
                : typeof va === 'boolean' && typeof vb === 'boolean' ? Number(va) - Number(vb)
                : String(va).localeCompare(String(vb))
            return dir === 'asc' ? cmp : -cmp
        })
    // texts and sortValue are pure functions of the row: the rows, the filter and the sort are what change the result
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rows, filter, sort, dir])

    const header = (column: keyof T, label: string, align?: 'left' | 'right') => (
        <SortableHeaderCell label={label} active={sort === column} direction={dir} align={align} testId={`${testIdPrefix}-col-${String(column)}`}
            onSort={() => { if (sort === column) setDir(dir === 'asc' ? 'desc' : 'asc'); else { setSort(column); setDir('asc') } }}
            width={widths[column]} onResize={w => setWidths({ ...widths, [column]: w })} />
    )

    return { shown, header, filter, setFilter }
}
