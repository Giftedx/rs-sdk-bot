// The capability registry: one entry for each method that the owner gave (OI-<n>) and for each job that a code audit
// found done in more than one place (CA-<n>). An entry holds the owner's words, the whole scope as data (the places:
// stage rows, workers, need kinds, accounts and tools), the modules that implement it, the cheapest check and the next
// consumer. tools/capabilities.ts computes from the code which places each entry serves, the files that use it and
// the copies of a parallel job. Nothing here says "served": a place is served when its files use a module.
// A TypeScript table, not JSON: the types check each entry, and knowledge/**/*.json is a CI cache key.
// tools/check-reuse.ts fails a pull request that adds a module under packages/*/src, scripts/route,
// scripts/ironman-live-run or tools/ that no entry names, unless the PR body has a `reuse:` or `new:` line.
// No worker imports this file, so an edit changes no worker release (packages/core/src/worker-release.ts).

export interface OwnerQuote {
    words: string;
    source: string;
}

export interface ScopePlace {
    place: string;
    kind: 'stage-row' | 'worker' | 'need-kind' | 'account' | 'tool';
    // The code that handles the place. The place is served when every file uses a module of `via` (default: the
    // entry's modules), or holds `match` when the place is a config or document line.
    files: readonly string[];
    via?: readonly string[];
    match?: string;
}

// A job done in more than one place. A copy is a member file that exists (and holds `symbol` when one is given), or
// another file under packages/, scripts/ or tools/ whose text holds `detect`. The cap of each entry is in
// PARALLEL_COPIES_RATCHET of tools/check-architecture.ts and can only go down.
export interface ParallelCopies {
    job: string;
    members: readonly { path: string; symbol?: string }[];
    detect?: string;
}

export interface Capability {
    id: string;
    title: string;
    owner: readonly OwnerQuote[] | 'code audit';
    source?: string;
    words: readonly string[];
    scope: string;
    modules: readonly string[];
    places: readonly ScopePlace[];
    check: string;
    next: string;
    copies?: ParallelCopies;
}

const SPOTTER_MODULES = [
    'scripts/route/runite-spotter.ts',
    'packages/workers/src/gather/runite-spot.ts',
    'packages/workers/src/combat/npc-spot.ts',
    'packages/core/src/site-census.ts',
    'packages/core/src/spot-hold.ts',
    'packages/core/src/watch-only-gate.ts',
] as const;

export const CAPABILITIES: readonly Capability[] = [
    {
        id: 'OI-1',
        title: 'Spotters ahead of the Iron Man',
        owner: [{
            words: "we should have more dedicated spotters ... go ahead of the ironman and have it check all things on the route that might be impacted by other players, for example shop stock, monsters and npc's that drop loot, resources that are always busy and we need to compete for. the spotter could quickly verify everything while the ironman waits offline",
            source: 'owner, recorded in PR #2643',
        }],
        words: ['spotter', 'scout', 'watcher', 'census', 'check ahead', 'wait offline', 'busy resources', 'contested', 'rival players', 'other players', 'world feed', 'PLAN_ROW_SPOTTER_WAKE', 'RUNITE_NO_SPOTTER'],
        scope: 'Each Iron Man stage step that depends on a thing that other players change. A spotter account, or the free world feed, checks the thing before the Iron Man logs in. The Iron Man waits logged out until the spotter confirms the best live option. A late, wrong or missing spotter never blocks a row.',
        modules: [...SPOTTER_MODULES, 'packages/core/src/wait-offline.ts'],
        places: [
            { place: 'Runite rocks of the rune-axe row (SITE=heroes-runite)', kind: 'stage-row', files: ['scripts/route/rune-axe.ts'], via: SPOTTER_MODULES },
            { place: 'Shilo gem rocks of the Family Crest prep row (SITE=shilo-gems)', kind: 'stage-row', files: ['scripts/route/crest-prep.ts'], via: SPOTTER_MODULES },
            { place: 'The runner wakes on a spotter record before its login', kind: 'stage-row', files: ['scripts/ironman-live-run/plan-row-live.ts'], match: 'PLAN_ROW_SPOTTER_WAKE' },
            { place: 'Players at a lost site before the rerun login', kind: 'stage-row', files: ['scripts/ironman-live-run/plan-row-live.ts'], via: ['packages/core/src/site-census.ts'] },
            { place: 'A rerun held logged out on the spotter record (holdForSpot)', kind: 'stage-row', files: ['packages/core/src/site-census.ts'], match: '\\bholdForSpot\\(' },
            { place: 'A hold before the first login of a contested step', kind: 'stage-row', files: ['scripts/ironman-live-run/plan-row-live.ts'], match: '\\bholdForSpot\\(' },
            { place: 'A spotter that goes ahead along the planned order (currentRowOf)', kind: 'stage-row', files: ['scripts/route/runite-spotter.ts'], match: '\\bcurrentRowOf\\(' },
            { place: 'Contested NPC respawns of the melee gathers', kind: 'worker', files: ['packages/workers/src/combat/melee-gather.ts'], via: SPOTTER_MODULES },
            { place: 'Shop stock of a stage, checked live before the login', kind: 'need-kind', files: ['scripts/ironman-live-run/stage-supply.ts'], via: SPOTTER_MODULES },
            { place: 'Quest item ground spawns and NPC drops of the quest sweep', kind: 'need-kind', files: ['packages/workers/src/quest/sweep-plan.ts'], via: SPOTTER_MODULES },
            { place: 'Monsters that drop loot, in the combat workers', kind: 'worker', files: ['packages/workers/src/combat/tick-combat.ts'], via: SPOTTER_MODULES },
            { place: 'Busy rocks of the mining worker', kind: 'worker', files: ['packages/workers/src/gather/mining.ts'], via: SPOTTER_MODULES },
            { place: 'Busy trees of the woodcutting worker', kind: 'worker', files: ['packages/workers/src/gather/woodcutting.ts'], via: SPOTTER_MODULES },
            { place: 'A committed spotter slot for each live Iron Man account', kind: 'account', files: ['swarm.json'], match: 'runite-spotter' },
        ],
        check: 'bun test packages/workers/test/runite-spot.test.ts packages/workers/test/npc-spot.test.ts packages/core/test/site-census.test.ts',
        next: 'The spotter work for the Iron Man runs, then a live pilot on HaggisIron or IronKilt',
    },
    {
        id: 'OI-2',
        title: 'Act on the tick a thing comes back (blind-act)',
        owner: [
            { words: 'do the same blind-act fix for grapes and ground spawns, all respawns and stock across the game', source: 'owner, built in #2474, #2475 and #2476' },
            { words: 'do the NPC respawns too', source: 'owner, built in #2476' },
        ],
        words: ['blind-act', 'blind act', 'respawn race', 'snipe', 'first tick', 'ground spawn', 'restock', 'shop shelf', 'strike on sight'],
        scope: 'Every respawn and every shop restock that a worker waits for: ground objects, rocks, trees, NPCs and shop shelves. The worker sends its action in the tick callback of the first state that shows the thing, and never waits one more tick to see it.',
        modules: ['packages/core/src/gather/respawn-race.ts', 'packages/core/src/shop-stock-wait.ts', 'packages/workers/src/combat/npc-spot.ts'],
        places: [
            { place: 'Ground spawns of the gather plans (grapes, eggs, quest spawns)', kind: 'need-kind', files: ['packages/core/src/gather/execute.ts'] },
            { place: 'The foraging worker', kind: 'worker', files: ['packages/workers/src/gather/foraging.ts'] },
            { place: 'Runite rocks', kind: 'worker', files: ['packages/workers/src/gather/runite-spot.ts'] },
            { place: 'Other rocks of the mining worker', kind: 'worker', files: ['packages/workers/src/gather/mining.ts'] },
            { place: 'Trees of the woodcutting worker', kind: 'worker', files: ['packages/workers/src/gather/woodcutting.ts'] },
            { place: 'Shop shelves of the quest sweep', kind: 'need-kind', files: ['packages/workers/src/quest/sweep-travel.ts'] },
            { place: 'Shop shelves of the market shop-buy worker', kind: 'worker', files: ['packages/workers/src/market/shop-buy.ts'] },
            { place: 'NPC respawns of the melee gathers', kind: 'worker', files: ['packages/workers/src/combat/melee-gather.ts'] },
            { place: 'NPC respawns of the combat training workers', kind: 'worker', files: ['packages/workers/src/combat/tick-combat.ts'] },
        ],
        check: 'bun test packages/core/test/respawn-race.test.ts packages/core/test/shop-stock-wait.test.ts packages/workers/test/npc-spot.test.ts',
        next: 'The mining and woodcutting workers, then the shop-buy worker',
    },
    {
        id: 'OI-3',
        title: 'Extend the code that exists; no second copy',
        owner: [
            { words: 'this is a issue you do with EVERYTHING in this project ... we are ever reinventing the wheel or rediscoving things that have been forgotten', source: 'owner, the request behind PR #2643' },
            { words: 'be sure to improve existing plugins if an idea already exists in a slightly different form, we dont need dulicate plugins', source: 'owner, dashboard plugins' },
        ],
        words: ['reuse', 'duplicate', 'reinvent', 'forgotten', 'parallel copies', 'look before you build', 'capability', 'owner ideas', 'brief'],
        scope: 'Every pull request and every agent brief, from every agent: new code joins a registry entry or says why it differs, a known parallel copy cannot grow, and each brief carries the matching entries.',
        modules: ['tools/capabilities.ts', 'tools/capability-registry.ts', 'tools/check-reuse.ts', 'tools/brief.ts'],
        places: [
            { place: 'The CI check of each added module', kind: 'tool', files: ['.github/workflows/ci.yml'], match: 'tools/check-reuse\\.ts' },
            { place: 'The parallel copies ratchet', kind: 'tool', files: ['tools/check-architecture.ts'] },
            { place: 'The capability search', kind: 'tool', files: ['tools/script-index.ts'] },
            { place: 'The loop screen', kind: 'tool', files: ['tools/now.ts'] },
            { place: 'Every agent brief', kind: 'tool', files: ['AGENTS.md'], match: 'tools/brief\\.ts' },
            { place: 'The Owner ideas table of the plan', kind: 'tool', files: ['docs/plans/joined-plan.md'], match: 'capabilities:owner-ideas' },
        ],
        check: 'bun test tools/capabilities.test.ts tools/check-reuse.test.ts',
        next: 'The rows of the owner ideas audit and the single-place code audit',
    },
    // The parallel copies that the #2490 audit found. Each is a candidate for one shared home.
    {
        id: 'CA-1', title: 'Wilderness multi-combat check', owner: 'code audit', source: 'PR #2490',
        words: ['multi-combat', 'multi', 'isMulti', 'inMulti', 'wilderness'],
        scope: 'One multi-combat test for the danger model, the PvP fight and the dashboard.',
        modules: ['packages/core/src/danger/exposure.ts', 'packages/workers/src/pvp/fight.ts', 'packages/dashboard/client-shell.js'],
        places: [], check: 'bun test packages/core/test/danger-exposure.test.ts', next: 'Move fight.ts to the core check',
        copies: {
            job: 'decides whether a tile is multi-combat',
            members: [
                { path: 'packages/core/src/danger/exposure.ts', symbol: 'function isMulti\\b' },
                { path: 'packages/workers/src/pvp/fight.ts', symbol: 'function isMulti\\b' },
                { path: 'packages/dashboard/client-shell.js', symbol: '\\binMulti\\s*=' },
            ],
            detect: '\\bfunction\\s+(?:isMulti|inMulti)\\b|\\bconst\\s+(?:isMulti|inMulti)\\s*=',
        },
    },
    {
        id: 'CA-2', title: 'Wilderness level', owner: 'code audit', source: 'PR #2490',
        words: ['wilderness level', 'wild level', 'wildLevel', 'wildernessLevel'],
        scope: 'One wilderness level formula for danger, PvP, survival, teleports, the dashboard and the gather workers.',
        modules: ['packages/core/src/danger/catalog.ts'],
        places: [], check: 'bun test packages/core/test/danger.test.ts', next: 'Import wildernessLevel of packages/core/src/danger/catalog.ts',
        copies: {
            job: 'computes the wilderness level from a tile',
            members: [{ path: 'packages/core/src/danger/catalog.ts', symbol: 'wildernessLevel' }],
            detect: '3520\\)\\s*/\\s*8',
        },
    },
    {
        id: 'CA-3', title: 'Melee weapon and attack style pickers', owner: 'code audit', source: 'PR #2490',
        words: ['weapon picker', 'attack style', 'best weapon', 'melee weapon'],
        scope: 'One weapon and style choice for every worker and script that wields a weapon.',
        modules: ['packages/planner/src/gear-progression.ts'],
        places: [], check: 'bun test packages/planner/src/gear-progression.test.ts', next: 'Route the script pickers through gear-progression.ts',
        copies: {
            job: 'picks a melee weapon and attack style',
            members: [
                { path: 'scripts/gear-reconcile.ts' }, { path: 'packages/planner/src/gear-progression.ts' },
                { path: 'scripts/ranged-specialist.ts' }, { path: 'scripts/pvp-relog-combat.ts' },
                { path: 'scripts/combat-quest-specialists.ts' }, { path: 'packages/workers/src/quest/sweep-plan.ts' },
                { path: 'packages/workers/src/combat/ranged-dragons.ts' },
            ],
        },
    },
    {
        id: 'CA-4', title: 'Loadout engines', owner: 'code audit', source: 'PR #2490',
        words: ['loadout', 'kit search', 'gear optimizer'],
        scope: 'One loadout search for the planner and the owned-stock kits.',
        modules: ['packages/planner/src/gear-progression/loadout.ts', 'packages/planner/src/owned-loadout.ts'],
        places: [], check: 'bun test packages/planner/test/owned-loadout.test.ts', next: 'One search with owned-stock limits',
        copies: { job: 'chooses a loadout', members: [{ path: 'packages/planner/src/gear-progression/loadout.ts' }, { path: 'packages/planner/src/owned-loadout.ts' }] },
    },
    {
        id: 'CA-5', title: 'PK kit lists', owner: 'code audit', source: 'PR #2490',
        words: ['pk kit', 'kit list', 'tribrid kit'],
        scope: 'One PK kit table for the kit code and the Brain missions.',
        modules: ['packages/core/src/pk-kits/kits.ts'],
        places: [], check: 'bun test scripts/pk-kits.test.ts', next: 'Derive DEFAULT_PK_KIT_TARGETS from pk-kits',
        copies: {
            job: 'lists the PK kits',
            members: [{ path: 'packages/core/src/pk-kits/kits.ts' }, { path: 'packages/brain/src/missions.ts', symbol: 'DEFAULT_PK_KIT_TARGETS\\s*:' }],
        },
    },
    {
        id: 'CA-6', title: 'Quest prerequisites', owner: 'code audit', source: 'PR #2490',
        words: ['quest prerequisites', 'quest requirements', 'prereqs'],
        scope: 'One quest prerequisite table for the quest workers, Fleet Brain and the dashboard.',
        modules: ['packages/workers/src/quest/modes.ts'],
        places: [], check: 'bun test packages/planner/test/ironman-quest-gates.test.ts', next: 'Read QUEST_PREREQUISITES in brain/src/catalog.ts',
        copies: {
            job: 'lists the quests that each quest needs first',
            members: [
                { path: 'packages/workers/src/quest/modes.ts', symbol: 'QUEST_PREREQUISITES\\s*:' },
                { path: 'packages/brain/src/catalog.ts', symbol: 'EXTRA_QUEST_PREREQS\\s*:' },
                { path: 'packages/dashboard/gen-quest-reqs.ts' },
            ],
            detect: '\\b\\w*QUEST_PREREQ\\w*\\s*:\\s*Readonly<Record<string,',
        },
    },
    {
        id: 'CA-7', title: 'Prayer flicks', owner: 'code audit', source: 'PR #2490',
        words: ['prayer flick', 'flick'],
        scope: 'One prayer flick loop for the fight guard and the training worker.',
        modules: ['packages/core/src/prayer-guard.ts', 'packages/workers/src/combat/prayer-flick.ts'],
        places: [], check: 'bun test packages/core/test/prayer-guard.test.ts', next: 'Run the training flick through prayer-guard',
        copies: { job: 'flicks a prayer on the tick', members: [{ path: 'packages/core/src/prayer-guard.ts' }, { path: 'packages/workers/src/combat/prayer-flick.ts' }] },
    },
    {
        id: 'CA-8', title: 'Respawn spotters', owner: 'code audit', source: 'PR #2490',
        words: ['respawn spotter', 'spotter', 'measuredRespawn'],
        scope: 'One spotter for rocks, NPCs and ground objects (respawn-race.ts respawnSpotter).',
        modules: ['packages/core/src/gather/respawn-race.ts'],
        places: [], check: 'bun test packages/core/test/respawn-race.test.ts packages/workers/test/runite-spot.test.ts packages/workers/test/npc-spot.test.ts', next: 'Build rockSpotter and npcSpotter on respawnSpotter',
        copies: {
            job: 'watches a respawn and records its delay',
            members: [
                { path: 'packages/core/src/gather/respawn-race.ts', symbol: 'function respawnSpotter\\b' },
                { path: 'packages/workers/src/gather/runite-spot.ts', symbol: 'function rockSpotter\\b' },
                { path: 'packages/workers/src/combat/npc-spot.ts', symbol: 'function npcSpotter\\b' },
            ],
            detect: '\\bfunction\\s+\\w*[sS]potter\\s*[<(]|\\bfunction\\s+measuredRespawn\\b',
        },
    },
    {
        id: 'CA-9', title: 'Stun relog', owner: 'code audit', source: 'PR #2490',
        words: ['stun relog', 'thieving relog', 'STUN_RELOG'],
        scope: 'One stun relog for the gather thieving worker and the specialist script.',
        modules: ['packages/workers/src/gather/thieving.ts'],
        places: [], check: 'bun test packages/workers/test/thieving-stun-relog.test.ts', next: 'Run runArdougneStunRelogThieving through STUN_RELOG',
        copies: {
            job: 'relogs out of a thieving stun',
            members: [
                { path: 'packages/workers/src/gather/thieving.ts', symbol: 'STUN_RELOG' },
                { path: 'scripts/thieving-specialist.ts', symbol: 'function runArdougneStunRelogThieving\\b' },
            ],
        },
    },
    {
        id: 'CA-10', title: 'Knight pickpocket loops', owner: 'code audit', source: 'PR #2490',
        words: ['knight pickpocket', 'goldfarm knights', 'knights'],
        scope: 'One knight pickpocket loop.',
        modules: ['packages/workers/src/gather/thieving.ts'],
        places: [], check: 'bun test packages/workers/test/gather-thieving.test.ts', next: 'Merge runGoldfarmStableSession into runGoldfarmKnights',
        copies: {
            job: 'pickpockets Ardougne knights',
            members: [
                { path: 'packages/workers/src/gather/thieving.ts', symbol: 'function runGoldfarmKnights\\b' },
                { path: 'packages/workers/src/gather/thieving.ts', symbol: 'function runGoldfarmStableSession\\b' },
            ],
        },
    },
    {
        id: 'CA-11', title: 'Bank-run loops', owner: 'code audit', source: 'PR #2490',
        words: ['bank run', 'bank trip loop', 'bank runner'],
        scope: 'One bank-run loop for the market worker and the microbot bank jobs.',
        modules: ['packages/workers/src/market/bank-runner.ts', 'scripts/microbot-bank-jobs.ts'],
        places: [], check: 'bun test scripts/microbot-bank-jobs.test.ts', next: 'Run the microbot bank jobs through bank-runner.ts',
        copies: { job: 'runs items between a bank and a site', members: [{ path: 'packages/workers/src/market/bank-runner.ts' }, { path: 'scripts/microbot-bank-jobs.ts' }] },
    },
    {
        id: 'CA-12', title: 'Tick waste reports', owner: 'code audit', source: 'PR #2490',
        words: ['tick waste', 'ledger report', 'idle ticks', 'wasted ticks'],
        scope: 'One report over the LEDGER lines for swarm logs, hosted routes and live stages.',
        modules: ['tools/tick-waste.ts', 'tools/route-ledger.ts', 'scripts/ironman-live-run/stage-table.ts'],
        places: [], check: 'bun test tools/tick-waste.test.ts', next: 'One LEDGER reader that the three reports call',
        copies: { job: 'sums the LEDGER lines into tick waste', members: [{ path: 'tools/tick-waste.ts' }, { path: 'tools/route-ledger.ts' }, { path: 'scripts/ironman-live-run/stage-table.ts' }] },
    },
    {
        id: 'CA-13', title: 'Live shop stock stores', owner: 'code audit', source: 'PR #2490',
        words: ['shop stock', 'shop shelf', 'shop memory', 'shop seen'],
        scope: 'One store of the shop shelves that accounts saw.',
        modules: ['packages/core/src/shop-shelf.ts', 'packages/core/src/shop-seen.ts', 'packages/core/src/shop-memory.ts'],
        places: [], check: 'bun test packages/core/test/shop-shelf.test.ts packages/core/test/shop-seen.test.ts packages/core/test/shop-memory.test.ts', next: 'One shelf store that the three readers query',
        copies: { job: 'records the shop shelves that accounts saw', members: [{ path: 'packages/core/src/shop-shelf.ts' }, { path: 'packages/core/src/shop-seen.ts' }, { path: 'packages/core/src/shop-memory.ts' }] },
    },
    {
        id: 'CA-14', title: 'Travel models', owner: 'code audit', source: 'PR #2490',
        words: ['travel', 'trip time', 'walk time'],
        scope: 'One travel model for the live trip and the planner tables.',
        modules: ['packages/core/src/travel.ts', 'packages/core/src/trip.ts', 'packages/planner/src/travel.ts'],
        places: [], check: 'bun test packages/core/test/trip.test.ts packages/planner/test/travel-cache.test.ts', next: 'The planner reads the core travel model',
        copies: { job: 'estimates the ticks of a trip', members: [{ path: 'packages/core/src/travel.ts' }, { path: 'packages/planner/src/travel.ts' }] },
    },
    {
        id: 'CA-15', title: 'Live PvP hunts', owner: 'code audit', source: 'PR #2490',
        words: ['pk hunt', 'pvp hunt', 'roam', 'live pilot'],
        scope: 'One live PvP hunt loop.',
        modules: ['scripts/pk-live/live-pilot.ts', 'packages/workers/src/pvp/hunt.ts', 'packages/workers/src/pvp/roam.ts'],
        places: [], check: 'bun test packages/workers/test/pvp-hunt.test.ts scripts/pk-live/live-pilot.test.ts', next: 'Run live-pilot.ts through hunt.ts',
        copies: { job: 'hunts players in the Wilderness', members: [{ path: 'scripts/pk-live/live-pilot.ts' }, { path: 'packages/workers/src/pvp/hunt.ts' }, { path: 'packages/workers/src/pvp/roam.ts' }] },
    },
    {
        id: 'CA-16', title: 'Iron Man losses', owner: 'code audit', source: 'PR #2490',
        words: ['run lessons', 'lost ticks', 'ironman losses'],
        scope: 'One record of the ticks that the Iron Man runs lost.',
        modules: ['research/ironman-run-lessons.md'],
        places: [], check: 'bun tools/check-doc-links.ts', next: 'Move the Master Guide section into the run lessons',
        copies: {
            job: 'records where the Iron Man runs lost ticks',
            members: [
                { path: 'research/ironman-run-lessons.md' },
                { path: 'docs/plans/rs-sdk(LostCityRev289_25xXP)Autonomous-Ironman-Master-Guide.md', symbol: 'lost ticks' },
            ],
        },
    },
];

// Owner phrasings and repo words that mean one thing. The search expands a query word to its group.
export const SYNONYM_GROUPS: readonly (readonly string[])[] = [
    ['spotter', 'spot', 'scout', 'watcher', 'watch', 'lookout', 'census', 'ahead', 'verify'],
    ['busy', 'contested', 'contest', 'compete', 'competition', 'rival', 'crowded', 'occupied'],
    ['respawn', 'spawn', 'regrow', 'comes'],
    ['stock', 'shelf', 'shop', 'restock', 'store', 'seller'],
    ['offline', 'logout', 'logged', 'login'],
    ['blind', 'snipe', 'race', 'strike'],
    ['duplicate', 'copy', 'copies', 'parallel', 'reinvent', 'wheel', 'forgotten', 'reuse', 'existing'],
    ['drop', 'loot', 'monster', 'npc'],
    ['rock', 'ore', 'runite', 'mining'],
    ['tree', 'log', 'woodcutting'],
];
