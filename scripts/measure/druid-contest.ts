// Bench worker: two accounts run the same chaos druid target at once on one engine, so a site's kills a tick per
// account can be compared with and without a rival. Each runs scripts/aio-fighter.ts druid <cap> <target> as its own
// process; this prints both RESULT lines and the combined kills.
// Usage: bun scripts/measure/druid-contest.ts <botA> <botB> <target> [cap=2000] [KEY=value ...]
const [botA, botB, target, capArg, ...rest] = process.argv.slice(2);
if (!botA || !botB || !target) {
    console.log('RESULT fail usage: bun scripts/measure/druid-contest.ts <botA> <botB> <target> [cap] [KEY=value ...]');
    process.exit(2);
}
const cap = capArg ?? '2000';
const run = async (bot: string) => {
    const child = Bun.spawn(['bun', 'scripts/aio-fighter.ts', bot, 'druid', cap, target, ...rest], { stdout: 'pipe', stderr: 'inherit', windowsHide: true });
    const text = await new Response(child.stdout).text();
    await child.exited;
    for (const line of text.split('\n')) {
        // The bench reads the first account's START line (prove.ts startMatches) and LEDGER line (the case's ticks).
        if (bot === botA && /^(START -?\d+ -?\d+ \d+|LEDGER )/.test(line)) console.log(line);
        else if (/^(RESULT|LEDGER|DRUID|COMBAT_)/.test(line)) console.log(`[${bot}] ${line}`);
    }
    return /^RESULT .*$/m.exec(text)?.[0] ?? 'RESULT fail no result';
};
const [a, b] = await Promise.all([run(botA), run(botB)]);
const kills = (r: string) => Number(/kills=(\d+)/.exec(r)?.[1] ?? 0);
const looted = (r: string) => Number(/looted=(\d+)/.exec(r)?.[1] ?? 0);
const ok = /^RESULT ok\b/.test(a) && /^RESULT ok\b/.test(b);
console.log(`RESULT ${ok ? 'ok' : 'fail'} target=${target} kills=${kills(a) + kills(b)} killsA=${kills(a)} killsB=${kills(b)} looted=${looted(a) + looted(b)}`);
process.exit(ok ? 0 : 1);

export {};
