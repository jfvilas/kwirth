/*
    A minimal hunspell reader for RLA-ES (PRD D17): enough to expand its word list into every form, not a spell
    checker. It covers what es_ES.aff uses: FLAG UTF-8 (one character per flag), PFX/SFX with strip, add and
    condition, cross product, and the continuation flags of a suffix (a second suffix, or a prefix, on top of it).
    No compounding, no AF/AM aliases, no morphology: es_ES has none of them.
*/

// One affix rule: strip this from the word, add that, when the word matches the condition.
export interface IAffixRule {
    strip: string
    add: string
    continuation: string            // the flags of the rules that may go on top of this one
    condition: RegExp               // anchored at the word's end (suffix) or start (prefix)
}

// One affix flag of the .aff: its kind, whether it combines with the other kind, and its rules.
export interface IAffix {
    prefix: boolean
    cross: boolean
    rules: IAffixRule[]
}

export type TAffixes = Map<string, IAffix>

// One line of the .dic: the stem and its flags.
export interface IDicEntry {
    stem: string
    flags: string
}

const conditionOf = (condition: string, prefix: boolean): RegExp => {
    const source = condition === '.' ? '' : condition
    return new RegExp(prefix ? `^${source}` : `${source}$`, 'u')
}

export const parseAff = (text: string): TAffixes => {
    const affixes: TAffixes = new Map()
    for (const raw of text.split(/\r?\n/)) {
        const fields = raw.trim().split(/\s+/)
        if (fields[0] !== 'PFX' && fields[0] !== 'SFX') continue
        const prefix = fields[0] === 'PFX'
        const flag = fields[1]
        // The header: PFX <flag> <Y|N> <count>
        if (fields.length === 4 && (fields[2] === 'Y' || fields[2] === 'N') && /^\d+$/.test(fields[3]) && !affixes.has(flag)) {
            affixes.set(flag, { prefix, cross: fields[2] === 'Y', rules: [] })
            continue
        }
        // A rule: PFX <flag> <strip> <add[/flags]> <condition>
        const affix = affixes.get(flag)
        if (!affix || fields.length < 5) continue
        const [add, continuation = ''] = fields[3].split('/')
        affix.rules.push({
            strip: fields[2] === '0' ? '' : fields[2],
            add: add === '0' ? '' : add,
            continuation,
            condition: conditionOf(fields[4], prefix)
        })
    }
    return affixes
}

// The first line of a .dic is the (approximate) count: skipped. A stem may carry its flags after a '/'.
export const parseDic = (text: string): IDicEntry[] =>
    text.split(/\r?\n/).slice(1).map(line => line.trim()).filter(line => line.length > 0).map(line => {
        const slash = line.indexOf('/')
        return slash < 0 ? { stem: line, flags: '' } : { stem: line.slice(0, slash), flags: line.slice(slash + 1).split(/\s/)[0] }
    })

const applyRule = (word: string, rule: IAffixRule, prefix: boolean): string | undefined => {
    if (!rule.condition.test(word)) return undefined
    if (prefix) {
        if (rule.strip && !word.startsWith(rule.strip)) return undefined
        return rule.add + word.slice(rule.strip.length)
    }
    if (rule.strip && !word.endsWith(rule.strip)) return undefined
    return word.slice(0, word.length - rule.strip.length) + rule.add
}

// The forms one affix flag gives a word, each with the continuation flags of the rule that made it.
const formsOf = (word: string, flag: string, affixes: TAffixes, prefix: boolean): Array<[string, string]> => {
    const affix = affixes.get(flag)
    if (!affix || affix.prefix !== prefix) return []
    const forms: Array<[string, string]> = []
    for (const rule of affix.rules) {
        const form = applyRule(word, rule, prefix)
        if (form !== undefined) forms.push([form, rule.continuation])
    }
    return forms
}

/*
    Every form of a stem: the stem, its suffixes (and a second suffix through their continuation flags), its
    prefixes, and, for the affixes that cross, a prefix on top of each suffixed form.
*/
export const expand = (entry: IDicEntry, affixes: TAffixes): string[] => {
    const forms = new Set<string>([entry.stem])
    const flags = Array.from(entry.flags)
    const crossSuffixed: string[] = [entry.stem]

    for (const flag of flags) {
        const affix = affixes.get(flag)
        for (const [form, continuation] of formsOf(entry.stem, flag, affixes, false)) {
            forms.add(form)
            if (affix?.cross) crossSuffixed.push(form)
            for (const next of Array.from(continuation)) {
                for (const [second] of formsOf(form, next, affixes, false)) forms.add(second)
                for (const [prefixed] of formsOf(form, next, affixes, true)) forms.add(prefixed)
            }
        }
    }
    for (const flag of flags) {
        const affix = affixes.get(flag)
        if (!affix?.prefix) continue
        for (const base of affix.cross ? crossSuffixed : [entry.stem]) {
            for (const [form] of formsOf(base, flag, affixes, true)) forms.add(form)
        }
    }
    return [...forms]
}
