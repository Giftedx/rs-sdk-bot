// The specialist accounts and the skill board each one runs a fresh clock for. Two
// accounts can have one board: each has its own route. Every account here stays offline until
// its scored launch (packages/core/src/specialist-launch.ts). This leaf module has no imports, so controller code can
// read the reservation list without loading the launch gate.
const FIRST_NAMES: Readonly<Record<string, {name:string; category:number}>> = {
    hiltsdeep: {name:'Attack', category:1},
    rocksolid: {name:'Defence', category:2},
    bigswinger: {name:'Strength', category:3},
    fullblooded: {name:'Hitpoints', category:4},
    shaftshooter: {name:'Ranged', category:5},
    bigboner: {name:'Prayer', category:6},
    castmyload: {name:'Magic', category:7},
    saltysausage: {name:'Cooking', category:8},
    morningwood: {name:'Woodcutting', category:9},
    tipmyshaft: {name:'Fletching', category:10},
    lochnessrod: {name:'Fishing', category:11},
    haggisflame: {name:'Firemaking', category:12},
    cutmyjewels: {name:'Crafting', category:13},
    haggiscraft: {name:'Crafting', category:13},
    haggisfire: {name:'Firemaking', category:12},
    steelrod: {name:'Smithing', category:14},
    mineshafted: {name:'Mining', category:15},
    grindmyherb: {name:'Herblore', category:16},
    polevaulter: {name:'Agility', category:17},
    stickyfinger: {name:'Thieving', category:18},
    pouchstuffed: {name:'Runecraft', category:21},
    haggisattack: {name:'Attack', category:1},
    // Its board is the last one of its run. It takes Strength first (FIRST_BOARDS).
    haggismelee: {name:'Hitpoints', category:4},
    // The same two boards again, with the whip and super strength.
    haggisstr: {name:'Hitpoints', category:4},
    haggisdef: {name:'Defence', category:2},
    haggisrange: {name:'Ranged', category:5},
    haggismagic: {name:'Magic', category:7},
    // The same board again, with casts while it walks.
    haggismage: {name:'Magic', category:7},
    haggismining: {name:'Mining', category:15},
    // The same board again: the clock of haggismining ran 1,490 ticks before its run was stopped.
    haggisminer: {name:'Mining', category:15},
    // The board of morningwood again, at the oaks with a helper that throws knives.
    haggiswood: {name:'Woodcutting', category:9},
    haggisherb: {name:'Herblore', category:16},
    haggisslayer: {name:'Slayer', category:19},
    haggissmith: {name:'Smithing', category:14},
    haggisthief: {name:'Thieving', category:18},
    haggismaxed: {name:'Overall', category:0},
    // The board and the route of polevaulter, with Haggis in the name.
    haggisagile: {name:'Agility', category:17},
};

/**
 * A second account for the run of a first one: after a failed start it plays the same board with the same plan, kit and limits, on the same
 * release. The plan (packages/planner/src/specialists.ts) and the rehearsal (scripts/measure/rehearse-specialist-cli.ts) copy the row of the
 * first account.
 */
export const SECOND_NAMES = { haggistimber: 'haggiswood', haggispick: 'haggisminer', haggisrunner: 'haggisagile', haggisgems: 'haggiscraft', haggisslays: 'haggisslayer', haggisswipe: 'haggisthief', haggispinch: 'haggisthief', haggisfilch: 'haggisthief', haggisnick: 'haggisthief', haggisheist: 'haggisthief', haggisswag: 'haggisthief', haggisloot: 'haggisthief', haggiscrook: 'haggisthief', haggismaxxed: 'haggismaxed', haggisprayer: 'bigboner', haggisbones: 'bigboner', haggisbury: 'bigboner' } as const;

/** Adds a copy of the row of each first account under its second name. */
export function withSecondNames<T extends { readonly account: string }>(rows: readonly T[], rename: (row: T, second: string) => T): T[] {
    return [...rows, ...Object.entries(SECOND_NAMES).map(([second, first]) => {
        const row = rows.find(r => r.account.toLowerCase() === first);
        if (!row) throw Error(`${second} has no row of ${first} to copy`);
        return rename(row, second);
    })];
}

export const SPECIALIST_BOARDS: Readonly<Record<string, {name:string; category:number}>> = {
    ...FIRST_NAMES,
    ...Object.fromEntries(Object.entries(SECOND_NAMES).map(([second, first]) => [second, FIRST_NAMES[first]!])),
};

/**
 * The ticks by which a route must beat a rank 1 at the top level before it starts: 2 % of the record. The owner set 1 tick for
 * Prayer alone (31 December 2026): burying 555 bones leaves no route 2 % under the record.
 */
export const recordMargin = (board: string, leaderTicks: number): number => board === 'Prayer' ? 1 : Math.ceil(leaderTicks * 0.02);

/** The skills that the board Overall counts. */
export const BOARD_SKILLS: readonly string[] = [...new Set(Object.values(SPECIALIST_BOARDS).map(b => b.name))].filter(name => name !== 'Overall');
/** The total level of an account with level 99 in all 20 skills: the best value of the board Overall. */
export const MAXED_TOTAL = BOARD_SKILLS.length * 99;
/** The best level that a board can show. */
export const topLevel = (board: string): number => board === 'Overall' ? MAXED_TOTAL : 99;

/**
 * The kits of the Crafting run, by their dragonstones. CRAFTING_STONES names the kit for a rehearsal, the receipt carries it to the live
 * job, and the holder's kit follows from the rehearsed counts. Each kit passes 99 with one stone lost: two of the diamonds are spare.
 */
export const CRAFTING_EDGE_KITS = {
    '222': { diamond: 82, dragonstone: 222, planTicks: 119 },
    '206': { diamond: 107, dragonstone: 206, planTicks: 120 },
    '190': { diamond: 125, dragonstone: 190, planTicks: 121 },
    '173': { diamond: 145, dragonstone: 173, planTicks: 122 },
    '160': { diamond: 164, dragonstone: 160, planTicks: 122 },
} as const;
export type CraftingStones = keyof typeof CRAFTING_EDGE_KITS;

export function craftingStones(raw: string | undefined): CraftingStones {
    const key = raw || '222';
    if (!Object.hasOwn(CRAFTING_EDGE_KITS, key)) {
        throw Error(`CRAFTING_STONES=${key} is no kit of the Crafting run (expected ${Object.keys(CRAFTING_EDGE_KITS).join(', ')})`);
    }
    return key as CraftingStones;
}

// Specialist accounts that have logged in: the owner recycles them into the fleet. They keep their board row (the
// board and its route spec stay), but no specialist launch gate, reservation or campaign applies to them; their board
// needs a new, never-logged-in account.
export const RECYCLED_SPECIALISTS: readonly string[] = ['hiltsdeep', 'shaftshooter', 'lochnessrod', 'mineshafted',
    // Their scored runs are done. A later login keeps the stored time of a level-99 row (LoginServer.ts), so they can trade
    // their whip and other kit to the next run.
    'haggismelee', 'haggisdef', 'haggisrange', 'haggismagic', 'haggisattack', 'haggisstr',
    // Stopped at tick 1,490 of its run, so its clock can no longer win.
    'haggismining'];

// A specialist account that still waits for its scored launch.
export function isActiveSpecialist(name: string): boolean {
    const n = name.toLowerCase();
    return Object.hasOwn(SPECIALIST_BOARDS, n) && !RECYCLED_SPECIALISTS.includes(n);
}

export const MAIN_ACCOUNT = 'haggis';

// The main account and the specialists that have never logged in: no planner, recovery or transfer plan may put them online.
export const RESERVED_ACCOUNTS: readonly string[] = [MAIN_ACCOUNT, ...Object.keys(SPECIALIST_BOARDS).filter(isActiveSpecialist)];
