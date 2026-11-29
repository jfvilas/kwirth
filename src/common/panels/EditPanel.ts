import { E3270Color, E3270Intensity, I3270Geometry, Painter } from '@jfvilas/kwirth-dce-blockterm'
import { EMessageLevel, paintActionBar, paintPfKeys, paintShortMessage, ROW_COMMAND, ROW_FIRST_BODY, ROW_TITLE, rowPfKeys, SCROLL_LENGTH, scrollCol } from './SdsfLayout'
import { IEditState, indentOf } from './EditBuffer'

/*
    ISPF EDIT, as the reference captures show it, on the model's size:

      row 0   File  Edit  Edit_Settings  Menu  Utilities  Compilers  Test  Help
      row 2   EDIT       SHOP.DEPLOYMENT(API)                         Columns 00001 00072
      row 3   Command ===>                                                  Scroll ===> CSR
      row 4   ****** ***************************** Top of Data ******************************
      ...     000001 apiVersion: apps/v1          the prefix area (6) and the data (72, 124 on a 3278-5)
      last 2  F1=Help  F2=Split  F3=Exit  F5=Rfind  F6=Rchange …

    The prefix area is where line commands are typed over the number; the data is typed over directly. Keys
    are turquoise and values green, as ISPF's HILITE colours a language it knows; comments blue.
*/

const ACTION_BAR = ['File', 'Edit', 'Edit_Settings', 'Menu', 'Utilities', 'Compilers', 'Test', 'Help']
const PF_KEYS = [
    ' F1=Help      F2=Split     F3=Exit      F5=Rfind     F6=Rchange   F7=Up',
    ' F8=Down      F9=Swap     F10=Left     F11=Right    F12=Cancel'
]

export const PREFIX_COL = 1
export const PREFIX_LENGTH = 6
export const DATA_COL = 8
const COMMAND_COL = 14
export const ERROR_PREFIX = '==ERR>'

export const dataWidth = (g: I3270Geometry): number => g.cols - DATA_COL
export const editRows = (g: I3270Geometry): number => rowPfKeys(g) - ROW_FIRST_BODY

export const lineNumberOf = (index: number): string => String(index + 1).padStart(PREFIX_LENGTH, '0')

const KEY = E3270Color.TURQUOISE
const VALUE = E3270Color.GREEN
const COMMENT = E3270Color.BLUE
const MARK = E3270Color.TURQUOISE

// HILITE for YAML: the colour of each character of a line.
export const hiliteOf = (line: string): E3270Color[] => {
    const colors: E3270Color[] = Array.from({ length: line.length }, () => VALUE)
    const comment = /(^|\s)#/.exec(line)
    const code = comment ? comment.index + comment[1].length : line.length
    for (let i = code; i < line.length; i++) colors[i] = COMMENT
    const key = /^(\s*(?:-\s+)*)([^:#'"\s][^:#]*?):(\s|$)/.exec(line.slice(0, code))
    if (key) {
        for (let i = key[1].length; i < key[1].length + key[2].length; i++) colors[i] = KEY
    }
    for (let i = 0; i < code; i++) if (line[i] === '-' && /^\s*$/.test(line.slice(0, i)) && line[i + 1] === ' ') colors[i] = E3270Color.WHITE
    return colors
}

const marker = (p: Painter, row: number, text: string): void => {
    const cols = p.screen.cols
    const stars = cols - 1 - PREFIX_LENGTH - 1 - text.length - 2
    const left = Math.floor(stars / 2)
    p.text(row, PREFIX_COL, '******', { color: E3270Color.RED })
    p.text(row, DATA_COL, `${'*'.repeat(left)} ${text} ${'*'.repeat(stars - left)}`.slice(0, cols - DATA_COL), { color: MARK })
}

/*
    Paints the editor; returns the command and scroll fields and, per line shown, its prefix and data fields.
    `errorLine` is the line marked ==ERR> (where the YAML cannot be read), -1 for none.
*/
export const paintEdit = (p: Painter, edit: IEditState, command: string, scroll: string, message: string, messageLevel: EMessageLevel, longMessage: string, errorLine: number)
    : { command: number; scroll: number; rows: { prefix: number; data: number; line: number; shown: string }[] } => {
    const screen = p.screen
    const width = dataWidth(screen)
    paintActionBar(p, ACTION_BAR)
    const t = edit.target
    p.text(ROW_TITLE, 1, `EDIT       ${t.namespace}.${t.kind}(${t.name})`.toUpperCase().slice(0, screen.cols - 22), { color: E3270Color.TURQUOISE })
    if (message) {
        paintShortMessage(p, message, messageLevel)
    }
    else {
        const columns = `Columns ${String(edit.left + 1).padStart(5, '0')} ${String(edit.left + width).padStart(5, '0')}`
        p.text(ROW_TITLE, screen.cols - columns.length, columns, { color: E3270Color.TURQUOISE })
    }
    p.text(ROW_COMMAND, 1, 'Command ===>', { color: E3270Color.GREEN })
    const commandField = p.input(ROW_COMMAND, COMMAND_COL, scrollCol(screen) - 12 - COMMAND_COL - 2, command, { color: E3270Color.TURQUOISE })
    p.text(ROW_COMMAND, scrollCol(screen) - 12, 'Scroll ===>', { color: E3270Color.GREEN })
    const scrollField = p.input(ROW_COMMAND, scrollCol(screen), SCROLL_LENGTH, scroll, { color: E3270Color.TURQUOISE })

    let row = ROW_FIRST_BODY
    const last = rowPfKeys(screen)
    if (longMessage) {
        p.text(row, 1, longMessage.slice(0, screen.cols - 1), { color: E3270Color.WHITE, intensity: E3270Intensity.HIGH })
        row++
    }
    if (edit.top < 0) {
        marker(p, row, 'Top of Data')
        row++
    }
    const rows: { prefix: number; data: number; line: number; shown: string }[] = []
    for (let i = Math.max(0, edit.top); i < edit.lines.length && row < last; i++, row++) {
        const pending = edit.pending.get(i)
        let prefix = -1
        let shown = ''
        if (i === errorLine) {
            p.text(row, PREFIX_COL, ERROR_PREFIX, { color: E3270Color.RED, intensity: E3270Intensity.HIGH })
        }
        else {
            shown = pending ? pending.padEnd(PREFIX_LENGTH, ' ') : lineNumberOf(i)
            prefix = p.input(row, PREFIX_COL, PREFIX_LENGTH, shown, { color: pending ? E3270Color.WHITE : E3270Color.GREEN, intensity: E3270Intensity.NORMAL })
        }
        const line = edit.lines[i]
        /*
            An empty line comes with its indentation in blanks: what is typed after them keeps its column. Nulls
            would not — a 3270 drops them when it sends a field, and the text would start at the left.
        */
        const shownText = line === '' && edit.left === 0 ? ' '.repeat(Math.min(indentOf(edit.lines, i), width)) : line.slice(edit.left, edit.left + width)
        const data = p.input(row, DATA_COL, width, shownText, { color: VALUE, intensity: E3270Intensity.NORMAL })
        const colors = hiliteOf(line).slice(edit.left, edit.left + width)
        colors.forEach((color, c) => { if (color !== VALUE) p.attribute(row, DATA_COL + c, 1, color) })
        rows.push({ prefix, data, line: i, shown })
    }
    if (row < last && Math.max(0, edit.top) + rows.length >= edit.lines.length) marker(p, row, 'Bottom of Data')
    paintPfKeys(p, PF_KEYS)
    return { command: commandField, scroll: scrollField, rows }
}
