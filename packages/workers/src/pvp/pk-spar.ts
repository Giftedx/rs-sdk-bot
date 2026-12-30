// Spar: two of our own accounts fight each other in the Wilderness, each with scripts/pk.ts and its own profile. A
// profile is a named set of fight options, so a change to the fight loop is measured against an opponent that eats,
// prays, switches gear and uses its special. The score is for side A; the ladder (scripts/measure/pk-spar-ladder.ts)
// runs a challenger profile against a champion profile on several seeds.
// Practice only: openBot refuses a non-local server without DEMO_OK=1, and a spar kills one of the two accounts.
// Usage: bun scripts/pk-spar.ts <bot a> <bot b> [CAP ticks, default 900] [<bot a> <bot b> ...]; more pairs fight at
// the same time and the RESULT line counts them. Environment: SPAR_A and SPAR_B name a
// profile (default base); SPAR_A_OPTS and SPAR_B_OPTS add fight options as JSON, e.g. {"eatAt":60}; SPAR_KITS names
// the kit of each side of each pair (packages/planner/src/pk-kits.ts), e.g. tribrid:melee,tribrid:ranger; SPAR_B_PROFILES names the
// profile of side B of each pair; SPAR_SCENARIO
// names a scenario (default open). The start state of a scenario is its bench case (scripts/measure/aio-bench-cases.ts).
// Prints one `SPAR <json>` line. RESULT ok means that both sides attacked and the fight reached a kill, an escape or
// the cap.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Session } from '../../../core/src/inprocess';
import { waitUntil } from '../../../core/src/ticks';
import { defaultSpec, fightPlayer, nextTick, observePlayer, PRAYER, weaponStyle, type FightOptions, type FightResult, type Kit } from './fight';
import { TRIBRID_KIT } from './hunt-kits';
import { isCombatAttackAnim } from './never-skull';
import { cloneProfileByName } from './pk-gang-clone';
import { kitOptions, kitSwitches } from '../../../core/src/pk-kits/kits';
import { REPO_ROOT } from './types';

// `specBelow` moves the health fraction at which the kit's special fires.
export type Profile = Partial<Omit<FightOptions, 'log' | 'stop'>> & { specBelow?: number };
// The options that won the hill climb (scripts/measure/pk-spar-climb.ts writes the file).
export const CHAMPION: Profile = JSON.parse(readFileSync(join(REPO_ROOT, 'scripts', 'pk-champion.json'), 'utf8'));
export const PROFILES: Readonly<Record<string, Profile>> = {
    base: {},
    champion: CHAMPION,
    // The PK army in multi-way combat, for a fight where it outnumbers its target (two against two it loses to the
    // champion, finding 49): the champion with its specials held until the target is at 35% health, so the
    // three accounts' specials land together where the target cannot eat back between them (finding 47). Its escape
    // is the champion's, which counts the allies in view (finding 49).
    army: { ...CHAMPION, specBelow: 0.35 },
    // The army's opening strike: every special on contact, so the damage lands before a target that leaves by its
    // glory (in 2004 a teleport is not interrupted) is gone.
    'army-alpha': { ...CHAMPION, specBelow: 1, specReserve: 0 },
    freeze: { freeze: true },
    'freeze-flee': { freeze: 'flee' },
    // Keeps its special for a target at 40% health or one that has fled, and freezes a target that runs.
    hunter: { freeze: 'flee', specBelow: 0.4 },
    'hunter-low': { freeze: 'low', specBelow: 0.4 },
    // The bow burst from 60% health: bare of armour, magic shortbow specials with a dagger special between.
    // The special energy is kept for the burst: no melee special above 20% health outside it.
    burst: { bowBurst: 0.6, specBelow: 0.2 },
    flick: { prayerFlick: true },
    // Readers of the opponent, one at a time and together.
    predict: { predictPrayer: true },
    snap: { predictPrayer: true, snapPrayer: true },
    'snap-2': { predictPrayer: true, snapPrayer: true, snapLead: 2 },
    'snap-0': { predictPrayer: true, snapPrayer: true, snapLead: 0 },
    weak: { styleByArmour: true },
    mix: { mixStyles: true },
    adapt: { adapt: true },
    reader: { predictPrayer: true, styleByArmour: true, adapt: true },
    'reader-mix': { predictPrayer: true, mixStyles: true, adapt: true },
    'hunter-burst': { freeze: 'low', specBelow: 0.2, bowBurst: 0.6 },
    'no-read': { readOverheads: false },
    'no-spec': { spec: undefined },
    'spec-early': { specBelow: 0.8 },
    'spec-late': { specBelow: 0.35 },
    'spec-mid': { specBelow: 0.5 },
    'eat-40': { eatAt: 40 },
    'eat-65': { eatAt: 65 },
    'melee-first': { rotation: ['melee', 'ranged', 'magic'] },
    'ranged-melee': { rotation: ['ranged', 'melee'] },
    'magic-ranged': { rotation: ['magic', 'ranged'] },
    // The dagger gang on the kit ganker-dds (research/pvp-fight-loop.md, "Rivals: the dagger gang"): a special on each
    // attack from the first health bar while the energy lasts, whatever the target prays; a shark at 79 HP or less;
    // prayer points that drain; the protect prayer for the weapon of the opponent. `ganker-bare` is the same with no
    // protect prayer, as they hunt a target that does not hit back.
    // The method against the dagger gang, for the kit gang-hunter: the champion with its armour kept on for a bow shot
    // (the gang attacks with stab only, and the platebody is the largest part of the stab defence), no Protect Item
    // and a prayer flick each 2 ticks (it saves no points: prayer.rs2:33), no run after a gang
    // account (the gang comes to its target), and the way out once the food is gone at 60 HP or less: a glory, or
    // Camelot Teleport (5 air runes and 1 law rune, two pack slots) where the account has no glory.
    // The gang prays against the weapon it sees, so bow and dagger in strict turns land each hit off its prayer; the
    // special goes out from the first health bar, and a shark at 40 HP: 807 ticks a clear against 883, 6 meetings each.
    'gang-hunter': { ...CHAMPION, adaptStyles: false, mixStyles: false, specBelow: 1, eatAt: 40, castArmour: 'keep', escapeAt: 60, escapeSpell: 1174, protectItem: false, flickEvery: 2, chase: false },
    // The gang-hunter with no freeze, for a stack of gang accounts in single-way. With it 20 of ours win 4 seeds of 4
    // against 49 with none dead but kill fewer of them; under 20 it kills fewer and wins no more (research/pvp-fight-loop.md,
    // "The 49-account stack ladder").
    'stack-hunter': { ...CHAMPION, adaptStyles: false, mixStyles: false, specBelow: 1, eatAt: 40, castArmour: 'keep', escapeAt: 60, escapeSpell: 1174, protectItem: false, flickEvery: 2, chase: false, freeze: false },
    // An attacker of the bench threats (research/gang-clones.md, "The attackers"): the champion that fights on when it is outnumbered.
    'attacker-fight': { ...CHAMPION, escapeOutnumbered: null },
    ganker: { rotation: ['melee'], specBelow: 1, eatAt: 79, prayerFlick: false, readOverheads: false },
    'ganker-bare': { rotation: ['melee'], specBelow: 1, eatAt: 79, prayerFlick: false, readOverheads: false, overheadPrayer: false },
    // The gang with a protect prayer that stays 20 ticks: in the feed a gang account kept one for 13 to 33 ticks, and no
    // record shows its rule against an attacker with two styles. A method must hold against both rules.
    'ganker-sticky': { rotation: ['melee'], specBelow: 1, eatAt: 79, prayerFlick: false, readOverheads: false, overheadHold: 20 },
    // The gang as the live fight against it showed (research/pvp-fight-loop.md, "The gang in a long fight"): a shark at
    // 74 HP or less; a protect prayer that turns later than the bench's in some changes; with the food gone it fights
    // on to 30 HP, then runs south out of the Wilderness. SPAR_B_TRIPS gives the bank trip and the return.
    'ganker-live': { rotation: ['melee'], specBelow: 1, eatAt: 74, prayerFlick: false, readOverheads: false, prayerLag: [48, 35, 11, 5], escapeAt: 30, escapeWalk: 20 },
};
const GOD_HUNTER: Profile = { kit: { ...TRIBRID_KIT, magic: [2417] }, damageSpell: 1192, charge: true };
// Options a scenario gives a side under its profile. In `escape` side B is the runner: with its food gone at 60 HP or
// less it runs south and rubs its glory, and side A is the hunter that must kill it first.
export const SCENARIOS: Readonly<Record<string, { a?: Profile; b?: Profile }>> = {
    open: {},
    escape: { b: { escapeAt: 60 } },
    // The same chase with the sides turned: side A is the runner, so a climb tunes how our own account gets away.
    flee: { a: { escapeAt: 60 } },
    // The hunter casts Flames of Zamorak under Charge, with the Zamorak staff as its magic weapon (the start state
    // wears the Zamorak cape and has the Mage Arena done).
    'escape-god': { a: GOD_HUNTER, b: { escapeAt: 60 } },
    'escape-spell-god': { a: GOD_HUNTER, b: { escapeAt: 60, escapeSpell: 1164 } },
    // The hunter casts Tele Block first, so the runner's glory fails and its way out is the walk south.
    'escape-teleblock': { a: { teleBlock: true }, b: { escapeAt: 60 } },
    // The runner has no glory: it runs to Wilderness level 20 and casts Varrock Teleport (scripts/pk.ts SPELLS).
    'escape-spell': { b: { escapeAt: 60, escapeSpell: 1164 } },
};

export function sparOptions(name: string, extraJson: string | undefined, kit: Kit, cap: number, scenario: Profile = {}): FightOptions {
    // A clone of a gang account (clone-goondelf, clone-ligma, clone-sugma, and each with -retreat or -stand) takes its
    // options from its behaviour record (scripts/pk-gang-clone.ts, research/gang-clones.md). The record is read here,
    // on the first use of such a name, and by no script that names no clone.
    const profile = PROFILES[name] ?? (cloneProfileByName(name) as Profile | undefined);
    if (!profile) throw Error(`pk-spar: unknown profile "${name}"; known: ${Object.keys(PROFILES).join(', ')}`);
    const extra = extraJson ? JSON.parse(extraJson) as Profile : {};
    const { specBelow, ...options } = { ...scenario, ...profile, ...extra };
    const used = options.kit ?? kit;
    const merged: FightOptions = { spec: defaultSpec(used), cap, ...options, kit: used };
    if (specBelow !== undefined && merged.spec) merged.spec = { ...merged.spec, below: specBelow };
    return merged;
}

// `opening` is the ticks until the first damage on either side; `startGap` is the tiles between the two at the start.
export type SparResult = { winner: 'a' | 'b' | 'draw'; end: 'kill' | 'escape' | 'cap'; score: number; ticks: number; opening?: number | null; startGap?: number; lead40?: number; a: FightResult; b: FightResult };
// The score of side A. A kill is 200 plus the damage margin, a death -200 plus the margin; the margin stays inside
// +-99, so a kill always scores above a draw and a draw above a death. An escape scores 100 for the side that got
// away and -100 for the other: between a draw and a kill. A draw scores the margin alone: a fight that reached the
// cap, or one that killed both. A side that lost sight of the other while it lived let it get away.
// The margin is the damage each side took: in a mirror spar `dealt` read 102 where the other side took 274.
export function sparScore(a: FightResult, b: FightResult): SparResult {
    const ticks = Math.max(a.ticks, b.ticks);
    const aWon = a.outcome === 'kill' || b.outcome === 'died', bWon = b.outcome === 'kill' || a.outcome === 'died';
    const margin = Math.max(-99, Math.min(99, b.taken - a.taken));
    if (aWon !== bWon) return { winner: aWon ? 'a' : 'b', end: 'kill', score: (aWon ? 200 : -200) + margin, ticks, a, b };
    const aFled = !aWon && (a.outcome === 'escaped' || b.outcome === 'lost'), bFled = !bWon && (b.outcome === 'escaped' || a.outcome === 'lost');
    if (aFled !== bFled) return { winner: aFled ? 'a' : 'b', end: 'escape', score: aFled ? 100 : -100, ticks, a, b };
    return { winner: 'draw', end: aWon ? 'kill' : 'cap', score: margin, ticks, a, b };
}
// A spar that measured something: both sides attacked, the fight ended in a kill, an escape or at the cap, and the two
// stood within sight of each other at the start (two escape-spell spars began with the sides 261 and 270 tiles apart).
export const sparValid = (r: SparResult) => [r.a, r.b].every(f => f.attacks.magic + f.attacks.ranged + f.attacks.melee > 0 && f.outcome !== 'session ended' && f.outcome !== 'danger')
    && (r.end !== 'cap' || (r.a.outcome === 'timeout' && r.b.outcome === 'timeout')) && (r.startGap === undefined || r.startGap <= 15);

// The attack rolls of one side of a spar: `n` attacks, and `met` of them against the protect prayer of their own style.
// Damage has a spread of about 20 for each 100 ticks in a spar; this share moves with the prayer switches alone, so it
// separates two prayer or weapon-display rules in fewer fights. The server reads the prayer at the roll, after the
// inputs of both players in that tick (pvp_combat_damage.rs2), which is the state that both clients show after the tick.
export type Rolls = { n: number; met: number };
const GUARD_SLOT = { melee: PRAYER.melee, ranged: PRAYER.missiles, magic: PRAYER.magic } as const;
export function countRoll(rolls: Rolls, client: unknown, attacker: number, prayers: readonly boolean[], isAttack: (anim: number) => boolean = isCombatAttackAnim): void {
    const seen = (client as { players?: ({ primaryAnim?: number; primaryAnimCycle?: number; primaryAnimFrame?: number } | null)[] } | undefined)?.players?.[attacker];
    if (!seen || (seen.primaryAnim ?? -1) < 0 || (seen.primaryAnimCycle ?? 0) !== 0 || (seen.primaryAnimFrame ?? 0) !== 0 || !isAttack(seen.primaryAnim!)) return;
    rolls.n++;
    if (prayers[GUARD_SLOT[weaponStyle(observePlayer(client, attacker)?.worn[3])]]) rolls.met++;
}

export async function spar(a: Session, b: Session, optionsA: FightOptions, optionsB: FightOptions, log: (line: string) => void = l => console.log(l), halt: () => boolean = () => false): Promise<SparResult> {
    const self = (s: Session) => s.sdk.getState()?.player;
    // A new practice world refuses player attacks for its first 8 ticks ("I'm already under attack.", pvp_combat.rs2:110).
    // Both sides wait, so on a lockstep engine each side's first actions go out with the acknowledgement of the tick
    // they answer (packages/core/src/inprocess.ts scriptTick) and the fight starts on the same tick on every run.
    for (let i = 0; i < 10; i++) { const [x, y] = await Promise.all([nextTick(a), nextTick(b)]); if (!x || !y) break; }
    const pa = self(a), pb = self(b), start = a.tick(), hp0 = [pa?.hp, pb?.hp];
    const startGap = pa && pb ? Math.max(Math.abs(pa.worldX - pb.worldX), Math.abs(pa.worldZ - pb.worldZ)) : undefined;
    let opening: number | null = null;
    // What each side still has to lose 40 ticks into the fight: its Hitpoints and 20 for each shark (notdiogenes,
    // REFINEMENTS.md "Reserve lead", MIT). `lead40` is side A less side B.
    const reserve = (s: Session) => (self(s)?.hp ?? 0) + 20 * (s.sdk.getState()?.inventory ?? []).filter(i => /^shark$/i.test(i.name)).length;
    let lead40: number | undefined;
    // SPAR_TRACE=1 prints one line for each tick: where each side stands, its HP, its run energy, the style of its weapon
    // and its overhead prayer.
    const shows = (s: Session) => { const st = s.sdk.getState(), on = st?.prayers.activePrayers ?? [];
        return `w=${weaponStyle(st?.equipment.find(e => e.slot === 3)?.id)} p=${on[PRAYER.melee] ? 'melee' : on[PRAYER.missiles] ? 'ranged' : on[PRAYER.magic] ? 'magic' : 'none'}`; };
    const told = [0, 0];
    const trace = process.env.SPAR_TRACE === '1' ? a.onTick(() => { const x = self(a), y = self(b);
        [a, b].forEach((s, i) => { for (const m of s.sdk.getState()?.gameMessages ?? []) { const id = m.observationId ?? m.tick; if (id > told[i]! && m.tick >= start) { told[i] = id; log(`MSG ${s.name} ${m.text}`); } } });
        log(`TRACE ${a.name} ${a.tick() - start} a=${x?.worldX},${x?.worldZ} hp=${x?.hp} run=${x?.runEnergy} ${shows(a)} b=${y?.worldX},${y?.worldZ} hp=${y?.hp} run=${y?.runEnergy} ${shows(b)}`); }) : undefined;
    // The damage a side took is the sum of its HP drops from tick to tick. The fight loop's own count reads hit splats
    // from the client, and it sees about half of them.
    const lost = [0, 0], lastHp = [hp0[0] ?? 0, hp0[1] ?? 0];
    const unwatch = a.onTick(() => { [a, b].forEach((s, i) => { const hp = self(s)?.hp; if (hp === undefined) return; if (hp < lastHp[i]!) lost[i]! += lastHp[i]! - hp; lastHp[i] = hp; });
        if (lead40 === undefined && a.tick() - start >= 40) lead40 = reserve(a) - reserve(b);
        if (opening === null && [a, b].some((s, i) => (self(s)?.hp ?? Infinity) < (hp0[i] ?? 0))) opening = a.tick() - start; });
    const rolls: [Rolls, Rolls] = [{ n: 0, met: 0 }, { n: 0, met: 0 }];
    // Each side's attacks are counted on the other side's client, which shows the attacker and its own prayers of one tick.
    const uncount = [[a, b], [b, a]].map(([by, on], i) => on!.onTick(() => {
        const st = on!.sdk.getState(), index = st?.nearbyPlayers.find(p => p.name.toLowerCase() === by!.name.toLowerCase())?.index;
        if (st && index !== undefined) countRoll(rolls[i]!, on!.client, index, st.prayers.activePrayers);
    }));
    // The first side to end stops the other: a fight has one end.
    let over = false;
    const side = (s: Session, target: string, o: FightOptions) => fightPlayer(s, target, { ...o, stop: () => over || halt(), log: l => log(`[${s.name}] ${l}`) })
        .finally(() => { over = true; });
    const [ra, rb] = await Promise.all([side(a, b.name, optionsA), side(b, a.name, optionsB)]);
    ra.prayerLeft = a.sdk.getState()?.prayers.prayerPoints; rb.prayerLeft = b.sdk.getState()?.prayers.prayerPoints;
    unwatch(); for (const stop of uncount) stop(); trace?.();
    ra.rolls = rolls[0]; rb.rolls = rolls[1];
    ra.taken = lost[0]!; rb.taken = lost[1]!;
    return { ...sparScore(ra, rb), opening, ...(lead40 === undefined ? {} : { lead40 }), ...(startGap === undefined ? {} : { startGap }) };
}

// The pairs that get a teardown: the fight ended at the tick cap, so both accounts are alive.
export const needsSparTeardown = (result: Pick<SparResult, 'end'>): boolean => result.end === 'cap';

// A finished practice fight can leave the server's Attack action running. Retire each owned pair before logout.
export async function stopSparPair(sessions: readonly Session[]): Promise<{ ok: boolean; ticks: number; detail: string }> {
    const ended = new Set<Session>(), starts = new Map(sessions.map(s => [s, s.tick()])), sent = new Map<Session, number>();
    for (const s of sessions) void s.ended.then(() => { ended.add(s); });
    await Promise.resolve();
    const cancel = new AbortController(), timer = setTimeout(() => cancel.abort(), 4500);
    const result = (ok: boolean, detail = '') => ({ ok, ticks: Math.max(0, ...sessions.map(s => s.tick() - starts.get(s)!)), detail });
    try {
        for (let turn = 0; turn < 16 && !cancel.signal.aborted; turn++) {
            const active = sessions.filter(s => !ended.has(s));
            if (!active.length) return result(true);
            // Start on a fresh tick so the fight's last gear/prayer packets cannot consume the teardown's budget.
            await Promise.all(active.map(s => {
                const at = s.tick();
                return waitUntil(s, () => ended.has(s) || s.tick() > at, { timeoutTicks: 1, signal: cancel.signal });
            }));
            if (cancel.signal.aborted) break;
            let pending = false;
            for (const s of sessions) {
                if (ended.has(s)) continue;
                const state = s.sdk.getState(), at = sent.get(s), p = state?.player;
                // inCombat includes the last-hit window. Target release and the observed control prove cancellation.
                if (at !== undefined && s.tick() > at && state?.autoRetaliateEnabled === false && p?.combat.targetType === 'none') continue;
                pending = true;
                if (!p || at !== undefined && s.tick() - at < 2) continue;
                sent.set(s, s.tick());
                // controls:com_3 stops the native action and sets retaliation OFF. Request a standstill as well.
                void s.sdk.sendClickComponent(151).catch(() => {});
                void s.sdk.sendWalk(p.worldX, p.worldZ, false).catch(() => {});
            }
            if (!pending) return result(true);
        }
        return result(false, 'spar teardown target release or retaliation OFF not observed');
    } catch (error) {
        return result(false, 'spar teardown: ' + String(error));
    } finally {
        clearTimeout(timer);
        cancel.abort();
    }
}

// The result of several spars that ran at once, from the A sides: kills, deaths, the B sides that got away, and draws.
export function batchSummary(results: readonly SparResult[]) {
    let kills = 0;
    let deaths = 0;
    let escapes = 0;
    let fled = 0;
    let draws = 0;
    let scoreSum = 0;
    let maxTicks = 0;
    const scores: number[] = new Array(results.length);
    const nets: number[] = new Array(results.length);
    for (let i = 0; i < results.length; i++) {
        const r = results[i]!;
        if (r.winner === 'a' && r.end === 'kill') kills++;
        else if (r.winner === 'b' && r.end === 'kill') deaths++;
        else if (r.winner === 'b' && r.end === 'escape') escapes++;
        else if (r.winner === 'a' && r.end === 'escape') fled++;
        else if (r.winner === 'draw') draws++;
        scoreSum += r.score;
        if (r.ticks > maxTicks) maxTicks = r.ticks;
        scores[i] = r.score;
        nets[i] = netRate(r);
    }
    const mean = results.length ? Number((scoreSum / results.length).toFixed(1)) : 0;
    return { fights: results.length, kills, deaths, escapes, fled, draws, mean, ticks: maxTicks, scores, nets };
}
// Net damage of side A for each 100 ticks of a spar: what side B took less what side A took. It moves with every hit,
// so it separates two profiles in fewer fights than a count of kills.
export const netRate = (r: SparResult) => Number((((r.b.taken - r.a.taken) * 100) / Math.max(1, r.ticks)).toFixed(1));
// A spar seen from the other side: for a pair that fought with the two profiles on swapped sides.
export function flipped(r: SparResult): SparResult {
    return { ...r, winner: r.winner === 'a' ? 'b' : r.winner === 'b' ? 'a' : 'draw', score: r.score === 0 ? 0 : -r.score, ...(r.lead40 === undefined ? {} : { lead40: r.lead40 === 0 ? 0 : -r.lead40 }), a: r.b, b: r.a };
}

export async function runPkSparCli(
    argv: readonly string[],
    env: Record<string, string | undefined> = process.env,
): Promise<number> {
    const bootMs = Math.round(performance.now());
    const [botA, botB, capArg, ...more] = argv;
    if (!botA || !botB || more.length % 2) { console.log('RESULT fail usage: bun scripts/pk-spar.ts <bot a> <bot b> [CAP ticks] [<bot a> <bot b> ...]'); return 2; }
    const { openBot, finish } = await import('../../../core/src/bot');
    const cap = Number(env.SPAR_CAP ?? capArg ?? 900), nameA = env.SPAR_A ?? 'base', nameB = env.SPAR_B ?? 'base', scenarioName = env.SPAR_SCENARIO ?? 'open';
    const scenario = SCENARIOS[scenarioName];
    if (!scenario) { console.log(`RESULT fail pk-spar: unknown scenario "${scenarioName}"; known: ${Object.keys(SCENARIOS).join(', ')}`); return 2; }
    const kits = env.SPAR_KITS?.split(',').map(pair => pair.split(':'));
    const options = (profile: 'a' | 'b', pair: number, side: 0 | 1): FightOptions => {
        const kit = kits?.[pair % kits.length]?.[side];
        const base = { ...(kit ? kitOptions(kit) : {}), ...(side === 0 ? scenario.a : scenario.b) };
        const league = env.SPAR_B_PROFILES?.split(',');
        const name = profile === 'a' ? nameA : league?.[pair % league.length] ?? nameB;
        const seed = env.BENCH_SEED === undefined ? {} : { mixSeed: Number(env.BENCH_SEED) * 1000 + pair * 2 + side };
        // SPAR_OPTS_FROM=n: the pairs before n fight on their profiles alone. A filler pair that took a candidate's options
        // changed the shared engine's draws for every other pair (research/pvp-fight-loop.md finding 89).
        const extra = pair < Number(env.SPAR_OPTS_FROM ?? 0) ? undefined : profile === 'a' ? env.SPAR_A_OPTS : env.SPAR_B_OPTS;
        return { ...sparOptions(name, extra, kit ? kitSwitches(kit) : TRIBRID_KIT, cap, base), ...seed };
    };
    let halted: string | undefined;
    const onStop = async (_s: unknown, reason: string) => { if (reason !== 'died') halted ??= reason; };
    const t0 = Date.now();
    const names: [string, string][] = [[botA, botB]];
    for (let i = 0; i < more.length; i += 2) names.push([more[i]!, more[i + 1]!]);
    const procs = Math.min(names.length, Math.max(1, Number(env.SPAR_PROCS ?? 1)));
    if (procs > 1 && env.SPAR_CHILD !== '1') {
        const size = Math.ceil(names.length / procs), children: { out: Promise<string>; exited: Promise<number> }[] = [];
        const aioPvpScript = join(REPO_ROOT, 'scripts', 'aio-pvp.ts');
        for (let at = 0; at < names.length; at += size) {
            const chunk = names.slice(at, at + size).flat().flatMap((n, i) => (i === 2 ? [String(cap), n] : [n]));
            const child = Bun.spawn(['bun', aioPvpScript, chunk[0]!, 'spar', ...chunk.slice(1)],
                { env: { ...env, SPAR_CHILD: '1', SPAR_PAIR_OFFSET: String(at), SPAR_CAP: String(cap), STALL_TICKS: env.STALL_TICKS ?? String(cap + 300) }, stdout: 'pipe', stderr: 'inherit', windowsHide: true });
            children.push({ out: new Response(child.stdout).text(), exited: child.exited });
        }
        const outs = await Promise.all(children.map(c => c.out)), codes = await Promise.all(children.map(c => c.exited));
        const results: SparResult[] = [];
        for (const out of outs) for (const line of out.split(/\r?\n/)) {
            if (line.startsWith('SPAR {')) results.push(JSON.parse(line.slice(5)) as SparResult);
            if (line && !line.startsWith('RESULT ')) console.log(line);
            else if (line && env.SPAR_CHILD_RESULTS === '1') console.log(`CHILD ${line}`);
        }
        const s = batchSummary(results), ok = results.length === names.length && results.every(sparValid) && codes.every(code => code === 0);
        console.log(`SPAR_TIMING procs=${procs} wallMs=${Date.now() - t0} pairs=${results.length} ticks=${s.ticks}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} spar-batch fights=${s.fights} kills=${s.kills} deaths=${s.deaths} escapes=${s.escapes} fled=${s.fled} draws=${s.draws} mean=${s.mean} ticks=${s.ticks} a=${nameA} b=${nameB} `
            + `valid=${results.filter(sparValid).length} expected=${names.length} nets=${s.nets.join(',')} scores=${s.scores.join(',')}`);
        return ok ? 0 : 1;
    }
    const offset = Number(env.SPAR_PAIR_OFFSET ?? 0);
    const { tickWaits } = await import('../../../core/src/tick-stream');
    tickWaits.active++;
    const tFirst0 = Date.now();
    // SPAR_FIRST=b: side B of pair 0 logs in first, in place of side A (research/pvp-fight-loop.md finding 87).
    const firstB = env.SPAR_FIRST === 'b';
    const first = env.SPAR_LOGIN === 'b' ? null as unknown as Session : await openBot(firstB ? botB : botA, { onStop });
    const firstMs = Date.now() - tFirst0;
    const serial = env.SPAR_SERIAL_LOGIN === '1';
    let loginChain: Promise<unknown> = Promise.resolve();
    const inTurn = <T,>(f: () => Promise<T>): Promise<T> => { if (!serial) return f(); const run = loginChain.then(f); loginChain = run.catch(() => {}); return run; };
    const pairs: [Session, Session][] = await Promise.all(names.map(async ([x, y], i): Promise<[Session, Session]> => inTurn(async () => {
        const order = env.SPAR_LOGIN === 'b';
        const b0 = order ? await openBot(y, { onStop }) : null;
        const a = i === 0 && first && !firstB ? first : await openBot(x, { onStop });
        const b = b0 ?? (i === 0 && first && firstB ? first : await openBot(y, { onStop }));
        for (const s of [a, b]) (s.client as { setReachabilityEnabled?: (on: boolean) => void } | undefined)?.setReachabilityEnabled?.(false);
        if (env.SPAR_FULL_STATE !== '1') for (const s of [a, b]) {
            const collector = (s.client as { collector?: Record<string, unknown> } | undefined)?.collector;
            if (collector && typeof collector.collectNearbyLocs === 'function') { collector.collectNearbyLocs = () => []; collector.collectGroundItems = () => []; }
        }
        return [a, b];
    }))).finally(() => { tickWaits.active--; });
    if (serial && pairs.length) {
        const lastIn = pairs.at(-1)![env.SPAR_LOGIN === 'b' ? 0 : 1], startTick = Number(env.SPAR_START_TICK ?? 30);
        const all = pairs.flat();
        while (lastIn.tick() < startTick) if ((await Promise.all(all.map(x => nextTick(x)))).some(ok => !ok)) break;
        if (lastIn.tick() !== startTick) console.log(`SPAR start tick ${lastIn.tick()} is not ${startTick}: the logins took longer`);
    }
    const t1 = Date.now();
    const swap = env.SPAR_SWAP === '1';
    const results = await Promise.all(pairs.map(async ([a, b], j) => { const i = j + offset; const result = await (swap && (i >> 1) % 2
        ? flipped(await spar(a, b, options('b', i, 0), options('a', i, 1), undefined, () => halted !== undefined))
        : spar(a, b, options('a', i, 0), options('b', i, 1), undefined, () => halted !== undefined));
        if (needsSparTeardown(result)) {
            const stopped = await stopSparPair([a, b]);
            console.log('SPAR_STOP ' + JSON.stringify({ accounts: [a.name, b.name], ...stopped }));
            if (!stopped.ok) halted ??= 'spar teardown not observed';
        }
        return result;
    }));
    console.log(`SPAR_TIMING bootMs=${bootMs} firstLoginMs=${firstMs} loginMs=${t1 - t0} fightMs=${Date.now() - t1} pairs=${pairs.length} ticks=${Math.max(...results.map(r => r.ticks))}`);
    for (const r of results) console.log(`SPAR ${JSON.stringify({ scenario: scenarioName, profiles: { a: nameA, b: nameB }, ...r })}`);
    const ok = results.every(sparValid) && halted === undefined, sessions = pairs.flat(), r = results[0]!;
    if (results.length > 1) {
        const s = batchSummary(results);
        await finish(sessions, ok, `spar-batch fights=${s.fights} kills=${s.kills} deaths=${s.deaths} escapes=${s.escapes} fled=${s.fled} draws=${s.draws} mean=${s.mean} ticks=${s.ticks} a=${nameA} b=${nameB} `
            + `valid=${results.filter(sparValid).length} expected=${pairs.length} nets=${s.nets.join(',')} scores=${s.scores.join(',')}${halted ? ` halted=${halted}` : ''}`);
        return ok ? 0 : 1;
    }
    await finish(sessions, ok, `spar winner=${r.winner} score=${r.score} ticks=${r.ticks} end=${r.end} opening=${r.opening} gap=${r.startGap} a=${nameA} b=${nameB} `
        + `aOutcome=${r.a.outcome} bOutcome=${r.b.outcome} aTaken=${r.a.taken} bTaken=${r.b.taken} aEaten=${r.a.eaten} bEaten=${r.b.eaten} aSpecs=${r.a.specs} bSpecs=${r.b.specs}${halted ? ` halted=${halted}` : ''}`);
    return ok ? 0 : 1;
}
