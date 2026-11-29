// Offline: RSS, heap and time after each load step a bot process takes, then two long route searches and one
// route-worker plan. No login. Baseline on Windows: ~288 MB after path load, ~1.3-1.5 GB after the routes.
// Usage: bun scripts/measure/route-memory.ts [--json] [--max-rss-mb <n>] [--max-route-ms <n>]
export interface RouteMemoryStep {
    step: string;
    rssMb: number;
    heapMb: number;
    extMb: number;
    abMb: number;
    ms: number;
}

export interface RouteMemoryReport {
    ok: boolean;
    steps: RouteMemoryStep[];
    maxRssMb: number;
    maxRouteMs: number;
    totalMs: number;
    failures: string[];
}

export function evaluateRouteMemory(
    steps: readonly RouteMemoryStep[],
    thresholds: { maxRssMb?: number; maxRouteMs?: number } = {},
): RouteMemoryReport {
    const maxRssMb = steps.reduce((m, s) => Math.max(m, s.rssMb), 0);
    const routeSteps = steps.filter(s => s.step.startsWith('route'));
    const maxRouteMs = routeSteps.reduce((m, s) => Math.max(m, s.ms), 0);
    const totalMs = steps.reduce((sum, s) => sum + s.ms, 0);
    const failures: string[] = [];
    if (thresholds.maxRssMb !== undefined && maxRssMb > thresholds.maxRssMb) {
        failures.push(`maxRssMb ${maxRssMb} > ${thresholds.maxRssMb}`);
    }
    if (thresholds.maxRouteMs !== undefined && maxRouteMs > thresholds.maxRouteMs) {
        failures.push(`maxRouteMs ${maxRouteMs} > ${thresholds.maxRouteMs}`);
    }
    return { ok: failures.length === 0, steps: [...steps], maxRssMb, maxRouteMs, totalMs, failures };
}

export function parseRouteMemoryArgs(argv: readonly string[]): { json: boolean; maxRssMb?: number; maxRouteMs?: number } {
    let json = false;
    let maxRssMb: number | undefined;
    let maxRouteMs: number | undefined;
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]!;
        if (arg === '--json') { json = true; continue; }
        if (arg === '--max-rss-mb' && i + 1 < argv.length) { maxRssMb = Number(argv[++i]); continue; }
        if (arg.startsWith('--max-rss-mb=')) { maxRssMb = Number(arg.slice(13)); continue; }
        if (arg === '--max-route-ms' && i + 1 < argv.length) { maxRouteMs = Number(argv[++i]); continue; }
        if (arg.startsWith('--max-route-ms=')) { maxRouteMs = Number(arg.slice(15)); continue; }
    }
    return { json, maxRssMb, maxRouteMs };
}

if (import.meta.main) {
    const opts = parseRouteMemoryArgs(process.argv.slice(2));
    const steps: RouteMemoryStep[] = [];
    const step = async (label: string, fn: () => unknown) => {
        const t = performance.now();
        await fn();
        Bun.gc(true);
        const m = process.memoryUsage();
        const row: RouteMemoryStep = {
            step: label,
            rssMb: Math.round(m.rss / 2 ** 20),
            heapMb: Math.round(m.heapUsed / 2 ** 20),
            extMb: Math.round(m.external / 2 ** 20),
            abMb: Math.round(m.arrayBuffers / 2 ** 20),
            ms: Math.round(performance.now() - t),
        };
        steps.push(row);
        if (!opts.json) {
            console.log(label.padEnd(26), `rss=${row.rssMb} heap=${row.heapMb} ext=${row.extMb} ab=${row.abMb}`, `${row.ms}ms`);
        }
    };
    await step('base', () => 0);
    await step('import bot+walk', async () => { await import('../../packages/core/src/bot'); await import('../../packages/core/src/walk'); });
    await step('loadPathfinding', async () => { const { loadPathfinding } = await import('../../packages/core/src/pathcache'); await loadPathfinding(); });
    let w: any;
    await step('createWorld', async () => { const { createWorld, rsPathLength } = await import('../../packages/core/src/world'); w = createWorld({ pathLength: await rsPathLength() }); });
    await step('mapAreas', async () => {
        const pf: any = await import('../../vendor/rs-sdk/sdk/pathfinding');
        const g = await import('../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
        const { mapAreas } = await import('../../packages/core/src/components');
        mapAreas(pf, g, process.cwd());
    });
    const acct = { skills: { hitpoints: 10 }, coins: 20000, varps: {}, items: [], worn: [], unlocks: [], questStages: {} } as any;
    await step('route Ardougne-Varrock', () => w.route({ x: 2655, z: 3283, level: 0 }, { x: 3185, z: 3436, level: 0 }, acct));
    await step('route Lumbridge-Catherby', () => w.route({ x: 3222, z: 3218, level: 0 }, { x: 2809, z: 3441, level: 0 }, acct));
    await step('spawn index', async () => { const { objSpawns } = await import('../../packages/core/src/spawn-index'); objSpawns(); });
    await step('shop index', async () => { const { shopSellers } = await import('../../packages/core/src/shop-index'); shopSellers(); });
    await step('route worker plan', async () => {
        const { planTripOffThread } = await import('../../packages/core/src/route-plan') as any;
        if (planTripOffThread) await planTripOffThread({ x: 3222, z: 3218, level: 0 }, { x: 2809, z: 3441, level: 0 }, acct).catch((e: any) => console.log('worker err', String(e).slice(0, 120)));
    });
    const report = evaluateRouteMemory(steps, { maxRssMb: opts.maxRssMb, maxRouteMs: opts.maxRouteMs });
    if (opts.json) console.log(JSON.stringify(report));
    else if (!report.ok) console.log(`ROUTE_MEMORY fail: ${report.failures.join('; ')}`);
    process.exit(report.ok ? 0 : 1);
}
