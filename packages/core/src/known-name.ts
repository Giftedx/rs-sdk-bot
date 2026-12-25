// The names and the flags that a person or an agent types at a tool. A tool that takes a name which nobody knows and
// answers for another one gives a wrong number that looks right. So it refuses the name, says the nearest ones and ends
// with exit code 2. This module imports nothing: scripts/ironman-live-run/live-watch.ts holds it in the live release.

/** What a tool cannot answer. runTool prints the message and ends the program with exit code 2. */
export class Refusal extends Error {}

const letterPairs = (name: string): Set<string> => {
    const text = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return new Set(Array.from({ length: Math.max(1, text.length - 1) }, (_, i) => text.slice(i, i + 2)));
};

/**
 * The names of `known`, the most like `name` first: by the share of its letter pairs that the other name has, then the
 * shorter name. A name with none of the pairs is left out.
 */
export function nearestNames(name: string, known: readonly string[]): string[] {
    const typed = letterPairs(name);
    const near = known.map(k => { const pairs = letterPairs(k); return { k, size: pairs.size, hits: [...typed].filter(p => pairs.has(p)).length }; });
    return near.filter(n => n.hits > 0).sort((a, b) => b.hits - a.hits || a.size - b.size).map(n => n.k);
}

/** The text of a refusal: the nearest five names, or all names when they are few. */
export function unknownName(kind: string, name: string, known: readonly string[]): string {
    const near = nearestNames(name, known), few = known.length <= 12;
    const list = few ? [...new Set([...near, ...known])] : near.slice(0, 5);
    return `No ${kind} has the name ${name}. ${few ? 'Known' : 'The nearest'}: ${list.join(', ') || 'none'}`;
}

/** The one name that the words of a command line give, as `known` writes it. Case does not count. Undefined without a word. */
export function oneName(kind: string, words: readonly string[], known: readonly string[]): string | undefined {
    const names = new Set(words.map(word => {
        const name = known.find(k => k.toLowerCase() === word.toLowerCase());
        if (name === undefined) throw new Refusal(unknownName(kind, word, known));
        return name;
    }));
    if (names.size > 1) throw new Refusal(`Give one ${kind}, not ${names.size}: ${[...names].join(', ')}`);
    return [...names][0];
}

/** The command line of a tool. `value` is the first value of a flag, `list` all of them, `names` the words with no flag. */
export interface ToolArgs { value(flag: string): string | undefined; list(flag: string): string[]; has(flag: string): boolean; names: string[] }

/**
 * Reads `--flag value`, `--flag=value`, `--switch` and plain words; `-h` is `--help`. It refuses a flag that the tool
 * does not have, and a flag with no value. The tool names its flags with their dashes, so a search for a flag finds it.
 */
export function toolArgs(flags: { values?: readonly string[]; switches?: readonly string[] }, argv: readonly string[] = process.argv.slice(2)): ToolArgs {
    const values = flags.values ?? [], switches = flags.switches ?? [], given = new Map<string, string[]>(), names: string[] = [];
    for (let i = 0; i < argv.length; i++) {
        const word = argv[i] === '-h' ? '--help' : argv[i]!;
        const [, flag, inline] = /^(--[^=]+)(?:=(.*))?$/s.exec(word) ?? [];
        if (flag === undefined) { names.push(word); continue; }
        if (switches.includes(flag) && inline === undefined) { given.set(flag, []); continue; }
        if (!values.includes(flag)) throw new Refusal(unknownName('flag', flag, [...values, ...switches]));
        const value = inline ?? argv[++i];
        if (!value || inline === undefined && value.startsWith('--')) throw new Refusal(`${flag} needs a value`);
        given.set(flag, [...given.get(flag) ?? [], value]);
    }
    return { value: flag => given.get(flag)?.[0], list: flag => given.get(flag) ?? [], has: flag => given.has(flag), names };
}

/** Runs the command line of a tool. */
export async function runTool(main: () => unknown): Promise<void> {
    try { await main(); } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        console.error(e.message);
        process.exit(2);
    }
}
