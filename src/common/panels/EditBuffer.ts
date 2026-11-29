import { IActionTarget } from './ConfirmPopup'

/*
    The text the ISPF editor holds, and what its line commands do to it. Pure, with no screen: the session
    paints it with EditPanel and the tests drive it with lines written by hand.

    Line commands are typed over the line number (the prefix area), as in ISPF:

      I, In     insert one (n) blank lines after          D, Dn   delete this line (n lines)
      R, Rn     repeat this line once (n times)            DD..DD  delete the block
      C, Cn     copy this line (n lines) to A or B         CC..CC  copy the block to A or B
      M, Mn     move this line (n lines) to A or B         MM..MM  move the block to A or B
      A, B      the destination: after or before it        RR..RR  repeat the block once

    What cannot be done yet (a C with no A or B, a block with one end) stays pending in its prefix, as in ISPF,
    and nothing else runs until it is complete or RESET drops it.
*/
export enum EEditLineCommand {
    INSERT = 'I',
    DELETE = 'D',
    REPEAT = 'R',
    COPY = 'C',
    MOVE = 'M',
    AFTER = 'A',
    BEFORE = 'B',
    DELETE_BLOCK = 'DD',
    COPY_BLOCK = 'CC',
    MOVE_BLOCK = 'MM',
    REPEAT_BLOCK = 'RR'
}

// The primary commands only the editor has; the rest (FIND, UP, END…) are SDSF's own.
export enum EEditCommand {
    SAVE = 'save',
    CANCEL = 'cancel',
    CHANGE = 'change',
    RCHANGE = 'rchange',
    RESET = 'reset',
    LOCATE = 'locate'
}

const EDIT_VERBS: Record<string, EEditCommand> = {
    SAVE: EEditCommand.SAVE,
    CANCEL: EEditCommand.CANCEL, CAN: EEditCommand.CANCEL,
    CHANGE: EEditCommand.CHANGE, CHG: EEditCommand.CHANGE, C: EEditCommand.CHANGE,
    RCHANGE: EEditCommand.RCHANGE,
    RESET: EEditCommand.RESET, RES: EEditCommand.RESET,
    LOCATE: EEditCommand.LOCATE, LOC: EEditCommand.LOCATE, L: EEditCommand.LOCATE
}

export const editCommandOf = (verb: string): EEditCommand | undefined => EDIT_VERBS[verb.toUpperCase()]

export interface IEditState {
    target: IActionTarget          // the workload: its kind, namespace and name
    lines: string[]
    original: string               // the text as read (or as last saved): what tells whether it changed
    top: number                    // the first line shown; -1 shows the Top of Data mark above line 0
    left: number                   // the first column shown, 0-based (PF10/PF11)
    managedBy: string              // HELM, ARGOCD, FLUX or '': said when the editor opens
    pending: Map<number, string>   // line index -> a line command not complete yet, still in its prefix
    cursorLine: number             // where the last I put the cursor (its first new line), -1 when none
}

export const editText = (state: IEditState): string => state.lines.join('\n') + '\n'
export const isChanged = (state: IEditState): boolean => editText(state) !== state.original

// The lines of a text: the last newline does not open an empty line.
export const linesOf = (text: string): string[] => {
    const lines = text.split('\n')
    if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
    return lines
}

/*
    What was typed over the line number, without the digits left of it: typing D over 000123 gives D00123,
    which is a D. The shortest start whose rest is still the number as shown.
*/
export const prefixCommandOf = (typed: string, shown: string): string => {
    const text = typed.trimEnd()
    const base = shown.trimEnd()
    for (let k = 0; k <= text.length; k++) {
        const rest = text.slice(k)
        if (rest === '' || base.slice(k) === rest) return text.slice(0, k).trim().toUpperCase()
    }
    return text.trim().toUpperCase()
}

const COMMAND_RE = /^(I|D|R|C|M)(\d*)$|^(A|B)$|^(DD|CC|MM|RR)$/

export const lineCommandOf = (text: string): EEditLineCommand | undefined => {
    const m = COMMAND_RE.exec(text.toUpperCase())
    if (!m) return undefined
    return (m[1] ?? m[3] ?? m[4]) as EEditLineCommand
}

export const lineCommandCount = (text: string): number => {
    const m = COMMAND_RE.exec(text.toUpperCase())
    return m?.[2] ? Math.max(1, Number(m[2])) : 1
}

const BLOCKS: EEditLineCommand[] = [EEditLineCommand.DELETE_BLOCK, EEditLineCommand.COPY_BLOCK, EEditLineCommand.MOVE_BLOCK, EEditLineCommand.REPEAT_BLOCK]

/*
    Runs the line commands typed now plus those still pending, all against the lines as they are, in one go.
    Returns '' when they ran (or are pending), or the ISPF message when they cannot: then nothing changes and
    they stay in their prefixes to be fixed.
*/
export const applyLineCommands = (state: IEditState, typed: Map<number, string>): string => {
    const commands = new Map(state.pending)
    for (const [index, text] of typed) {
        if (text) commands.set(index, text)
        else commands.delete(index)
    }
    state.cursorLine = -1
    if (commands.size === 0) {
        state.pending = commands
        return ''
    }
    const verbs = new Map<number, EEditLineCommand>()
    for (const [index, text] of commands) {
        const verb = lineCommandOf(text)
        if (!verb || index < 0 || index >= state.lines.length) {
            state.pending = commands
            return 'INVALID LINE COMMAND'
        }
        verbs.set(index, verb)
    }
    const at = (verb: EEditLineCommand) => [...verbs].filter(([, v]) => v === verb).map(([i]) => i).sort((a, b) => a - b)

    // blocks are pairs of their two ends; one end alone waits for the other
    const blocks = new Map<EEditLineCommand, [number, number][]>()
    for (const verb of BLOCKS) {
        const ends = at(verb)
        if (ends.length % 2 === 1) {
            state.pending = commands
            return ''
        }
        const pairs: [number, number][] = []
        for (let i = 0; i < ends.length; i += 2) pairs.push([ends[i], ends[i + 1]])
        blocks.set(verb, pairs)
    }

    // a copy or a move: exactly one source and one destination
    const sources = [
        ...at(EEditLineCommand.COPY).map(i => ({ from: i, to: Math.min(i + lineCommandCount(commands.get(i)!), state.lines.length) - 1, move: false })),
        ...at(EEditLineCommand.MOVE).map(i => ({ from: i, to: Math.min(i + lineCommandCount(commands.get(i)!), state.lines.length) - 1, move: true })),
        ...(blocks.get(EEditLineCommand.COPY_BLOCK) ?? []).map(([from, to]) => ({ from, to, move: false })),
        ...(blocks.get(EEditLineCommand.MOVE_BLOCK) ?? []).map(([from, to]) => ({ from, to, move: true }))
    ]
    const destinations = [...at(EEditLineCommand.AFTER).map(i => ({ index: i, after: true })), ...at(EEditLineCommand.BEFORE).map(i => ({ index: i, after: false }))]
    if (sources.length > 1 || destinations.length > 1) {
        state.pending = commands
        return 'CONFLICTING LINE COMMANDS'
    }
    if (sources.length !== destinations.length) {
        state.pending = commands
        return ''
    }
    const source = sources[0]
    const destination = destinations[0]
    if (source?.move && destination.index >= source.from && destination.index <= source.to) {
        state.pending = commands
        return 'INVALID DESTINATION'
    }

    const lines = state.lines
    const deleted = new Set<number>()
    const before = new Map<number, string[]>()
    const after = new Map<number, string[]>()
    const add = (map: Map<number, string[]>, index: number, added: string[]) => map.set(index, [...(map.get(index) ?? []), ...added])
    const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

    for (const i of at(EEditLineCommand.DELETE)) range(i, Math.min(i + lineCommandCount(commands.get(i)!), lines.length) - 1).forEach(d => deleted.add(d))
    for (const [from, to] of blocks.get(EEditLineCommand.DELETE_BLOCK) ?? []) range(from, to).forEach(d => deleted.add(d))
    for (const i of at(EEditLineCommand.REPEAT)) add(after, i, Array.from({ length: lineCommandCount(commands.get(i)!) }, () => lines[i]))
    for (const [from, to] of blocks.get(EEditLineCommand.REPEAT_BLOCK) ?? []) add(after, to, lines.slice(from, to + 1))
    const inserts = new Map<number, number>()
    for (const i of at(EEditLineCommand.INSERT)) inserts.set(i, lineCommandCount(commands.get(i)!))
    if (source) {
        const text = lines.slice(source.from, source.to + 1)
        add(destination.after ? after : before, destination.index, text)
        if (source.move) range(source.from, source.to).forEach(d => deleted.add(d))
    }

    const out: string[] = []
    lines.forEach((line, i) => {
        out.push(...(before.get(i) ?? []))
        if (!deleted.has(i)) out.push(line)
        out.push(...(after.get(i) ?? []))
        const inserted = inserts.get(i)
        if (inserted) {
            if (state.cursorLine < 0) state.cursorLine = out.length
            out.push(...Array.from({ length: inserted }, () => ''))
        }
    })
    state.lines = out
    state.pending = new Map()
    return ''
}

// The indentation a new line takes: that of the last line above it with text, as ISPF lines it up.
export const indentOf = (lines: string[], index: number): number => {
    for (let i = index - 1; i >= 0; i--) {
        if (lines[i].trim()) return lines[i].length - lines[i].trimStart().length
    }
    return 0
}

// The text a line has once its window (left, width) is typed over: what is outside the window stays where it was.
export const mergeWindow = (line: string, typed: string, left: number, width: number): string => {
    const head = line.slice(0, left).padEnd(left, ' ')
    const tail = line.slice(left + width)
    return (head + (tail ? typed.padEnd(width, ' ') : typed) + tail).trimEnd()
}

/*
    The next place a text is, case aside: from a line and column on (that column excluded when `after`), to the
    end, then from the top back to where it started. [-1, -1] when it is nowhere.
*/
export const findNext = (lines: string[], text: string, line: number, col: number, after: boolean): [number, number] => {
    const wanted = text.toUpperCase()
    const start = col + (after ? 1 : 0)
    const indexIn = (i: number, from: number) => (lines[i] ?? '').toUpperCase().indexOf(wanted, from)
    const here = indexIn(line, start)
    if (here >= 0) return [line, here]
    for (let n = 1; n < lines.length; n++) {
        const i = (line + n) % lines.length
        const at = indexIn(i, 0)
        if (at >= 0) return [i, at]
    }
    // back on the line it started from, before where it started
    const first = indexIn(line, 0)
    return first >= 0 && first < start ? [line, first] : [-1, -1]
}
