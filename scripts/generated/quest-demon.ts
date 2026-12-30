// Demon Slayer from preset quest_demon (Gypsy Aris's tent, Varrock; every skill 99; 25 bones, 1 coin, a law and a fire
// rune, staff of air wielded). Reward: 3 QP, Silverlight (quest_demon/scripts/demon_slayer.rs2:3-7).
// Varp %demonstart (222): 0 -> 1 Aris (gypsy.rs2:159-232), 2 Sir Prysin (sir_prysin.rs2:119-123), 3 Traiborn's
// bones talk (traiborn.rs2:130-147), +1 a bone to 28 (:22-32), 29 Silverlight (sir_prysin.rs2:64-76), then Delrith
// weakened and the incantation Carlem Aber Camerinthum Purchai Gabindo (option 4, delrith.rs2:15-35) queues completion.
// The keys and Silverlight are untradeable (quest_demon/configs/demon.obj).
// A started journal runs this script again (packages/workers/src/quest/resume.ts demonJournalStage) with
// DEMON_FROM=<stage>: from 1 Sir Prysin, in the key hunt each key step that no held key covers, at 29 Delrith.
// Benches: extra:sweep-demon-resume-*.
import { openQuest } from './quest-lib';
import { magicKit } from '../../packages/core/src/gather';
import { canSessionLootGroundItem } from '../../packages/core/src/loot';
import { walkFromBank } from '../../packages/core/src/bank-trip';
import { componentId } from '../../packages/core/src/logout';
import { closeBankChecked, depositAllExcept, openBankChecked, prepHandle, TRAIBORN_KEY_POST_ADD_DELAY_TICKS, withdrawIdsChecked } from '../../packages/workers/src/quest/prep-utils';

const ARIS = { x: 3203, z: 3424 };
const PRYSIN = { x: 3204, z: 3473 };
const ROVIN = { x: 3204, z: 3496 };                        // level 2
const TRAIBORN = { x: 3112, z: 3162 };                     // level 1
const DELRITH = { x: 3229, z: 3369 };
const DRAIN = { id: 2843, x: 3225, z: 3495 };              // questdrain, maps/m50_54.jm2
const SINK = { id: 874, x: 3224, z: 3494 };                // sink2 in the palace kitchen
const KEY3_AT = { x: 3225, z: 9897 };                      // obj_add 0_50_154_25_41 (demon_slayer.rs2:44)
const ITEM = { coin: 995, bones: 526, bucket: 1925, water: 1929, key1: 2399, key2: 2400, key3: 2401, silverlight: 2402 };

const q = await openQuest({ cap: 3000, burst: true, lumbridgeOk: true });
const delrithGuard: { current: { release(): void } | null } = { current: null };
const FROM = q.stageFrom('DEMON_FROM');
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const lv = () => q.lvl();
    const z = () => q.pos()?.worldZ ?? 0;
    const ground = (id: number): any => (q.st()?.groundItems ?? []).filter((g: any) => g.id === id).sort((a: any, b: any) => q.cheb(a.x, a.z) - q.cheb(b.x, b.z))[0];
    const pickup = (label: string, id: number, ticks = 15, tries = 4) => q.step(label, () => { const g = ground(id); return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }) : q.waitTicks(1); }, () => q.has(id), ticks, tries);
    const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e.id === id);
    const stairs = (x: number, zz: number, re: RegExp) => () => q.findLoc(l => Math.abs(l.x - x) <= 1 && Math.abs(l.z - zz) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => re.test(o.text)));

    // 1. Aris: 1 coin for the fortune; "Who's Delrith?", "Okay, where is he?" sets 1; the incantation (gypsy.rs2:150-246).
    if (FROM < 1) {
        await q.talk('aris', /^gypsy$/i, [/^ok, here you go/i, /very interesting/i, /who's delrith/i, /okay, where is he/i, /what is the magical incantation/i, /okay, thanks/i],
            () => q.sawText(/rituals to summon delrith/i), ARIS, 120);
        q.milestone(1);
    }

    // 2. Sir Prysin in the south-west room of the palace: the 3 keys (sir_prysin.rs2:17-123) set 2.
    if (FROM < 2) {
        await q.walk('to prysin', [{ x: 3211, z: 3460, tol: 2 }, { x: 3207, z: 3472, tol: 1 }]);
        await q.openDoor('prysin door', 3206, 3472);
        await q.talk('prysin 1', /^sir prysin$/i, [/gypsy aris said/i, /i need to find silverlight/i, /he's back/i, /so give me the keys/i, /where can i find captain rovin/i, /better go key hunting/i],
            () => q.sawText(/gave the other to the wizard traiborn/i), PRYSIN, 80);
        q.milestone(2);
        await q.openDoor('prysin door out', 3206, 3472);
    }

    // 3. Traiborn on level 1 of the Wizards' Tower: the key talk sets 3, then the 25 bones (one per p_delay) give key 1.
    // A resume does each key step whose key it does not hold.
    if (FROM < 29 && !q.has(ITEM.key1)) {
        // Use Lumbridge Teleport before the Wizards' Tower walk whenever spare runes remain after reserving Varrock Teleport.
        const hasAir = worn(1381) || q.cnt(556) >= 6;
        if (q.cnt(563) >= 2 && q.cnt(557) >= 1 && q.cnt(554) >= 1 && hasAir && (q.s.sdk.getSkill('Magic')?.level ?? 1) >= 31) {
            await q.teleport('lumbridge teleport', 'magic:lumbridge_teleport', 3221, 3218);
        }
        // The sweep leaves the bones in the bank when the runes of both teleports are in the pack (sweep-plan.ts demonBankBoneNeeds).
        const bonesDue = 25, banked = (q.s.bankView?.() ?? []).reduce((n, i) => n + (i.id === ITEM.bones ? i.count : 0), 0);
        if (q.cnt(ITEM.bones) < bonesDue && banked > 0) {
            const from = q.T(), pack = bonesDue - banked;
            for (let t = 0, last = -9; t < 160 && q.cnt(ITEM.bones) < pack; t++) {
                const drop = (q.st()?.groundItems ?? []).find((i: any) => i.id === ITEM.bones && i.distance <= 12 && canSessionLootGroundItem(q.s, i));
                const men = (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^(man|woman)$/i.test(n.name) && n.distance <= 15 && n.reachable !== false && (n.hp ?? 1) > 0);
                const self = (q.pos() as any)?.combat, mine = men.find((n: any) => self?.inCombat && n.index === self.targetIndex);
                const free = men.filter((n: any) => !n.inCombat).sort((a: any, b: any) => a.distance - b.distance)[0];
                if (q.T() - last >= 4) {
                    if (drop) { last = q.T(); await q.s.direct({ type: 'pickupItem', x: drop.x, z: drop.z, itemId: drop.id, reason: 'SDK' }); }
                    else if (mine ?? free) { last = q.T(); await q.attackNpc(mine ?? free, { keepTarget: true }); }
                }
                await q.waitTicks(1);
            }
            console.log(`DEMON_BONES ${JSON.stringify({ due: bonesDue, banked, held: q.cnt(ITEM.bones), ticks: q.T() - from })}`);
            const bank = prepHandle(q);
            await openBankChecked(bank, 'bones for Traiborn', { x: 3092, z: 3243, level: 0 });
            // 25 bones and the rune stacks of the Varrock Teleport fill the 28 slots.
            await depositAllExcept(bank, new Set([ITEM.bones, 563, 554, 556]));
            for (let i = 0; i < 2 && q.cnt(ITEM.bones) < bonesDue; i++) await withdrawIdsChecked(bank, [{ id: ITEM.bones, amount: bonesDue - q.cnt(ITEM.bones) }]);
            if (q.cnt(ITEM.bones) < bonesDue) await q.fail(`bones for Traiborn: ${q.cnt(ITEM.bones)} of ${bonesDue}`);
        }
        // The tower doors are named by tile: the SDK walker took the bot round the outside of the west wall (trial 1).
        await walkFromBank(q.s, () => q.walk('to wizards tower', [{ x: 3109, z: 3168, tol: 1 }]));
        await q.openDoor('tower door', 3109, 3166);
        await q.dash('tower hall', 3108, 3164, 1);
        await q.openDoor('stair room door', 3107, 3162);
        await q.dash('tower stairs', 3105, 3161, 1);
        await q.climb('tower stairs up', stairs(3103, 3159, /climb-up/i), /climb-up/i, () => lv() === 1);
        await q.openDoor('traiborn door', 3109, 3162);
        // From 3 to 27 Traiborn takes bones at once ("Give 'em here then"); at 28 with his key lost he resets to 3
        // (traiborn.rs2:1-30, 77-80).
        await q.talk('traiborn 1', /^traiborn$/i, [/key given to you by sir prysin/i, /got any keys knocking around/i, /get the bones for you/i],
            () => q.sawText(/when i've got some bones|give 'em here|collect another 25 sets of bones/i), TRAIBORN, 80);
        q.milestone(3);
        // Each bone closes the dialog for a p_delay(1) (traiborn.rs2:22-32), so the talk stops at "Give 'em here" and the
        // bot only clicks through the incantation pages until the key arrives (trial 2 re-clicked Traiborn in the delays).
        if (!q.sawText(/give 'em here/i)) await q.talk('traiborn bones', /^traiborn$/i, [], () => q.sawText(/give 'em here/i), TRAIBORN, 20, true);
        await q.converse([], () => q.has(ITEM.key1), 150);
        if (!q.has(ITEM.key1)) await q.fail('no key 1');
        // traiborn.rs2:209-211 runs p_delay(2) (3t) after inv_add(silverlight_key_1) before ~chatplayer opens.
        await q.waitUntil(() => q.dialogOpen(), TRAIBORN_KEY_POST_ADD_DELAY_TICKS);
        q.milestone(28);

        // 4. Varrock Teleport (staff of air); Captain Rovin on level 2 of the palace (captain_rovin.rs2:27-45) gives key 2.
        // The 25 bones left the runes in the bank. Draynor bank is 102 tiles from the tower and Varrock 340.
        if (!q.canCast('magic:varrock_teleport') && (q.s.sdk.getSkill('Magic')?.level ?? 1) >= 25) {
            const banked = (id: number) => (q.s.bankView?.() ?? []).reduce((n, i) => n + (i.id === id ? i.count : 0), 0);
            const short = [{ id: 563, amount: 1 }, { id: 554, amount: 1 }, { id: 556, amount: 3 }].map(r => ({ id: r.id, amount: r.amount - q.cnt(r.id) })).filter(r => r.amount > 0);
            if (short.every(r => banked(r.id) >= r.amount)) {
                const bank = prepHandle(q);
                await openBankChecked(bank, 'varrock teleport runes', { x: 3092, z: 3243, level: 0 });
                await withdrawIdsChecked(bank, short);
                await closeBankChecked(bank);
            }
        }
        await q.teleport('varrock teleport', 'magic:varrock_teleport', 3212, 3424);
    }
    if (FROM < 29 && !q.has(ITEM.key2)) {
        await q.walk('to west stairs', [{ x: 3211, z: 3460, tol: 2 }, { x: 3203, z: 3495, tol: 1 }]);
        await q.climb('west stairs 1', stairs(3202, 3497, /climb-up/i), /climb-up/i, () => lv() === 1);
        await q.climb('west stairs 2', stairs(3202, 3497, /climb-up/i), /climb-up/i, () => lv() === 2);
        // captain_rovin.rs2:41-45: if_close(); p_delay(2); precedes inv_add(silverlight_key_2, 1).
        await q.talk('rovin', /^captain rovin$/i, [/yes,? i know,? but this is important/i, /demon who wants to invade/i], () => q.has(ITEM.key2), ROVIN, 80, false, undefined, undefined,
            () => q.sawText(/yes you are right\. here you go/i) && !q.has(ITEM.key2));
        q.milestone('key2');
        await q.climb('west stairs down 2', stairs(3202, 3497, /climb-down/i), /climb-down/i, () => lv() === 1);
        await q.climb('west stairs down 1', stairs(3202, 3497, /climb-down/i), /climb-down/i, () => lv() === 0);
    }

    // 5. The bucket on level 1 above the kitchen (east stairs), filled at the kitchen sink and poured down the drain:
    // key 3 drops in the sewer (demon_slayer.rs2:31-47).
    if (FROM < 29 && !q.has(ITEM.key3)) {
        // The east stairs stand in the kitchen (walls x 3217 / 3225, maps/m50_54.jm2); its door 3223,3491 opens from the hall.
        await q.walk('to kitchen door', [{ x: 3223, z: 3490, tol: 0 }]);
        await q.openDoor('kitchen door', 3223, 3491);
        await q.dash('to east stairs', 3220, 3495, 1);
        await q.climb('east stairs up', stairs(3218, 3496, /climb-up/i), /climb-up/i, () => lv() === 1);
        await q.openDoor('bucket room door', 3221, 3496);      // loc_1530, level 1 (trial 4: "I can't reach that!")
        await q.waitUntil(() => !!ground(ITEM.bucket), 100);
        await pickup('bucket', ITEM.bucket);
        await q.openDoor('bucket room door out', 3221, 3496);
        await q.climb('east stairs down', stairs(3219, 3496, /climb-down/i), /climb-down/i, () => lv() === 0);
        await q.dash('to sink', 3223, 3494, 1);
        await q.openDoor('sink door', 3224, 3493);
        await q.step('fill bucket', () => q.useOnLoc(ITEM.bucket, q.locAt(SINK.x, SINK.z) ?? SINK), () => q.has(ITEM.water), 10, 4);
        await q.step('pour drain', () => q.useOnLoc(ITEM.water, q.locAt(DRAIN.x, DRAIN.z) ?? DRAIN), () => !q.has(ITEM.water), 10, 4);
        q.milestone('drain');

        // 6. The manhole east of the palace (3237,3458; manholes.rs2:1-10 opens it, then a jump of +6400 z); key 3 at
        // 3225,9897; out by the ladder 3237,9858. The ladder 3230,3504 north-east of the palace stands inside a walled ruin
        // that the bot could not reach (trial 5).
        const MANHOLE = { x: 3237, z: 3458 };
        await q.walk('to manhole', [{ x: MANHOLE.x, z: MANHOLE.z + 1, tol: 1 }]);
        const manholeOpen = () => !!q.findLoc(l => l.x === MANHOLE.x && l.z === MANHOLE.z && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text)));
        await q.step('open manhole', () => q.opLoc(q.locAt(MANHOLE.x, MANHOLE.z) ?? { id: 881, ...MANHOLE }, 1), () => manholeOpen() || z() > 9000, 8, 4);
        await q.climb('sewer down', stairs(MANHOLE.x, MANHOLE.z, /climb-down/i), /climb-down/i, () => z() > 9000);
        await q.walk('to key 3', [{ x: KEY3_AT.x, z: KEY3_AT.z, tol: 1 }]);
        await pickup('key 3', ITEM.key3, 15, 5);
        q.milestone('key3');
        await q.walk('to sewer ladder up', [{ x: 3237, z: 9859, tol: 1 }]);
        await q.climb('sewer up', stairs(3237, 9858, /climb-up/i), /climb-up/i, () => z() < 9000);
    }

    // 7. Sir Prysin takes the 3 keys and gives Silverlight (29); wield it.
    // At 29 he gives another to an account that lost it (sir_prysin.rs2 demon_slayer_need_to_kill). Bench extra:sweep-demon-resume-29-lost.
    if (FROM < 29 || (!q.has(ITEM.silverlight) && !worn(ITEM.silverlight))) {
        if (FROM >= 29) console.log('DEMON_SILVERLIGHT_AGAIN');
        await q.walk('to prysin 2', [{ x: 3211, z: 3460, tol: 2 }, { x: 3207, z: 3472, tol: 1 }]);
        await q.openDoor('prysin door 2', 3206, 3472);
        await q.talk('prysin 2', /^sir prysin$/i, [/i'm afraid i've lost silverlight/i], () => q.has(ITEM.silverlight), PRYSIN, 60);
        q.milestone(29);
        await q.openDoor('prysin door out 2', 3206, 3472);
    }
    if (!worn(ITEM.silverlight)) await q.step('wield silverlight', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.silverlight)!, optionIndex: 2, reason: 'SDK' }), () => worn(ITEM.silverlight), 3, 3);

    // 8. Delrith in the stone circle south of Varrock: at 0 HP he weakens (delrith.rs2:4-15) and the incantation
    // choice opens; option 4 sends him back and queues the completion.
    // An account whose Magic tops its Attack casts its strongest strike from the pack's runes, with no staff, which would
    // take Silverlight's slot: magic kills Delrith only while Silverlight is worn (delrith.rs2:1). Aubury's rune shop is
    // on the way to the circle; the pack is full of bones until Traiborn, so the runes are bought here: Fire Strike for
    // CASTS casts (Magic 13; max hit 8 against Delrith's 7 hitpoints, quest_demon/configs/demon.npc).
    // It casts from 3239,3369, east of the circle: the dark wizards spawn at x 3223-3232 and wander 3 tiles, so they
    // hunt (huntrange 5 and 3) little farther east than x 3238 (knowledge/npcs.json, all.npc).
    const level = (skill: string) => q.s.sdk.getSkill(skill)?.baseLevel ?? 1;
    // Melee max hit with no strength bonus (floor(0.5 + (Strength + 8) * 64 / 640)): 1 at Strength 1, where a strict
    // account's bare-handed chickens leave it, against Fire Strike's 8. A 99 kit account stays on melee (11).
    const meleeMax = Math.floor(0.5 + (level('Strength') + 8) * 64 / 640);
    const strike = () => {
        if (meleeMax >= 8) return null;
        const runes = q.inv().filter((i: any) => i.id >= 554 && i.id <= 566).map((i: any) => ({ id: i.id, count: i.count }));
        return magicKit(runes, level('Magic'), 1);
    };
    const CASTS = 14, FIRE_STRIKE = [{ id: 554, per: 3, name: /^fire rune$/i }, { id: 556, per: 2, name: /^air rune$/i }, { id: 558, per: 1, name: /^mind rune$/i }];
    if (meleeMax < 8 && level('Magic') >= 13 && !strike() && q.cnt(ITEM.coin) > 0) {
        await q.walk('to aubury', [{ x: 3211, z: 3420, tol: 3 }, { x: 3253, z: 3401, tol: 2 }]);
        const shop = await q.s.bot.openShop(/^aubury$/i);
        if (!shop.success) console.log(`WARN aubury shop ${shop.message}`);
        for (const r of FIRE_STRIKE) {
            const short = r.per * CASTS - q.cnt(r.id);
            if (shop.success && short > 0) await q.s.bot.buyFromShop(r.name, short);
        }
        await q.s.bot.closeShop();
        console.log(`DEMON_RUNES ${JSON.stringify(Object.fromEntries(FIRE_STRIKE.map(r => [r.id, q.cnt(r.id)])))} coins=${q.cnt(ITEM.coin)}`);
    }
    const caster = !!strike();
    console.log(`DEMON_FIGHT ${JSON.stringify({ selfSlot: (q.s.client as any)?.selfSlot, magic: level('Magic'), attack: level('Attack'), meleeMax, coins: q.cnt(ITEM.coin), caster, prayer: q.st()?.prayers?.prayerPoints })}`);
    await q.walk('to delrith', caster ? [{ x: 3211, z: 3420, tol: 3 }, { x: 3244, z: 3392, tol: 3 }, { x: 3239, z: 3369, tol: 0 }] : [{ x: 3211, z: 3420, tol: 3 }, { x: DELRITH.x, z: DELRITH.z + 4, tol: 2 }]);
    let castAt = -Infinity;
    const attack = (n: any) => {
        const kit = strike();
        if (!kit) return q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
        if (q.T() - castAt < 5) return;
        castAt = q.T();
        return q.s.direct({ type: 'spellOnNpc', npcIndex: n.index, spellComponent: componentId(kit.component), reason: 'SDK' });
    };
    // The dark wizards beside the circle (levels 7 and 20) attack an account below twice their level; in single-way
    // combat Delrith then answers "I'm already under attack!" (a strict account at combat 3 spent the whole loop so).
    // The account fights back whoever targets it (an NPC's target is 32768 + the player's slot) under Protect from Magic
    // (prayer 12, Prayer 37), then turns to Delrith. While Delrith fights it, it prays Protect from Melee (prayer 14,
    // Prayer 43; skill_prayer/configs/prayers.dbrow): a caster whose strikes missed fell to its hitpoint floor under
    // Delrith's crush hits (hosted run 47439578264, seed 9). Turning one protection on turns the other off.
    const PROTECT = { magic: 12, melee: 14 } as const, PRAYER_LEVEL = { magic: 37, melee: 43 } as const;
    const protect = async (which: keyof typeof PROTECT | null) => {
        if (q.prayerGuardOn()) {
            const wantDelrith = which === 'melee' && (q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1) >= PRAYER_LEVEL.melee;
            if (wantDelrith && !delrithGuard.current) delrithGuard.current = q.protectPrayer(PROTECT.melee);
            else if (!wantDelrith && delrithGuard.current) { delrithGuard.current.release(); delrithGuard.current = null; }
            return;
        }
        const p = q.st()?.prayers, on = (k: keyof typeof PROTECT) => !!p?.activePrayers?.[PROTECT[k]];
        if (which && (q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1) >= PRAYER_LEVEL[which] && (p?.prayerPoints ?? 0) > 0) {
            if (!on(which)) await q.s.direct({ type: 'togglePrayer', prayerIndex: PROTECT[which], reason: 'SDK' });
            return;
        }
        for (const k of ['magic', 'melee'] as const) if (on(k)) await q.s.direct({ type: 'togglePrayer', prayerIndex: PROTECT[k], reason: 'SDK' });
    };
    // This account's slot, not any player's: another player's fight with a wizard must not divert the quest.
    // The client's own slot (selfSlot 1 against a wizard target of 32769 at hosted run 47454201626); with none, any player.
    const targetsMe = (n: any) => {
        const self = (q.s.client as any)?.selfSlot;
        return typeof self === 'number' && self >= 0 ? n.targetIndex === 32768 + self : n.targetIndex >= 32768;
    };
    const foe = () => (q.st()?.nearbyNpcs ?? []).find((n: any) => !/^delrith$/i.test(n.name ?? '') && targetsMe(n) && n.distance <= 8
        && n.reachable !== false && (n.optionsWithIndex ?? []).some((o: any) => /attack/i.test(o.text)));
    let refused = q.msgCount(/already under attack/i);
    for (let t = 0; t < 400 && !questDone; t++) {
        await q.guard('delrith');
        const d: any = q.s.sdk.getDialog();
        if (d?.isOpen && !d.isWaiting) {
            const opt = (d.options ?? []).find((o: any) => /carlem aber camerinthum purchai gabindo/i.test(o.text));
            void q.s.sdk.sendClickDialog(opt ? opt.index : 0);
        } else if (!d?.isOpen) {
            const f = foe();
            // Refused with no attacker in view: a wizard hit the account and turned away while the cast's walk to a line
            // of sight led it into the circle (3227,3372 at hosted run 47453737392, seed 7). It steps back east and waits
            // out the combat before the next cast.
            if (!f && caster && q.msgCount(/already under attack/i) > refused) {
                console.log(`DEMON_STEP_BACK ${JSON.stringify({ at: [q.pos()?.worldX, z()], t: q.T() })}`);
                await q.walk('delrith step back', [{ x: 3239, z: 3369, tol: 1 }]);
                await q.waitUntil(() => !q.st()?.player?.combat?.inCombat, 12);
                refused = q.msgCount(/already under attack/i);
                continue;
            }
            // A caster shoots Delrith first: once Delrith fights it, single-way combat keeps the wizards off. It turns on a
            // wizard only after the server refuses Delrith ("I'm already under attack!"). A cast does not repeat on its
            // own: the caster asks every tick and attack() keeps the five-tick cast rate.
            if (!f) refused = q.msgCount(/already under attack/i);
            if (f && (!caster || q.msgCount(/already under attack/i) > refused)) {
                await protect('magic');
                if (caster || q.st()?.player?.combat?.targetIndex !== f.index) await attack(f);
            } else {
                const n = q.npc(/^delrith$/i);
                await protect(f ? 'magic' : n && targetsMe(n) && n.distance <= 2 ? 'melee' : null);
                if (n && (caster || t % 4 === 0)) await attack(n);
            }
        }
        await q.waitTicks(1);
    }
    await protect(null);
    q.milestone(100);
    off();
    await q.end(questDone, 'qp=3');
} catch (e) { await q.fail(String(e)); } finally { delrithGuard.current?.release(); }
