// Melee XP per tick at a multiway spot, with or without a dwarf cannon.
// Usage: CANNON=1 bun scripts/measure/combat-melee.ts <bot> [ticks=300]
// Env: TARGET = NPC name regex (default ^white knight$), STYLE = combat style index (default 1, aggressive on a
// scimitar: Strength XP), RELOAD = ticks between cannon top-ups (default 30), CANNON=1 to set up the cannon first.
// Presets: combat_wk_40, combat_wk_70, combat_wk_90 (Falador castle courtyard, multiway, maps/multiway.csv "falador")
// and the *_cannon variants (%mcannon varp 0 = 11 complete, cannon parts 6/8/10/12, cannonballs 2).
//
// Code facts (rev 289, CODE-READ):
// - Melee XP: 4 x base per damage to the style skill, 1.33 x base to Hitpoints (combat.rs2:143-167). At 25x that is
//   100 style XP and 33.25 Hitpoints XP per damage point, so damage = style XP / 100.
// - Cannon: [timer,cannon_rotate] turns one of 8 directions per tick and fires at most once per tick
//   (cannon_fire.rs2:1-91), 2 Ranged XP per damage (line 119), so cannon damage = Ranged XP / 50. Holds 30 balls.
// - Eating and item-on-loc clear the NPC interaction (OpHeld/OpLocU), so the bot re-attacks on the next tick.
// Prints RATE lines per skill and a RESULT line with damage per tick and the share of ticks in combat.
// The wilderness spider run (presets cannon_spiders_*) adds: CAP = ticks when no argument gives them; PROTECT=1 keeps
// Protect from Melee on and drinks a prayer potion at 10 points; an antipoison goes down on "poisoned", at most once per
// 150 ticks; STOP_LEVEL ends the run at that Ranged level; each Ranged level and each 100 ticks print a SAMPLE line.
import { openBot, finish, countItems, sessionDied } from '../../packages/core/src/bot';
import { isOwnDamage } from '../../packages/core/src/combat-event-cursor';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { setupCannon } from '../../packages/workers/src/combat';
import { countWhere } from '../../packages/core/src/inventory-count';

const [bot, tArg] = process.argv.slice(2);
const CAP = Number(tArg ?? process.env.CAP ?? 300);
const TARGET = new RegExp(process.env.TARGET ?? '^white knight$', 'i');
const STYLE = Number(process.env.STYLE ?? 1);
const CANNON = process.env.CANNON === '1';
const RELOAD = Number(process.env.RELOAD ?? 30);
// Cannon policy: NEAR = fight only NPCs within NEAR tiles of the cannon centre (default 10); TOPUP_ADJ=1 = a timed top-up
// waits until the bot stands next to the cannon (Chebyshev <= 2 from the centre) or is between targets.
const NEAR = Number(process.env.NEAR ?? 10);
const TOPUP_ADJ = process.env.TOPUP_ADJ === '1';
const PROTECT = process.env.PROTECT === '1';
const STOP_LEVEL = Number(process.env.STOP_LEVEL ?? 100);
const PFM = 14; // protect_from_melee (sdk PRAYER_INDICES)
const FOOD = /^(lobster|swordfish|shark)$/i;
let stopped = '', measuring = false;
// Inside the measured window a stop ends the loop, so the cannon is picked up and the result is still reported as failed.
// In set-up and cleanup a stop or death fails the run at once.
const s = await openBot(bot!, { onStop: async (session, detail) => { if (measuring) stopped = detail; else await finish([session], false, detail); } }).catch(e => finish([], false, `login: ${String(e)}`));
try {
    await waitTicks(s, 3);
    const st = () => s.sdk.getState()!;
    const me = () => st().player!;
    console.log(`START ${me().worldX} ${me().worldZ} ${me().level}`);
    const inv = () => s.sdk.getInventory() ?? [];
    const slotOf = (re: RegExp) => inv().find((i: any) => re.test(i.name)) as any;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const maxHp = s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10;
    const life0 = (({ isDead, respawnCount, lifeId }: any = {}) => ({ isDead, respawnCount, lifeId }))(s.sdk.getState()?.player);
    const xp = (k: string) => s.sdk.getSkillXp(k) ?? 0;
    const cheb = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
    const msgs: string[] = [];
    const seenMsg = new Set<string>();
    s.onTick(() => {
        for (const m of (st().gameMessages ?? []) as any[]) {
            const k = `${m.observationId ?? ''}:${m.tick}:${m.text}`;
            if (seenMsg.has(k)) continue;
            seenMsg.add(k);
            msgs.push(m.text);
        }
    });
    const sawMsg = (re: RegExp, from: number) => msgs.slice(from).some(t => re.test(t));
    await s.direct({ type: 'setCombatStyle', style: STYLE, reason: 'SDK' });
    await waitTicks(s, 2);
    const cs = st().combatStyle;
    console.log(`NOTE style=${cs?.currentStyle} weapon=${cs?.weaponName} autoRetaliate=${st().autoRetaliateEnabled} hp=${hp()}/${maxHp}`);

    const pfmOn = () => !!st().prayers?.activePrayers?.[PFM];
    if (PROTECT && !pfmOn()) { await s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' }); await waitTicks(s, 1); }
    // ---- Cannon setup (outside the measured window) ----
    // Set-up, spiral search and the first load are scripts/cannon-fight.ts setupCannon.
    let cannon: { x: number; z: number; id: number } | null = null;
    let setupTicks = 0;
    if (CANNON) {
        const placed = await setupCannon(s, { avoidOld: true }).catch(e => finish([s], false, String(e)));
        cannon = { x: placed.x, z: placed.z, id: placed.id };
        setupTicks = placed.setupTicks;
        console.log(`NOTE cannon up at ${placed.x},${placed.z} id=${placed.id} setupTicks=${setupTicks} msgs=${msgs.slice(-4).join(' | ')}`);
    }

    // ---- Measured window ----
    const skills = ['Attack', 'Strength', 'Defence', 'Hitpoints', 'Ranged'];
    const x0: Record<string, number> = Object.fromEntries(skills.map(k => [k, xp(k)]));
    const arrows = () => countWhere((s.sdk.getEquipment() ?? []), (i: any) => /arrow/i.test(i.name)) + countItems(s, /arrow/i);
    const balls = () => countItems(s, /^cannonball$/i);
    const arrows0 = arrows(), food0 = countItems(s, FOOD);
    let balls0 = balls();
    const t0 = s.tick(), wall0 = Date.now();
    let inCombat = 0, attacks = 0, eats = 0, reloads = 0, refires = 0, kills = 0, idle = 0;
    let lastReload = t0, target = -1, ammoMsgAt = msgs.length, loadPending = -1, loadMsgAt = 0, needFire = false, firePending = -1;
    let dmgTaken = 0, lastStyleXp = xp('Hitpoints'), lastGain = -99, attackAt = -99;
    let hpMin = hp(), potions = 0, antis = 0, antiAt = -999, poisonAt = 0, lastLevel = 0, lastSample = t0;
    const sample = (now: number) => console.log(`SAMPLE t=${now - t0} lv=${s.sdk.getSkill('Ranged')?.baseLevel} ranged=${xp('Ranged') - x0.Ranged!} balls=${balls0 - balls()} arrows=${arrows0 - arrows()} food=${food0 - countItems(s, FOOD)} hp=${hp()} prayer=${s.sdk.getSkill('Prayer')?.level}`);
    const bad = new Map<number, number>();
    const seenHit = new Set<string>();
    measuring = true;
    await new Promise<void>(resolve => {
        const off = s.onTick(() => {
            const now = s.tick();
            hpMin = Math.min(hpMin, hp());
            const rl = s.sdk.getSkill('Ranged')?.baseLevel ?? 0;
            if (rl !== lastLevel || now - lastSample >= 100) { lastLevel = rl; lastSample = now; sample(now); }
            if (now - t0 >= CAP || hp() <= 0 || stopped || rl >= STOP_LEVEL) { off(); resolve(); return; }
            for (const e of (st().combatEvents ?? []) as any[]) {
                const k = `${e.observationId ?? ''}:${e.tick}:${e.type}:${e.sourceIndex}:${e.targetIndex}:${e.damage}`;
                if (seenHit.has(k)) continue;
                seenHit.add(k);
                if (isOwnDamage(e)) dmgTaken += e.damage;
                if (e.type === 'kill') kills++;
            }
            const p = me();
            const npcs = (st().nearbyNpcs ?? []) as any[];
            const cur = npcs.find(n => n.index === target);
            // Fighting = our target is alive and style XP came in within the last 10 ticks (or the attack is under 10 ticks old).
            const sx = xp('Hitpoints'); // own hits only: melee and bow give Hitpoints XP, the cannon gives none
            if (sx > lastStyleXp) { lastStyleXp = sx; lastGain = now; }
            const fighting = !!cur && (cur.hp ?? 1) > 0 && (now - lastGain < 10 || now - attackAt < 10);
            if (!fighting && cur && now - attackAt >= 10 && now - lastGain >= 10) bad.set(target, now + 60);
            if (fighting) inCombat++;
            // 1. Eat below 40% (or 12 under max for low HP).
            if (hp() <= Math.max(Math.floor(maxHp * 0.4), Math.min(maxHp - 12, 8))) {
                const f = slotOf(FOOD);
                if (f) { void s.direct({ type: 'useInventoryItem', slot: f.slot, optionIndex: 1, reason: 'SDK' }); eats++; target = -1; return; }
            }
            if (PROTECT) {
                const pray = s.sdk.getSkill('Prayer')?.level ?? 0;
                const pot = pray <= 10 ? slotOf(/^prayer potion/i) : undefined;
                if (pot) { void s.direct({ type: 'useInventoryItem', slot: pot.slot, optionIndex: 1, reason: 'SDK' }); potions++; target = -1; return; }
                if (pray > 0 && !pfmOn()) void s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' });
            }
            if (sawMsg(/poisoned/i, poisonAt)) {
                const a = now - antiAt >= 150 ? slotOf(/^antipoison/i) : undefined;
                if (a) { poisonAt = msgs.length; void s.direct({ type: 'useInventoryItem', slot: a.slot, optionIndex: 1, reason: 'SDK' }); antis++; antiAt = now; target = -1; return; }
            }
            // 2. Cannon (fixed handling): a load is pending until "You load the cannon" / "already full" or 8 ticks;
            //    no attack click in that time (an attack click replaces the walk to the cannon). After "out of ammo",
            //    Fire once the load lands.
            if (cannon) {
                if (loadPending >= 0) {
                    if (sawMsg(/load the cannon|already full/i, loadMsgAt) || now - loadPending >= 8) {
                        loadPending = -1;
                        if (needFire) { needFire = false; void s.direct({ type: 'interactLoc', x: cannon.x, z: cannon.z, locId: cannon.id, optionIndex: 1, reason: 'SDK' }); refires++; target = -1; firePending = now; return; }
                    } else return;
                }
                if (firePending >= 0 && now - firePending < 2) return;
                firePending = -1;
                const empty = sawMsg(/out of ammo/i, ammoMsgAt);
                const adj = cheb({ x: cannon.x + 1, z: cannon.z + 1 }, { x: p.worldX, z: p.worldZ }) <= 2;
                if (empty || (now - lastReload >= RELOAD && (!TOPUP_ADJ || adj || !fighting))) {
                    const balls = slotOf(/^cannonball$/i);
                    if (balls) {
                        if (empty) { needFire = true; ammoMsgAt = msgs.length; }
                        loadMsgAt = msgs.length; loadPending = now;
                        void s.direct({ type: 'useItemOnLoc', itemSlot: balls.slot, x: cannon.x, z: cannon.z, locId: cannon.id, reason: 'SDK' });
                        reloads++; lastReload = now; target = -1; return;
                    }
                }
            }
            if (fighting) return;
            // 3. Re-target: nearest live target (near the cannon when one is up). Multiway, so a knight already in
            //    combat with us is fine.
            const anchor = cannon ? { x: cannon.x + 1, z: cannon.z + 1 } : { x: p.worldX, z: p.worldZ };
            const cand = npcs
                .filter(n => TARGET.test(n.name) && (n.hp ?? 1) > 0 && !((bad.get(n.index) ?? 0) > now) && n.optionsWithIndex?.some((o: any) => /attack/i.test(o.text)) && cheb({ x: n.x, z: n.z }, anchor) <= (cannon ? NEAR : 20))
                .sort((a, b) => (a.reachable === false ? 1 : 0) - (b.reachable === false ? 1 : 0) || (b.targetIndex >= 0 ? 1 : 0) - (a.targetIndex >= 0 ? 1 : 0) || a.distance - b.distance)[0];
            if (!cand) {
                if (idle++ % 20 === 0) console.log('NOTE idle t=' + (now - t0) + ' at ' + p.worldX + ',' + p.worldZ + ' knights=' + npcs.filter(n => TARGET.test(n.name)).map(n => n.x + ',' + n.z + ':hp' + n.hp + ':r' + n.reachable + ':bad' + ((bad.get(n.index) ?? 0) > now)).join(' '));
                return;
            }
            const op = cand.optionsWithIndex.find((o: any) => /attack/i.test(o.text)).opIndex;
            void s.direct({ type: 'interactNpc', npcIndex: cand.index, optionIndex: op, reason: 'SDK' });
            target = cand.index; attacks++; attackAt = now;
        });
        void s.ended.then(() => { off(); resolve(); });
    });
    measuring = false;
    const ticks = s.tick() - t0;
    const died = sessionDied(life0, s.sdk.getState()?.player) || /died/.test(stopped);
    sample(s.tick());
    console.log(`SPIDERS ticks=${ticks} ranged=${xp('Ranged') - x0.Ranged!} balls=${balls0 - balls()} arrows=${arrows0 - arrows()} food=${food0 - countItems(s, FOOD)} potions=${potions} antis=${antis} hpMin=${hpMin} deaths=${died ? 1 : 0} kills=${kills} stop=${stopped || 'cap'} msPerTick=${((Date.now() - wall0) / Math.max(1, ticks)).toFixed(0)}`);
    if (died || stopped) await finish([s], false, `stopped ${stopped || 'died'} after ${ticks} ticks`);
    const g: Record<string, number> = Object.fromEntries(skills.map(k => [k, xp(k) - x0[k]!]));
    const ballsEnd = balls(), arrowsEnd = arrows(), foodEnd = countItems(s, FOOD);
    if (cannon) { await s.direct({ type: 'interactLoc', x: cannon.x, z: cannon.z, locId: cannon.id, optionIndex: 2, reason: 'SDK' }); await waitTicks(s, 6); }
    // Leave the NPCs before logout: a player hit in the last 10 s cannot log out, so walk away until no hit for 17 ticks.
    const startTile = { x: me().worldX, z: me().worldZ };
    for (const [dx, dz] of [[18, 0], [-18, 0], [0, 18], [0, -18], [12, 12], [-12, -12]]) {
        const w = await s.bot.walkTo(startTile.x + dx!, startTile.z + dz!, 2);
        if (w.success) break;
    }
    await waitUntil(s, () => { const lt = me().combat?.lastDamageTick ?? -1; return lt < 0 || s.tick() - lt >= 17; }, { timeoutTicks: 60 });
    for (const k of skills) if (g[k]) console.log(`RATE ${k.toLowerCase()} ${g[k]} ${ticks}`);
    const style = g.Attack! + g.Strength! + g.Defence!;
    const meleeDmg = style / 100, cannonDmg = g.Ranged! / 50;
    const lvl = (k: string) => s.sdk.getSkill(k)?.baseLevel;
    const rx = g.Ranged!, per1k = (n: number) => (rx > 0 ? (n * 1000 / rx).toFixed(2) : '-');
    const usedArrows = arrows0 - arrowsEnd, usedBalls = balls0 - ballsEnd, usedFood = food0 - foodEnd;
    await finish([s], style + rx > 0 && hp() > 0,
        `cannon=${CANNON} ticks=${ticks} styleXp=${style} styleXpPerTick=${(style / ticks).toFixed(1)} hpXp=${g.Hitpoints} hpXpPerTick=${(g.Hitpoints! / ticks).toFixed(1)} ` +
        `rangedXp=${g.Ranged} rangedXpPerTick=${(g.Ranged! / ticks).toFixed(1)} meleeDmgPerTick=${(meleeDmg / ticks).toFixed(3)} cannonDmgPerTick=${(cannonDmg / ticks).toFixed(3)} ` +
        `inCombat=${inCombat} inCombatShare=${(inCombat / ticks).toFixed(3)} attacks=${attacks} kills=${kills} idle=${idle} eats=${eats} food=${countItems(s, FOOD)} dmgTaken=${dmgTaken} ` +
        `arrowsUsed=${usedArrows} arrowsPer1kRanged=${per1k(usedArrows)} ballsUsed=${usedBalls} ballsPer1kRanged=${per1k(usedBalls)} foodUsed=${usedFood} near=${NEAR} topupAdj=${TOPUP_ADJ} reload=${RELOAD} reloads=${reloads} refires=${refires} setupTicks=${setupTicks} balls=${countItems(s, /^cannonball$/i)} hp=${hp()}/${maxHp} lv=${lvl('Attack')}/${lvl('Strength')}/${lvl('Defence')}/${lvl('Hitpoints')}/${lvl('Ranged')}`);
} catch (e) { await finish([s], false, String(e)); }
