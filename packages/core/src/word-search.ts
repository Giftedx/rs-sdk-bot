// Finds the entries of a long list by words: the bench cases (`bun run bench --list`) and the routes (scripts/aio.ts
// --list). An entry prints as one short line. No worker imports this module.
import { nearestNames, Refusal } from './known-name';

/** An entry of a list: the name that a command takes, and what the line of the entry shows after it. */
export interface Entry { name: string; more: string }

/** A regular expression that a person typed. */
export function typedPattern(text: string, flags = ''): RegExp {
    try { return new RegExp(text, flags); } catch (e) { throw new Refusal(`${text} is not a regular expression: ${(e as Error).message}`); }
}

const LINE = 200;
const short = (text: string) => text.length > LINE ? `${text.slice(0, LINE - 4)} ...` : text;

/**
 * One line for each entry that holds all the words. A word is a regular expression, and case does not count. The entries
 * with the words in their name come first: those are the ones that a command with the same word finds too. `run` tells
 * how to start one entry. It refuses words that no entry holds.
 */
export function entryLines(kind: string, entries: readonly Entry[], words: readonly string[], run: string): string[] {
    const patterns = words.map(word => typedPattern(word, 'i')), holds = (text: string) => patterns.every(p => p.test(text));
    const named: Entry[] = [], others: Entry[] = [], typed = words.join(' ');
    for (const e of entries) if (holds(e.name)) named.push(e); else if (holds(`${e.name} ${e.more}`)) others.push(e);
    if (!named.length && !others.length) throw new Refusal(`no ${kind} has ${typed}. The nearest: ${nearestNames(typed, entries.map(e => e.name)).slice(0, 5).join(', ') || 'none'}`);
    const line = (e: Entry) => short(`${e.name}  ${e.more}`);
    return [
        `${named.length} of ${entries.length} ${kind}s${words.length ? ` with ${typed} in the name` : ''}. Run one: ${run}`,
        ...named.map(line),
        ...others.length ? [`${others.length}${named.length ? ' more' : ''} with ${typed} in the rest of the line:`, ...others.map(line)] : [],
    ];
}
