import { expect, test } from 'bun:test';
import type { RosterRow } from '../src/roster-feed';
import { censusExclude, gateRerunLogin, gateSiteOf, hunterComes, hunterTooNear, lundailWayOf, KILLER_FEED_ERRORS, KILLER_GATE_MAX_MS, parseSiteToken, playersIn, playersInView, RESOURCE_SITES, SITE_NEIGHBOURS_ENV, siteBox, SiteQuiet, siteQuietTicks, siteToken, throughLever, waitSiteClear, watchSite } from '../src/site-census';
import { LIVE_SERVER } from '../src/websocket-proxy';

const row = (name: string, x: number, z: number, level = 0): RosterRow => [1, name, x, z, level, 126];
const camper = row('Qu3st', 2823, 3000);
const spotter = row('OwnSpotter', 2939, 9884);

test('playersIn counts the players inside the box on its level, without the excluded names', () => {
    const box = RESOURCE_SITES['shilo-gems'];
    expect(playersIn([camper, row('Walker', 2840, 3000), row('Upstairs', 2823, 3000, 1)], box)).toEqual(['Qu3st']);
    // Box edges are inside.
    expect(playersIn([row('A', box.minX, box.minZ), row('B', box.maxX, box.maxZ)], box)).toEqual(['A', 'B']);
    expect(playersIn([row('C', box.minX - 1, box.minZ), row('D', box.maxX, box.maxZ + 1)], box)).toEqual([]);
    expect(playersIn([spotter, row('Rival', 2937, 9883)], RESOURCE_SITES['heroes-runite'], new Set(['ownspotter']))).toEqual(['Rival']);
});

test('a site token names a known site; the gate reads it on the live server only', () => {
    const text = `runite: depleted after 0t wait_offline=2402 contested ${siteToken('heroes-runite')}`;
    expect(parseSiteToken(text)).toBe('heroes-runite');
    expect(parseSiteToken('crest-prep shilo gem rocks contested (site=shilo-gems)')).toBe('shilo-gems');
    expect(parseSiteToken('runite: depleted site=lumbridge-swamp')).toBeNull();
    expect(parseSiteToken('runite: depleted website=heroes-runite')).toBeNull();
    expect(parseSiteToken('runite: depleted contested')).toBeNull();
    expect(gateSiteOf(text, LIVE_SERVER)).toBe('heroes-runite');
    expect(gateSiteOf(text, 'rs-sdk.maxbittker.com')).toBe('heroes-runite');
    expect(gateSiteOf(text, 'localhost')).toBeNull();
    expect(gateSiteOf(text, undefined)).toBeNull();
});

function clock() {
    let t = 0;
    const slept: number[] = [];
    return { now: () => t, sleep: async (ms: number) => { slept.push(ms); t += ms; }, slept };
}

test('a clear site ends the gate on the first census with no wait', async () => {
    const c = clock();
    const r = await waitSiteClear({ site: 'heroes-runite', exclude: new Set(), read: async () => [row('Far', 3222, 3218)], ...c });
    expect(r).toEqual({ end: 'clear', samples: 1, waitedMs: 0, others: [] });
    expect(c.slept).toEqual([]);
});

test('a camped site keeps the account logged out until the camper leaves', async () => {
    const c = clock();
    // One empty look is a camper at the bank. Four in a row clear the site.
    const gone = [row('Gone', 2900, 3000)];
    const frames = [[camper], [camper, row('Second', 2820, 2998)], gone, [camper], gone, gone, gone, gone];
    let i = 0;
    const r = await waitSiteClear({ site: 'shilo-gems', exclude: new Set(), read: async () => frames[i++]!, intervalMs: 30_000, ...c });
    expect(r.end).toBe('clear');
    expect(r.samples).toBe(8);
    expect(r.waitedMs).toBe(210_000);
    expect(c.slept).toEqual(Array(7).fill(30_000));
});

test('the blue dragon camp is free with two other players: it has three dragons', async () => {
    const c = clock(), at = (name: string) => row(name, 2904, 9807);
    const three = [at('A'), at('B'), at('C')], two = [at('A'), at('B')], frames = [three, two, three, two, two];
    let i = 0;
    const r = await waitSiteClear({ site: 'blue-dragons', exclude: new Set(), read: async () => frames[i++]!, intervalMs: 30_000, ...c });
    expect(r).toEqual({ end: 'clear', samples: 5, waitedMs: 120_000, others: ['A', 'B'] });
});

test('own accounts at the site do not hold the gate', async () => {
    const c = clock();
    const r = await waitSiteClear({ site: 'heroes-runite', exclude: new Set(['ownspotter']), read: async () => [spotter], ...c });
    expect(r.end).toBe('clear');
});

test('a camper that stays ends the gate at maxMs, so the rerun logs in as before', async () => {
    const c = clock();
    const r = await waitSiteClear({ site: 'shilo-gems', exclude: new Set(), read: async () => [camper], intervalMs: 30_000, maxMs: 100_000, ...c });
    expect(r).toEqual({ end: 'timeout', samples: 4, waitedMs: 90_000, others: ['Qu3st'] });
});

test('killers at a Wilderness site hold the login for hours, and one failed census does not open the gate', async () => {
    const killer = row('Goondelf', 3034, 3923);
    const c = clock();
    const camped = await waitSiteClear({ site: 'wild-course', exclude: new Set(), read: async () => [killer], ...c });
    expect(camped.end).toBe('timeout');
    expect(camped.waitedMs).toBe(KILLER_GATE_MAX_MS);

    // An error between empty looks starts their count again.
    const frames: (RosterRow[] | null)[] = [[killer], [], null, [], [], [], []];
    let i = 0;
    const read = async () => { const f = frames[i++]!; if (!f) throw Error('feed down'); return f; };
    const left = await waitSiteClear({ site: 'wild-course', exclude: new Set(), read, ...clock() });
    expect(left.end).toBe('clear');
    expect(i).toBe(frames.length);

    const down = await waitSiteClear({ site: 'wild-course', exclude: new Set(), read: async () => { throw Error('feed down'); }, ...clock() });
    expect(down).toMatchObject({ end: 'feed-error', samples: 0, waitedMs: (KILLER_FEED_ERRORS - 1) * 30_000 });
});

test('a site opens after 300 quiet ticks without a gap, or by the census before the login', () => {
    const quiet = siteQuietTicks('wild-course'), q = new SiteQuiet(quiet), from = (start: number, end: number) => { for (let t = start; t <= end; t += 10) q.see(t, 0); return q.open(); };
    expect(q.open()).toBe(false);
    expect(from(100, 100 + quiet - 10)).toBe(false);
    expect(from(100 + quiet, 100 + quiet)).toBe(true);
    // A player closes it, and a gap in the feed starts the count again.
    q.see(500, 1);
    expect(q.open()).toBe(false);
    expect(from(510, 700)).toBe(false);
    expect(from(800, 1_000)).toBe(false);
    expect(from(1_010, 1_100)).toBe(true);
    const cleared = new SiteQuiet(quiet, true);
    expect(cleared.open()).toBe(true);
    cleared.see(5, 1);
    expect(cleared.open()).toBe(false);
});

test('the laps do not stop for a player at the rune rocks, but for one at Ghorrock or by the course', () => {
    const at = (x: number, z: number): RosterRow => [1, `${x},${z}`, x, z, 0, 126];
    const rows = [at(3050, 3880), at(2976, 3873), at(3040, 3957), at(3050, 3910)];
    expect(playersIn(rows, siteBox('wild-laps', 90))).toEqual(['2976,3873', '3040,3957', '3050,3910']);
    expect(playersIn(rows, siteBox('wild-course', 90))).toHaveLength(4);
    expect(siteQuietTicks('wild-laps')).toBe(1_200);
});

test('a hunter counts by his distance and his heading: near always, far only while he comes nearer', () => {
    const way = [{ x: 3125, z: 3954 }, { x: 3090, z: 3956 }];
    // 80 tiles away and running off: he can turn in one tick.
    expect(hunterComes({ x: 3125, z: 3874, vx: 0, vz: -2 }, way)).toBe(true);
    // 115 tiles away: the one who comes counts, and so does one with no known heading. One who stands, passes or leaves does not.
    const far = { x: 3125, z: 3839 };
    expect([{ ...far, vx: 0, vz: 2 }, far, { ...far, vx: 0, vz: 0 }, { ...far, vx: 2, vz: 0 }, { ...far, vx: 1, vz: -2 }].map(h => hunterComes(h, way))).toEqual([true, true, false, false, false]);
    expect(hunterComes({ x: 3125, z: 3759, vx: 0, vz: 2 }, way)).toBe(false);
});

test('an account on the way logs out while the hunter still needs longer than the logout, also with an old tile and at a lever', () => {
    const at = { x: 3109, z: 3956 };
    expect([26, 27].map(d => hunterTooNear({ x: at.x, z: at.z - d }, at, 0))).toEqual([true, false]);
    expect([46, 47].map(d => hunterTooNear({ x: at.x, z: at.z - d }, at, 10))).toEqual([true, false]);
    expect([62, 63].map(d => hunterTooNear({ x: at.x, z: at.z - d }, at, 10, 8))).toEqual([true, false]);
});

test('the login of a trip that stopped on the Lundail way waits for the hunters who come, not for each player of the box', async () => {
    const result = (word: string) => `RESULT fail lundail: Goondelf near the Wilderness course wait_offline=75 contested ${siteToken('wild-course')} combat=80${word}  xp= at=2535,4718,0 ticks=10`;
    expect([lundailWayOf(result('')), lundailWayOf('RESULT fail')]).toEqual([undefined, undefined]);
    const gate = async (word: string, tiles: [number, number][]) => {
        let i = 0;
        const r = await gateRerunLogin({ result: result(word), account: 'Own', server: LIVE_SERVER, owned: () => [], sides: () => [], read: async () => [row('Goondelf', ...tiles[Math.min(i++, tiles.length - 1)]!)], ...clock() });
        return [r!.end, r!.samples, r!.seen];
    };
    // He runs away to the south: his heading is known at the second look.
    expect(await gate(' lundail-way', [[3050, 3850], [3050, 3835], [3050, 3820]])).toEqual(['clear', 4, ['Goondelf 3050,3820 0.0,0.0']]);
    // At the same height 80 tiles from the first lever of the way, he holds it.
    expect((await gate(' lundail-way', [[3125, 3845]]))[0]).toBe('timeout');
    // He stands 60 tiles from the way: the login waits.
    expect((await gate(' lundail-way', [[3125, 3890]]))[0]).toBe('timeout');
    // A trip with laps does not name the way, and each player of the box holds it.
    expect((await gate('', [[3125, 3835]]))[0]).toBe('timeout');
});

test('a known killer near a lever of the way counts as one behind its end in the Wilderness', async () => {
    // 20 tiles from the lever and 7 ticks for the pull: 34 tiles from the lever's end at 3154,3924.
    expect(throughLever('Ligma', { x: 2581, z: 3311 })).toEqual({ x: 3188, z: 3924 });
    expect(throughLever('Ligma', { x: 2581, z: 3311, vx: -2, vz: 0 })).toEqual({ x: 3188, z: 3924, vx: -2, vz: 0 });
    // In the cellar, 2 tiles from the lever: 16 tiles behind the hut at 3090,3956.
    expect(throughLever('Goondelf', { x: 2537, z: 4712 })).toEqual({ x: 3074, z: 3956 });
    // A player who only banks there, and a killer far from the lever, keep their tiles.
    expect(throughLever('Banker', { x: 2581, z: 3311 })).toEqual({ x: 2581, z: 3311 });
    expect(throughLever('Goondelf', { x: 3072, z: 3519 })).toEqual({ x: 3072, z: 3519 });
    const end = async (name: string, word: string, x = 2600, z = 3311) => (await gateRerunLogin({
        result: `RESULT fail lundail: Goondelf near the Wilderness course wait_offline=75 contested ${siteToken('wild-course')} combat=80${word}`, account: 'Own', server: LIVE_SERVER,
        owned: () => [], sides: () => [], read: async () => [row(name, x, z)], ...clock(),
    }))!.end;
    expect([await end('Sugma', ' lundail-way'), await end('Banker', ' lundail-way'), await end('Sugma', '')]).toEqual(['timeout', 'clear', 'clear']);
    expect(await end('Goondelf', ' lundail-way', 2539, 4716)).toBe('timeout');
});

test('a feed failure ends the gate at once', async () => {
    const c = clock();
    const r = await waitSiteClear({ site: 'shilo-gems', exclude: new Set(), read: async () => { throw Error('world feed: no roster'); }, ...c });
    expect(r.end).toBe('feed-error');
    expect(r.error).toBe('world feed: no roster');
    expect(r.samples).toBe(0);
});

test('a stop (abort or spotter wake) ends the gate before the next census', async () => {
    const c = clock();
    let reads = 0;
    let woke = false;
    const r = await waitSiteClear({
        site: 'heroes-runite', exclude: new Set(),
        read: async () => { reads++; woke = true; return [row('Rival', 2937, 9883)]; },
        stop: () => woke, ...c,
    });
    expect(r.end).toBe('stopped');
    expect(reads).toBe(1);
});

test('the rerun gate skips a result with no site and any server but the live one', async () => {
    const c = clock();
    let reads = 0;
    const read = async () => { reads++; return [camper]; };
    const base = { account: 'IronKilt', owned: () => [], read, ...c };
    expect(await gateRerunLogin({ ...base, result: 'bought 0 of 1 Vial wait_offline=110', server: LIVE_SERVER })).toBeNull();
    expect(await gateRerunLogin({ ...base, result: `contested ${siteToken('shilo-gems')}`, server: 'localhost' })).toBeNull();
    expect(reads).toBe(0);
});

test('the rerun gate leaves out the account itself and the owned accounts in any letter case', async () => {
    const c = clock();
    const read = async () => [row('IronKilt', 2823, 3000), row('ownspotter', 2939, 9884), row('Rival', 2937, 9883)];
    const gate = await gateRerunLogin({
        result: `runite: depleted after 0t wait_offline=2402 contested ${siteToken('heroes-runite')}`, account: 'IronKilt', server: LIVE_SERVER,
        owned: server => (server === LIVE_SERVER ? ['OwnSpotter', 'Rival'] : []), read, sides: () => [], readSpot: () => null, ...c,
    });
    expect(gate).toEqual({ site: 'heroes-runite', end: 'clear', samples: 1, waitedMs: 0, others: [], spot: { end: 'no-spotter', samples: 1, waitedMs: 0, why: 'no fresh record' } });
    const shilo = await gateRerunLogin({
        result: `crest-prep shilo gem rocks contested ${siteToken('shilo-gems')}`, account: 'ironkilt', server: LIVE_SERVER,
        owned: () => [], read: async () => [row('IronKilt', 2823, 3000)], sides: () => [], readSpot: () => null, ...c,
    });
    expect(shilo?.end).toBe('clear');
});


test('the census leaves out every fleet side account and the spotter named in the site record', () => {
    const ex = censusExclude({ site: 'shilo-gems', account: 'IronKilt', owned: ['Local1'], sides: () => ['cloudhelper'], spotter: () => 'IrnBru' });
    expect([...ex].sort()).toEqual(['cloudhelper', 'irnbru', 'ironkilt', 'local1']);
    // An unreadable owners file still leaves out the machine's own accounts.
    const broken = censusExclude({ site: 'shilo-gems', account: 'IronKilt', owned: ['Local1'], sides: () => { throw Error('bad owners'); }, spotter: () => undefined });
    expect([...broken].sort()).toEqual(['ironkilt', 'local1']);
});

test('a spotter alone at the Shilo rocks leaves the site clear; a stranger beside it holds the login', async () => {
    const result = `crest-prep shilo gem rocks contested ${siteToken('shilo-gems')}`;
    const spot = { at: 0, tickMs: 400, by: 'IrnBru', rocks: [{ x: 2820, z: 2998, up: true }] };
    const alone = await gateRerunLogin({
        result, account: 'IronKilt', server: LIVE_SERVER, owned: () => [], sides: () => [], readSpot: () => spot,
        read: async () => [row('IrnBru', 2823, 3001)], ...clock(),
    });
    expect(alone?.end).toBe('clear');
    expect(alone?.spot?.end).toBe('ready');
    const camped = await gateRerunLogin({
        result, account: 'IronKilt', server: LIVE_SERVER, owned: () => [], sides: () => [], readSpot: () => spot,
        read: async () => [row('IrnBru', 2823, 3001), camper], ...clock(),
    });
    expect(camped?.end).toBe('timeout');
    expect(camped?.others).toEqual(['Qu3st']);
});

test('after a clear census the spotter holds the login until a rock is due within the lead', async () => {
    const c = clock();
    const respawn = 200;
    // The rival took the last rock 10 ticks before the last of the four empty looks: it is due in 190 ticks, so the hold
    // sleeps until 25 ticks remain.
    const lastLook = 3 * 30_000;
    const spot = (nowMs: number) => ({ at: nowMs, tickMs: 400, by: 'IrnBru', respawnTicks: respawn, rocks: [{ x: 2820, z: 2998, up: false, depletedAtMs: lastLook - 10 * 400 }] });
    const gate = await gateRerunLogin({
        result: `crest-prep shilo gem rocks contested ${siteToken('shilo-gems')}`, account: 'IronKilt', server: LIVE_SERVER,
        owned: () => [], sides: () => [], readSpot: spot, read: async () => [], ...c,
    });
    expect(gate?.end).toBe('clear');
    expect(gate?.spot?.end).toBe('ready');
    expect(gate?.spot?.dueTicks).toBeLessThanOrEqual(25);
    // The hold ended no later than 165 ticks (190 - 25) of logged-out wait, polled each second.
    expect(gate?.spot?.waitedMs).toBe(Math.ceil((190 - 25) * 400 / 1000) * 1000);
});

test('a spotter stop (runite wake or abort) skips the spotter hold', async () => {
    const gate = await gateRerunLogin({
        result: `runite: depleted after 0t wait_offline=2402 contested ${siteToken('heroes-runite')}`, account: 'IronKilt', server: LIVE_SERVER,
        owned: () => [], sides: () => [], readSpot: () => null, read: async () => [row('Rival', 2937, 9883)], stop: () => true, ...clock(),
    });
    expect(gate?.end).toBe('stopped');
    expect(gate?.spot).toBeUndefined();
});

test('the course counts the players who can kill there, and a watch holds the last roster for a short time', () => {
    const fighter = (name: string, x: number, z: number, combat: number): RosterRow => [1, name, x, z, 0, combat];
    let give: (rows: RosterRow[]) => void = () => {}, closed = false, now = 0;
    const watch = watchSite({ site: 'wild-course', exclude: new Set(['own']), now: () => now, follow: accept => { give = accept; return () => { closed = true; }; } });
    expect(watch.others()).toEqual([]);
    give([fighter('Goondelf', 3071, 3553, 126), fighter('Low', 3000, 3940, 30), fighter('Own', 3000, 3940, 90)]);
    expect(watch.others()).toEqual([]);
    give([fighter('Goondelf', 3040, 3830, 126)]);
    expect(watch.others()).toEqual(['Goondelf']);
    // A feed that stopped says nothing.
    now = 16_000;
    expect(watch.others()).toEqual([]);
    watch.stop();
    expect(closed).toBe(true);
});

test('the players in view count like the players of the feed', () => {
    const seen = (name: string, x: number, z: number, combatLevel: number) => ({ name, x, z, combatLevel });
    const state = { player: { level: 0 }, nearbyPlayers: [seen('Hunter', 3218, 3731, 126), seen('Own', 3226, 3745, 126), seen('Low', 3150, 3700, 40)] };
    expect(playersIn(playersInView(state), siteBox('bone-yard', 126), new Set(['own']))).toEqual(['Hunter']);
    expect(playersInView(null)).toEqual([]);
});

test('a player too strong for the Wilderness level, or a known neighbour, counts only inside the yard', () => {
    const at = (name: string, z: number, combat: number): RosterRow => [1, name, 3226, z, 0, combat], box = () => siteBox('bone-yard', 93);
    expect(playersIn([at('Strong', 3680, 126), at('Even', 3680, 121), at('Trainer', 3680, 91)], box())).toEqual(['Even', 'Trainer']);
    expect([93, 95].map(level => playersIn([at('Rival', 3680, 125)], siteBox('bone-yard', level)))).toEqual([[], ['Rival']]);
    process.env[SITE_NEIGHBOURS_ENV] = 'trainer, Other';
    try {
        expect(playersIn([at('Even', 3680, 121), at('Trainer', 3680, 91)], box())).toEqual(['Even']);
        expect(playersIn([at('Strong', 3730, 126), at('Trainer', 3730, 91)], box())).toEqual(['Strong', 'Trainer']);
    } finally { delete process.env[SITE_NEIGHBOURS_ENV]; }
});
