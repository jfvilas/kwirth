import { test } from 'node:test'
import assert from 'node:assert/strict'
import { E3270Color } from '@jfvilas/kwirth-dce-blockterm'
import {
    applyLineCommands, EEditCommand, EEditLineCommand, editCommandOf, editText, findNext, IEditState, indentOf, isChanged, lineCommandCount,
    lineCommandOf, linesOf, mergeWindow, prefixCommandOf
} from '../src/common/panels/EditBuffer'
import { hiliteOf, lineNumberOf } from '../src/common/panels/EditPanel'
import { ESdsfObjectKind } from '../src/common/SdsfTypes'

const state = (lines: string[]): IEditState => ({
    target: { kind: ESdsfObjectKind.DEPLOYMENT, namespace: 'shop', name: 'api', jobId: '' },
    lines: [...lines], original: lines.join('\n') + '\n', top: -1, left: 0, managedBy: '', pending: new Map(), cursorLine: -1
})

const run = (lines: string[], commands: [number, string][], pending: [number, string][] = []) => {
    const s = state(lines)
    s.pending = new Map(pending)
    const error = applyLineCommands(s, new Map(commands))
    return { s, error }
}

const L = ['a', 'b', 'c', 'd', 'e']

test('the text and the lines: the last newline opens no line; changed is against the text as read', () => {
    assert.deepEqual(linesOf('a\nb\n'), ['a', 'b'])
    assert.deepEqual(linesOf('a\nb'), ['a', 'b'])
    assert.deepEqual(linesOf(''), [''])
    const s = state(['x: 1'])
    assert.equal(editText(s), 'x: 1\n')
    assert.equal(isChanged(s), false)
    s.lines[0] = 'x: 2'
    assert.equal(isChanged(s), true)
})

test('the command typed over a line number, without the digits left of it', () => {
    assert.equal(prefixCommandOf('d00123', '000123'), 'D', 'D typed over the first digit')
    assert.equal(prefixCommandOf('D', '000123'), 'D', 'D and Erase EOF')
    assert.equal(prefixCommandOf('i50123', '000123'), 'I5')
    assert.equal(prefixCommandOf('cc0123', '000123'), 'CC')
    assert.equal(prefixCommandOf('000123', '000123'), '', 'untouched')
    assert.equal(prefixCommandOf('      ', '000123'), '', 'blanked')
    assert.equal(prefixCommandOf('a     ', 'CC    '), 'A', 'over a pending command')
    assert.equal(prefixCommandOf('CC    ', 'CC    '), '')
})

test('line commands and their counts; anything else is not one', () => {
    assert.equal(lineCommandOf('I'), EEditLineCommand.INSERT)
    assert.equal(lineCommandOf('d3'), EEditLineCommand.DELETE)
    assert.equal(lineCommandOf('RR'), EEditLineCommand.REPEAT_BLOCK)
    assert.equal(lineCommandOf('A'), EEditLineCommand.AFTER)
    assert.equal(lineCommandOf('A2'), undefined, 'A takes no count')
    assert.equal(lineCommandOf('X'), undefined)
    assert.equal(lineCommandOf('DD3'), undefined)
    assert.equal(lineCommandCount('I5'), 5)
    assert.equal(lineCommandCount('I'), 1)
    assert.equal(lineCommandCount('D0'), 1)
    assert.equal(editCommandOf('can'), EEditCommand.CANCEL)
    assert.equal(editCommandOf('C'), EEditCommand.CHANGE)
    assert.equal(editCommandOf('l'), EEditCommand.LOCATE)
    assert.equal(editCommandOf('zap'), undefined)
})

test('I inserts blank lines after, the cursor on the first; D and Dn delete; R and Rn repeat', () => {
    let r = run(L, [[1, 'I2']])
    assert.deepEqual(r.s.lines, ['a', 'b', '', '', 'c', 'd', 'e'])
    assert.equal(r.s.cursorLine, 2)
    r = run(L, [[0, 'D'], [3, 'D2']])
    assert.deepEqual(r.s.lines, ['b', 'c'])
    assert.equal(r.s.cursorLine, -1)
    r = run(L, [[4, 'D9']])
    assert.deepEqual(r.s.lines, ['a', 'b', 'c', 'd'], 'past the end: to the end')
    r = run(L, [[2, 'R'], [4, 'R2']])
    assert.deepEqual(r.s.lines, ['a', 'b', 'c', 'c', 'd', 'e', 'e', 'e'])
})

test('blocks: DD and RR between their two ends; one end alone stays pending, and runs with the other later', () => {
    let r = run(L, [[1, 'DD'], [3, 'DD']])
    assert.deepEqual(r.s.lines, ['a', 'e'])
    r = run(L, [[0, 'RR'], [1, 'RR']])
    assert.deepEqual(r.s.lines, ['a', 'b', 'a', 'b', 'c', 'd', 'e'])
    r = run(L, [[1, 'DD'], [4, 'D']])
    assert.equal(r.error, '')
    assert.deepEqual(r.s.lines, L, 'nothing runs while a block is open')
    assert.deepEqual([...r.s.pending], [[1, 'DD'], [4, 'D']])
    const later = r.s
    assert.equal(applyLineCommands(later, new Map([[2, 'DD']])), '')
    assert.deepEqual(later.lines, ['a', 'd'], 'the pending D and the closed block, together')
    assert.equal(later.pending.size, 0)
})

test('C and M with A or B, single, counted or in blocks; with no destination they wait', () => {
    assert.deepEqual(run(L, [[0, 'C'], [2, 'A']]).s.lines, ['a', 'b', 'c', 'a', 'd', 'e'])
    assert.deepEqual(run(L, [[0, 'C2'], [4, 'B']]).s.lines, ['a', 'b', 'c', 'd', 'a', 'b', 'e'])
    assert.deepEqual(run(L, [[0, 'M'], [4, 'A']]).s.lines, ['b', 'c', 'd', 'e', 'a'])
    assert.deepEqual(run(L, [[1, 'MM'], [2, 'MM'], [0, 'B']]).s.lines, ['b', 'c', 'a', 'd', 'e'])
    assert.deepEqual(run(L, [[3, 'CC'], [4, 'CC'], [0, 'A']]).s.lines, ['a', 'd', 'e', 'b', 'c', 'd', 'e'])
    const waiting = run(L, [[0, 'C']])
    assert.equal(waiting.error, '')
    assert.deepEqual(waiting.s.lines, L)
    assert.deepEqual([...waiting.s.pending], [[0, 'C']])
    const alone = run(L, [[0, 'A']])
    assert.deepEqual([...alone.s.pending], [[0, 'A']], 'a destination with nothing to put there waits too')
})

test('what cannot run says why and changes nothing: unknown, two sources, a move into itself; blanking drops a pending one', () => {
    let r = run(L, [[0, 'X']])
    assert.equal(r.error, 'INVALID LINE COMMAND')
    assert.deepEqual(r.s.lines, L)
    r = run(L, [[0, 'C'], [1, 'M'], [4, 'A']])
    assert.equal(r.error, 'CONFLICTING LINE COMMANDS')
    r = run(L, [[0, 'C'], [3, 'A'], [4, 'B']])
    assert.equal(r.error, 'CONFLICTING LINE COMMANDS')
    r = run(L, [[0, 'MM'], [3, 'MM'], [2, 'A']])
    assert.equal(r.error, 'INVALID DESTINATION')
    assert.deepEqual(r.s.lines, L)
    r = run(L, [[0, 'C'], [9, 'A']])
    assert.equal(r.error, 'INVALID LINE COMMAND', 'a line that is not there')
    r = run(L, [[0, '']], [[0, 'CC']])
    assert.equal(r.s.pending.size, 0)
    assert.deepEqual(run(L, []).s.lines, L)
})

test('new lines line up with the last line above that has text; typing over a window keeps what is outside it', () => {
    assert.equal(indentOf(['spec:', '  replicas: 1', ''], 3), 2)
    assert.equal(indentOf(['', ''], 1), 0)
    assert.equal(mergeWindow('  replicas: 1', '  replicas: 3', 0, 72), '  replicas: 3')
    assert.equal(mergeWindow('abcdefghij', 'XY', 2, 3), 'abXY fghij', 'the window is cde (width 3): what follows it stays in its columns')
    assert.equal(mergeWindow('ab', 'X', 5, 3), 'ab   X', 'typed past the end of a short line')
    assert.equal(mergeWindow('abc   ', 'abc   ', 0, 72), 'abc', 'trailing blanks go')
})

test('find: from a place on, case aside, wrapping once; nowhere is -1', () => {
    const lines = ['image: api:1', 'name: API', 'replicas: 1']
    assert.deepEqual(findNext(lines, 'api', 0, 0, false), [0, 7])
    assert.deepEqual(findNext(lines, 'api', 0, 7, true), [1, 6])
    assert.deepEqual(findNext(lines, 'api', 1, 6, true), [0, 7], 'past the end, from the top')
    assert.deepEqual(findNext(lines, 'replicas', 2, 0, true), [2, 0], 'only itself: round the data and back to it, as ISPF')
    assert.deepEqual(findNext(['ab ab'], 'ab', 0, 3, true), [0, 0], 'on its own line, before where it started')
    assert.deepEqual(findNext(lines, 'nope', 0, 0, false), [-1, -1])
})

test('HILITE: keys turquoise, values green, list dashes white, comments blue', () => {
    const colors = hiliteOf('  - name: api # main')
    assert.equal(colors[2], E3270Color.WHITE, 'the dash')
    assert.equal(colors[4], E3270Color.TURQUOISE, 'the key')
    assert.equal(colors[10], E3270Color.GREEN, 'the value')
    assert.equal(colors[15], E3270Color.BLUE, 'the comment')
    assert.equal(hiliteOf('image: "a:b"')[8], E3270Color.GREEN, 'a colon inside the value is the value')
    assert.equal(hiliteOf('# only a comment')[0], E3270Color.BLUE)
    assert.equal(lineNumberOf(0), '000001')
})
