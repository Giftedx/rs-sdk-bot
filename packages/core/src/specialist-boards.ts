// The specialist accounts and the skill board each one runs a fresh clock for. Two
// accounts can have one board: each has its own route. Every account here stays offline until
// its scored launch (packages/core/src/specialist-launch.ts). This leaf module has no imports, so controller code can
// read the reservation list without loading the launch gate.
export const SPECIALIST_BOARDS: Readonly<Record<string, {name:string; category:number}>> = {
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
    haggissmith: {name:'Smithing', category:14},
    // The board and the route of polevaulter, with Haggis in the name.
    haggisagile: {name:'Agility', category:17},
};

/**
 * The two stones of the Crafting run that decide its length and its price. Each pair passes 99 with one stone lost: two of the diamonds are spare.
 * Other pairs: 107 and 206, or 145 and 173. Each takes a few ticks more than 82 and 222.
 */
export const CRAFTING_EDGE_STONES = {
    diamond: 82,
    dragonstone: 222,
} as const;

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
