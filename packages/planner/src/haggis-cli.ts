// Prints the Haggis schedule for each trick scenario.
// Usage: bun packages/planner/src/haggis-cli.ts [path/to/hiscores.json] [--order] [--supplies] [--evidence] [--levers] [--travel] [--no-travel] [--slayer] [--unrestricted] [--practice]
import { overallInputs, overallLaunchTarget, stagedOverallOptions, publicTarget, REHEARSAL_ROUTE } from './haggis';
import { bestSet as rawBestSet, defaultHiscoresPath, haggisActivities, haggisTravel, LEVERS, loadSnapshot, schedule as rawSchedule, scheduleOverall, scheduleQpSpecialist, SCENARIOS, suppliesFor, TRICKS, type Activity, type Board, type BoardResult, type Mode, type ScheduleOptions } from './haggis';
import { leverTable, type LeverRun } from './haggis/levers';
import practice from './haggis-practice.json';
import { MEASURED_LEGS, RUN_TICKS_PER_TILE, START_TICKS } from './travel';

const args = process.argv.slice(2);
const snap = args.find(a => !a.startsWith('--')) ?? defaultHiscoresPath();
const boards = loadSnapshot(snap);
const activities = haggisActivities();
// Travel legs are on unless --no-travel (to compare with the model before travel).
const travel = args.includes('--no-travel') ? undefined : haggisTravel();
const schedule = (b: Board[], a: Activity[], o: ScheduleOptions) => rawSchedule(b, a, { travel, ...o });
const bestSet = (b: Board[], a: Activity[], o: ScheduleOptions) => rawBestSet(b, a, { travel, ...o });
const fmt = (n: number | null) => (n === null || !Number.isFinite(n) ? '-' : n.toLocaleString('en-US'));
const overallRule = boards.find(b => b.id === 'overall')?.rule;
const missingSkills = overallRule?.kind === 'clock' ? overallRule.missingSkills : undefined;
const sl = (r: BoardResult) => (r.slack === null ? (r.status === 'NO-CLOCK' ? 'no clock' : r.status === 'WIN' ? 'points' : '-') : (r.slack > 0 ? '+' : '') + r.slack.toLocaleString('en-US'));

if (args.includes('--slayer')) {
    if (overallRule?.kind !== 'clock' || !boards.some(b => b.id === 'slayer')) {
        console.log('A Slayer comparison needs the public Overall and Slayer boards.');
    } else {
        const target = overallLaunchTarget(overallRule.deadline);
        console.log(`## Slayer routes · realistic estimates · Overall target ${fmt(target)} ticks\n`);
        console.log('| Route | Slayer 99 | Overall | Ticks inside target | 147 QP |');
        console.log('|---|---:|---:|---:|---:|');
        const notes = [];
        for (const [name, start, dagger] of [['Whip and key', 'waterfall', false], ['Poisoned dagger', 'waterfall', true], ['Full journal', 'journal', false]] as const) {
            const opts: ScheduleOptions = { mode: 'realistic', tricks: new Set(TRICKS), travel, force: start === 'waterfall' ? REHEARSAL_ROUTE : { 'slayer-start': start },
                disable: new Set(dagger ? ['slayer-whip'] : []) };
            const plan = scheduleOverall(boards, activities, opts);
            const finish = plan.overallFinish;
            const split = (id: string) => fmt(plan.boards.find(b => b.id === id)?.finish ?? null);
            console.log(`| ${name} | ${split('slayer')} | ${fmt(finish)} | ${fmt(finish === null ? null : target - finish)} | ${split('questpoints')} |`);
            if (finish === null || plan.blocked.length) {
                notes.push(`${name} is incomplete. Check ${plan.blocked.join(', ') || 'the skill targets'}.`);
                continue;
            }
            const { selected, unmeasured } = overallInputs(activities, opts, plan);
            if (unmeasured.length) notes.push(`The ${name.toLowerCase()} route still needs measurements for ${unmeasured.map(a => a.id).join(', ')}.`);
            if (args.includes('--supplies')) {
                const kit = selected.find(a => a.id === 'slayer-early')?.supplies;
                if (kit) notes.push(`${name} adds ${kit.map(s => s.count + ' × ' + s.item).join(', ')} to the shared kit.`);
            }
        }
        console.log('\n' + notes.join('\n'));
    }
}

for (const sc of SCENARIOS) {
    const tricks = new Set(sc.tricks);
    const staged = sc.id === 'a' && !args.includes('--unrestricted') && publicTarget(boards);
    const run = (mode: Mode) => scheduleOverall(boards, activities, staged ? stagedOverallOptions(boards, travel, mode) : { mode, tricks, travel });
    const floor = run('floor');
    const real = run('realistic');
    console.log(`\n## Scenario ${sc.id}: ${sc.label}\n`);
    if (staged) console.log('The order and board clocks use the whip rehearsal route. Use --unrestricted to search all variants.\n');
    console.log('| Board | Deadline | Finish (floor) | Slack (floor) | Finish (realistic) | Slack (realistic) |');
    console.log('|---|---|---|---|---|---|');
    for (const r of real.boards) {
        const f = floor.boards.find(x => x.id === r.id)!;
        console.log(`| ${r.label} | ${fmt(r.deadline)} | ${fmt(f.finish)} | ${sl(f)} ${f.status} | ${fmt(r.finish)} | ${sl(r)} ${r.status} |`);
    }
    if (staged && args.includes('--practice')) {
        console.log(`\nPractice at ${practice.source} · charged ticks · runs ${practice.runs.join(', ')}`);
        console.log('| Board | Model | Practice low | Median | High | Median minus model |');
        console.log('|---|---:|---:|---:|---:|---:|');
        for (const { id, finish } of real.boards) {
            if (!Object.hasOwn(practice.clocks, id)) continue;
            const [lo, mid, hi] = [...practice.clocks[id as keyof typeof practice.clocks]].sort((a, b) => a - b);
            console.log(`| ${id} | ${fmt(finish)} | ${fmt(lo!)} | ${fmt(mid!)} | ${fmt(hi!)} | ${fmt(finish === null ? null : mid! - finish)} |`);
        }
    }
    // The route is chosen per mode for the earliest Overall finish (chooseRoute), so floor and realistic can differ.
    const route = (r: typeof real) => Object.entries(r.route).map(([g, o]) => `${g}=${o}`).join(', ');
    console.log(`\nOverall finish: floor ${fmt(floor.overallFinish)} (last 99: ${floor.lastSkill ?? '-'}; route ${route(floor)}); realistic ${fmt(real.overallFinish)} (last 99: ${real.lastSkill ?? '-'}; route ${route(real)})`);
    console.log(`QP at end ${real.qp}; idle ${real.idle}; travel ${fmt(floor.travel)} floor / ${fmt(real.travel)} realistic; blocked ${real.blocked.join(', ') || 'none'}`);
    console.log(`Relaxed scheduling deadlines (realistic): ${real.boards.filter(b => b.sacrificed).map(b => b.id).join(', ') || 'none'}`);
    for (const mode of ['floor', 'realistic'] as Mode[]) {
        const best = bestSet(boards, activities, { mode, tricks });
        const won = best.result.boards.filter(b => b.status === 'WIN').map(b => b.id);
        console.log(`Best set (${mode}): ${won.length} boards win: ${won.join(', ')}. Moved to the end: ${best.sacrificed.join(', ') || 'none'}`);
    }
    if (sc.id === 'a') {
        const qpFloor = scheduleQpSpecialist(boards, activities, { mode: 'floor', tricks, travel });
        const qpReal = scheduleQpSpecialist(boards, activities, { mode: 'realistic', tricks, travel });
        const qpF = qpFloor.boards.find(b => b.id === 'questpoints')!;
        const qpR = qpReal.boards.find(b => b.id === 'questpoints')!;
        console.log(`Dedicated Quest Points specialist (${qpReal.qp} QP, quest gates only): floor ${fmt(qpF.finish)} (${sl(qpF)} ${qpF.status}; travel ${fmt(qpFloor.travel)}), realistic ${fmt(qpR.finish)} (${sl(qpR)} ${qpR.status}; travel ${fmt(qpReal.travel)})`);
    }
    if (args.includes('--order')) {
        console.log('\n| # | Activity | Start | End | XP lands | Ticks | EDF deadline |');
        console.log('|---|---|---|---|---|---|---|');
        real.order.forEach((p, i) => {
            if (p.travel) console.log(`| | walk ${p.from} -> ${p.to} (${p.method}) | ${fmt(p.start - p.travel)} | ${fmt(p.start)} | | ${fmt(p.travel)} | |`);
            console.log(`| ${i + 1} | ${p.label}${p.inner ? ` (incl. ${fmt(p.inner)} walk/bank ticks)` : ''} | ${fmt(p.start)} | ${fmt(p.end)} | ${fmt(p.landsAt)} | ${fmt(p.ticks)} | ${p.deadline === Infinity ? 'none' : fmt(p.deadline)} |`);
        });
    }
    if (args.includes('--supplies')) {
        if (staged && real.overallFinish !== null) {
            const { requirements, unmeasured } = overallInputs(activities, stagedOverallOptions(boards, travel), real);
            console.log(`\nStaging through Overall · ${unmeasured.length} jobs need measurements\n\n| Supply | Count |`);
            console.log('|---|---|');
            for (const s of requirements.supplies) console.log(`| ${s.item} | ${fmt(s.count)} |`);
        }
        console.log('\nFull model supplies including later quests (items made during the run are left out)\n\n| Supply | Count |');
        console.log('|---|---|');
        for (const s of suppliesFor(activities, { mode: 'realistic', tricks, travel, force: real.route, route: 'ticks' }, boards)) console.log(`| ${s.item} | ${fmt(s.count)} |`);
    }
}

// Route comparison: Magic and Smithing trained separately, or together by superheat.
console.log('\n## Route comparison: Magic + Smithing (scenario a)\n');
console.log('| Route | Mode | Smithing finish | Magic finish | Overall finish |');
console.log('|---|---|---|---|---|');
for (const option of ['separate', 'superheat', 'anvil']) for (const mode of ['floor', 'realistic'] as Mode[]) {
    const opts: ScheduleOptions = { mode, tricks: new Set(TRICKS), force: { 'magic-smithing': option }, travel };
    const r = scheduleOverall(boards, activities, opts).boards;
    const g = (id: string) => fmt(r.find(b => b.id === id)!.finish);
    console.log(`| ${option} | ${mode} | ${g('smithing')} | ${g('magic')} | ${g('overall')} |`);
}

if (args.includes('--evidence')) {
    console.log('\n## Inputs (packages/planner/src/haggis-boards.json)\n');
    console.log('| Activity | Ticks or rate (floor / realistic) | Evidence | Source |');
    console.log('|---|---|---|---|');
    for (const a of activities) {
        const r = a.ticks ?? a.train?.xpPerTick;
        const what = a.train ? `${fmt(a.train.xpPerTick.floor)} / ${fmt(a.train.xpPerTick.realistic)} XP/tick to ${a.train.skill} ${a.train.toLevel}` : `${fmt(r?.floor ?? 0)} / ${fmt(r?.realistic ?? 0)}${a.background ? ` + timer ${a.background.floor} / ${a.background.realistic}` : ''}`;
        console.log(`| ${a.label} | ${what} | ${r?.evidence ?? a.evidence}${a.pending ? ' (pending input)' : ''} | ${(r?.source ?? a.source).replace(/\|/g, '/')} |`);
    }
}

// Each clock board alone: it goes first (after the tutorial and its own prerequisites), everything else after.
console.log('\n## Each board alone, done first (scenario a, all tricks allowed)\n');
console.log('| Board | Deadline | Finish (floor) | Slack (floor) | Finish (realistic) | Slack (realistic) |');
console.log('|---|---|---|---|---|---|');
for (const b of boards) {
    if (b.rule.kind !== 'clock' || b.id === 'overall') continue;
    const others = new Set(boards.filter(x => x.id !== b.id).map(x => x.id));
    const one = (mode: Mode) => schedule(boards, activities, { mode, tricks: new Set(TRICKS), sacrificed: others }).boards.find(x => x.id === b.id)!;
    const f = one('floor'), r = one('realistic');
    console.log(`| ${b.label} | ${fmt(b.rule.deadline)} | ${fmt(f.finish)} | ${sl(f)} | ${fmt(r.finish)} | ${sl(r)} |`);
}

// Gap-closer levers (research/gap-closers.md): Overall finish with each lever alone, and with all of them.
if (args.includes('--levers') && missingSkills?.length) {
    console.log(`Overall lever comparison unavailable until these skills are priced: ${missingSkills.join(', ')}`);
} else if (args.includes('--levers')) {
    const table = leverTable(boards, activities, travel);
    console.log('\n## Levers: Overall finish (scenario a order, EDF)\n');
    console.log('| Lever | Class | Floor finish | Saved alone (floor) | Saved last (floor) | Realistic finish | Saved alone (realistic) | Saved last (realistic) |');
    console.log('|---|---|---|---|---|---|---|---|');
    console.log(`| none (model before this work) | | ${fmt(table.base('floor').fin)} | | | ${fmt(table.base('realistic').fin)} | | |`);
    for (const l of LEVERS) {
        const row = table.row(l.id);
        const cell = (m: Mode) => `${fmt(row.savedAlone[m])} | ${fmt(row.savedLast[m])}`;
        console.log(`| ${l.id} | ${row.cls} | | ${cell('floor')} | | ${cell('realistic')} |`);
    }
    const line = (label: string, f: LeverRun, r: LeverRun) =>
        console.log(`| ${label} | | ${fmt(f.fin)} (slack ${fmt(f.slack)}; wins ${f.wins.join(', ') || 'none'}) | | | ${fmt(r.fin)} (slack ${fmt(r.slack)}; wins ${r.wins.join(', ') || 'none'}) | | |`);
    line('all safe levers', table.all('floor'), table.all('realistic'));
    line('all safe levers + all tricks', table.run('floor', [], [], true), table.run('realistic', [], [], true));
}

// Travel model: calibration against the measured walks, and the OUT rows (content bugs).
if (args.includes('--travel')) {
    const cal = haggisTravel().cache.calibration ?? {};
    console.log('\n## Travel calibration (research/walking.md, MEASURED practice, walkPath, 3 runs per leg)\n');
    console.log(`Leg model: path tiles / 2 + ${START_TICKS} start ticks (pathfinder cache), else Chebyshev x ${RUN_TICKS_PER_TILE} + ${START_TICKS} (estimate).\n`);
    console.log('| Leg | Measured ticks | Measured tiles / 2 + start | Pathfinder model | Error | Estimate model | Error | Note |');
    console.log('|---|---|---|---|---|---|---|---|');
    const pct = (m: number, x: number) => `${x - m >= 0 ? '+' : ''}${(((x - m) / m) * 100).toFixed(1)}%`;
    for (const l of MEASURED_LEGS) {
        const mean = l.runs.reduce((a, b) => a + b, 0) / l.runs.length;
        const p = cal[l.id];
        const pm = p ? Math.ceil(p.runTicks) + START_TICKS : NaN;
        const est = Math.ceil(Math.max(Math.abs(l.from[0] - l.to[0]), Math.abs(l.from[1] - l.to[1])) * RUN_TICKS_PER_TILE) + START_TICKS;
        const rule = l.tiles ? `${l.tiles / 2 + START_TICKS} (${pct(mean, l.tiles / 2 + START_TICKS)})` : '-';
        console.log(`| ${l.id} | ${l.runs.join(', ')} (mean ${mean.toFixed(1)}) | ${rule} | ${p ? `${pm} (${p.tiles} tiles)` : '-'} | ${p ? pct(mean, pm) : '-'} | ${est} | ${pct(mean, est)} | ${l.note ?? ''} |`);
    }
    console.log('\n## Historical route notes (not exclusions)\n');
    console.log('| Row | Historical note | Alternative |');
    console.log('|---|---|---|');
    for (const a of activities) if (a.out) console.log(`| ${a.id} | ${a.out.reason} | ${a.out.replacement} |`);
}
