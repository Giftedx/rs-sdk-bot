/**
 * The ticks of a worker run split by what the account did (walk, bank, the skill action). A timed call inside another
 * timed call counts only for the outer one, so no tick counts twice. add() credits ticks that a called worker measured
 * itself (for example the walk and bank legs of a mining loop); inside a timed call it adds nothing, because the outer
 * part already holds those ticks. The rest of a run is its total ticks less the sum of the parts.
 */
export function tickSplit<P extends string>(parts: readonly P[], clock: () => number) {
    const ticks = Object.fromEntries(parts.map(p => [p, 0])) as Record<P, number>;
    let depth = 0;
    return {
        ticks,
        async time<T>(part: P, run: () => Promise<T>): Promise<T> {
            const from = clock();
            depth++;
            try {
                return await run();
            } finally {
                depth--;
                if (depth === 0) ticks[part] += clock() - from;
            }
        },
        add(part: P, n: number): void {
            if (depth === 0 && Number.isFinite(n) && n > 0) ticks[part] += n;
        },
    };
}

/** The ticks of a run that no part holds. */
export function otherTicks(total: number, parts: Readonly<Record<string, number>>): number {
    let sum = 0;
    for (const n of Object.values(parts)) sum += n;
    return Math.max(0, total - sum);
}
