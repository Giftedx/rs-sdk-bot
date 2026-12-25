// Haggis Overall 1-tick PvP relog Combat benchmark at Deserted Keep:
// Measures full ->99 runs with Vampire Slayer Attack 68 unlock, 1-Def high-CB tanks (1.100x/1.125x),
// Ultimate Strength + Incredible Reflexes, Rune 2h sword, and full Ranged tier upgrades.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { freemem } from 'node:os';
import { join } from 'node:path';
import { closeWithin, logoutSession, openBot } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { componentId } from '../../packages/core/src/logout';
import { PRACTICE_STARTUP_GB } from '../../packages/core/src/memory';
import { waitTicks } from '../../packages/core/src/ticks';
import { xpForLevel } from '../../packages/planner/src/curve';
import { createBot } from '../../packages/practice/src/bots';
import { level, tick, xp } from '../../packages/practice/src/floor-lib';
import { rsSdkRoot } from '../../packages/practice/src/paths';
import { applyPreset } from '../../packages/practice/src/presets';
import { runBotName } from '../../packages/practice/src/prove';
import { ISOLATED, pointBotAt, startIsolatedStack } from '../../packages/practice/src/rehearse';
import { playerSavePath } from '../../packages/practice/src/save-library';
import { configureSpecialistGuardEnv, setAutoRetaliate } from '../combat-quest-specialists';

type PvpCombatSkill = 'Attack' | 'Strength' | 'Defence' | 'Ranged';

const RANGED_ARMOUR_TIERS: readonly { slot: string; items: readonly { id: number; ranged: number; defence?: number }[] }[] = [
    { slot: 'hat', items: [{ id: 1169, ranged: 20 }, { id: 1167, ranged: 1 }] },
    { slot: 'feet', items: [{ id: 1061, ranged: 1 }] },
    { slot: 'front', items: [{ id: 1704, ranged: 1 }, { id: 1731, ranged: 1 }] },
    { slot: 'hands', items: [{ id: 2491, ranged: 70 }, { id: 2489, ranged: 60 }, { id: 2487, ranged: 50 }, { id: 1065, ranged: 40 }, { id: 1063, ranged: 1 }] },
    { slot: 'legs', items: [{ id: 2497, ranged: 70 }, { id: 2495, ranged: 60 }, { id: 2493, ranged: 50 }, { id: 1099, ranged: 40 }, { id: 1097, ranged: 20 }, { id: 1095, ranged: 1 }] },
    { slot: 'torso', items: [{ id: 2503, ranged: 70, defence: 40 }, { id: 2501, ranged: 60, defence: 40 }, { id: 2499, ranged: 50, defence: 40 }, { id: 1133, ranged: 20, defence: 20 }, { id: 1129, ranged: 1 }] },
];

function styleComponentFor(skill: PvpCombatSkill, weaponId: number): number | null {
    // %com_mode resets to 0 on every login (Attack Accurate on melee; Accurate +3 on bow).
    if (skill === 'Attack' || skill === 'Ranged') return null;
    if (weaponId === 1319) {
        return componentId(skill === 'Strength' ? 'combat_heavysword:heavy1' : 'combat_heavysword:heavy3');
    }
    return componentId(skill === 'Strength' ? 'combat_hacksword:hack1' : 'combat_hacksword:hack3');
}

const KEEP_SPOT = { x: 3153, z: 3923, level: 0 } as const;
const TANK_COUNT = 5;
const TANK_WAVES = 4; // 4 waves x 5 tanks x 28 mantas x 22 HP = 12,320 HP -> full ->99 with 0 tank banking

function ensurePackedGameAssets(): void {
    const engineDir = join(rsSdkRoot(), 'server', 'engine');
    const packed = join(engineDir, 'data', 'pack', 'server', 'script.dat');
    if (existsSync(packed)) return;
    const res = Bun.spawnSync(['bun', 'run', 'build'], { cwd: engineDir, stdio: ['inherit', 'inherit', 'inherit'], windowsHide: true });
    if (res.exitCode !== 0 || !existsSync(packed)) throw Error(`failed packing rs-sdk game assets (exit=${res.exitCode})`);
}

function readPlaytimeTicks(account: string): number {
    try {
        return readFileSync(playerSavePath(account)).readInt32BE(24);
    } catch {
        return 0;
    }
}

async function runCombatPhase(skill: PvpCombatSkill): Promise<{
    skill: PvpCombatSkill;
    playtimeTicks: number;
    swings: number;
    xpGained: number;
    xpPerTick: number;
    endLvl: number;
}> {
    const tag = skill.slice(0, 3).toLowerCase();
    const attackerName = runBotName(`hpc${tag}`, 1);
    const waveTankNames = Array.from({ length: TANK_WAVES }, (_, w) =>
        Array.from({ length: TANK_COUNT }, (_, i) => runBotName(`hpc${tag}`, 2 + w * TANK_COUNT + i)),
    );
    const allTankNames = waveTankNames.flat();
    const botsDir = join(rsSdkRoot(), 'bots');
    const allNames = [attackerName, ...allTankNames];
    const cleanup = () => {
        for (const n of allNames) {
            rmSync(join(botsDir, n), { recursive: true, force: true });
            rmSync(playerSavePath(n), { force: true });
        }
    };
    cleanup();

    const makeBot = async (name: string, preset: Parameters<typeof applyPreset>[1]) => {
        const created = await createBot(name);
        pointBotAt(created.envPath, ISOLATED.engine, ISOLATED.gateway, 'localhost');
        await applyPreset(name, { varps: { 29: 2, 31: 100, 159: 12, 173: 1 }, ...preset });
    };

    // Strength starts at Att 68, Str 1, HP 10, Pray 43 (CB 30) -> CB 80 tanks (1.100x) are attackable at Wildy 51 (30+51=81).
    // Attack 68->99 (with Str 99, CB 70+), Defence 1->99 (Att/Str 99, CB 90+), Ranged 1->99 (melee 99, CB 110+) hit CB 101 1-Def tanks (1.125x).
    const useCb80 = skill === 'Strength';
    const tankSkills: Record<string, number> = useCb80
        ? { Attack: 99, Strength: 60, Defence: 1, Hitpoints: 99, Prayer: 1, Ranged: 1, Magic: 1 }
        : { Attack: 99, Strength: 99, Defence: 1, Hitpoints: 99, Prayer: 52, Ranged: 99, Magic: 99 };

    const attackerSkills: Record<string, number> = skill === 'Strength'
        ? { Attack: 68, Strength: 1, Defence: 1, Hitpoints: 10, Prayer: 43 }
        : skill === 'Attack'
            ? { Attack: 68, Strength: 99, Defence: 1, Hitpoints: 60, Prayer: 43 }
            : skill === 'Defence'
                ? { Attack: 99, Strength: 99, Defence: 1, Hitpoints: 75, Prayer: 43 }
                : { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 43, Ranged: 1 };

    const attackerEquipment = skill === 'Ranged'
        ? [
            { id: 837, count: 1, slot: 3 },   // Crossbow (no Ranged lvl req; fires Barbed bolts +46 rangeStr from lvl 1)
            { id: 881, count: 5000, slot: 13 }, // Barbed bolts (+46 rangeStr)
            { id: 1704, count: 1, slot: 2 },   // Glory (+10 rangeAttack)
            { id: 1167, count: 1, slot: 0 },   // Leather cowl
            { id: 1129, count: 1, slot: 4 },   // Leather body
            { id: 1061, count: 1, slot: 10 },  // Leather boots
            { id: 1063, count: 1, slot: 9 },   // Leather vambs
            { id: 1095, count: 1, slot: 7 },   // Leather chaps
        ]
        : [
            { id: 1319, count: 1, slot: 3 },  // Rune 2h sword
            { id: 1725, count: 1, slot: 2 },  // Amulet of strength
            { id: 3105, count: 1, slot: 10 }, // Climbing boots
        ];

    const attackerInventory = skill === 'Ranged'
        ? [
            { id: 857, count: 1 }, // Yew shortbow (lvl 40)
            { id: 861, count: 1 }, // Magic shortbow (lvl 50)
            { id: 892, count: 5000 }, // Rune arrow (lvl 40, +49 rangeStr)
            { id: 1169, count: 1 }, // Coif (lvl 20)
            { id: 1133, count: 1 }, // Studded body (lvl 20)
            { id: 2581, count: 1 }, // Robin hood hat (lvl 40, +8 rangeAttack)
            { id: 2577, count: 1 }, // Ranger boots (lvl 40, +8 rangeAttack)
            { id: 1065, count: 1 }, { id: 2487, count: 1 }, { id: 2489, count: 1 }, { id: 2491, count: 1 },
            { id: 1099, count: 1 }, { id: 2493, count: 1 }, { id: 2495, count: 1 }, { id: 2497, count: 1 },
            { id: 2499, count: 1 }, { id: 2501, count: 1 }, { id: 2503, count: 1 },
        ]
        : [];

    try {
        for (const tn of allTankNames) {
            const idx = allTankNames.indexOf(tn);
            await makeBot(tn, {
                position: { x: KEEP_SPOT.x + (idx % 2 === 0 ? 1 : 0), z: KEEP_SPOT.z, level: 0 },
                skills: tankSkills,
                inventory: Array.from({ length: 28 }, () => ({ id: 391, count: 1 })), // Manta rays
            });
        }
        await makeBot(attackerName, {
            position: { ...KEEP_SPOT },
            skills: attackerSkills,
            equipment: attackerEquipment,
            inventory: attackerInventory,
        });

        let waveIdx = 0;
        let tanks: Session[] = [];
        const openWave = async (w: number) => {
            const opened: Session[] = [];
            for (const tn of waveTankNames[w]!) {
                const t = await openBot(tn, { onStop: async () => {}, onSessionEnd: async () => {} });
                await tick(t, 2);
                await setAutoRetaliate(t, false);
                opened.push(t);
            }
            return opened;
        };
        tanks = await openWave(waveIdx);
        let activeTankNames = waveTankNames[waveIdx]!;

        const pt0 = readPlaytimeTicks(attackerName);
        let intentionalRelog = false;
        const openAttacker = () => openBot(attackerName, {
            onStop: async () => {},
            onSessionEnd: async (_s, detail) => {
                if (!intentionalRelog) throw Error(`unexpected attacker session end: ${detail}`);
            },
        });

        const logoutCom = componentId('logout:try_logout');
        const ultStrCom = componentId('prayer:prayer_ultimatestrength');
        const incRefCom = componentId('prayer:prayer_incrediblereflexes');
        const targetXp = xpForLevel(99);

        let att = await openAttacker();
        await tick(att, 1);
        await setAutoRetaliate(att, false);
        const startXp = xp(att, skill);
        let swings = 0;
        const styleCom = skill === 'Ranged' ? null : styleComponentFor(skill, 1319);
        let lastCheckedGearLevel = 0;

        try {
            for (let iter = 0; iter < 2200 && (level(att, skill) < 99 || xp(att, skill) < targetXp); iter++) {
                const curLvl = level(att, skill);
                if (skill === 'Ranged' && curLvl !== lastCheckedGearLevel) {
                    const crossed = [20, 40, 50, 60, 70].some(req => curLvl >= req && lastCheckedGearLevel < req);
                    lastCheckedGearLevel = curLvl;
                    if (crossed) {
                        const invItems = att.sdk.getInventory();
                        const invIds = new Set(invItems.map(i => i.id));
                        const eqIds = new Set(att.sdk.getEquipment().map(i => i.id));
                        const held = new Set([...invIds, ...eqIds]);
                        const wantIds: number[] = [];
                        // 1->39: Crossbow (837) + Barbed bolts (881); 40->49: Yew shortbow (857) + Rune arrow (892); 50->99: MSB (861).
                        if (curLvl >= 50) {
                            if (!eqIds.has(861) && invIds.has(861)) wantIds.push(861);
                            if (!eqIds.has(892) && invIds.has(892)) wantIds.push(892);
                        } else if (curLvl >= 40) {
                            if (!eqIds.has(857) && invIds.has(857)) wantIds.push(857);
                            if (!eqIds.has(892) && invIds.has(892)) wantIds.push(892);
                        }
                        if (curLvl >= 40) {
                            if (!eqIds.has(2581) && invIds.has(2581)) wantIds.push(2581);
                            if (!eqIds.has(2577) && invIds.has(2577)) wantIds.push(2577);
                        } else if (curLvl >= 20 && !eqIds.has(1169) && invIds.has(1169)) {
                            wantIds.push(1169);
                        }
                        for (const group of RANGED_ARMOUR_TIERS) {
                            if (group.slot === 'hat' || group.slot === 'feet' || group.slot === 'front') continue;
                            const best = group.items.find(item => curLvl >= item.ranged && 99 >= (item.defence ?? 1) && held.has(item.id));
                            if (best && !eqIds.has(best.id) && invIds.has(best.id)) wantIds.push(best.id);
                        }
                        if (wantIds.length > 0) {
                            for (let k = 0; k < wantIds.length; k++) {
                                const it = invItems.find(i => i.id === wantIds[k]);
                                if (it) {
                                    const op = it.optionsWithIndex?.find(o => /wield|wear|equip/i.test(o.text))?.opIndex ?? 2;
                                    void att.direct({ type: 'useInventoryItem', slot: it.slot, optionIndex: op, reason: 'SDK' });
                                }
                                if ((k + 1) % 4 === 0 && k + 1 < wantIds.length) await waitTicks(att, 1);
                            }
                            await waitTicks(att, 1);
                        }
                    }
                }

                for (let w = 0; w < 4 && !(att.sdk.getState()?.nearbyPlayers ?? []).length; w++) {
                    await waitTicks(att, 1);
                }
                const nearby = att.sdk.getState()?.nearbyPlayers ?? [];
                const wantName = activeTankNames[iter % activeTankNames.length]!;
                const target = nearby.find((p: any) => (p.name ?? '').toLowerCase() === wantName.toLowerCase())
                    ?? nearby.find((p: any) => activeTankNames.some(tn => tn.toLowerCase() === (p.name ?? '').toLowerCase()))
                    ?? nearby[0];
                if (!target) break;

                intentionalRelog = true;
                if (skill !== 'Ranged') {
                    void att.direct({ type: 'clickComponent', componentId: ultStrCom, reason: 'SDK' });
                    // Attack has styleCom === null so it fits incRef within USER_EVENT.limit=5; Strength/Defence have 4 total events.
                    if (styleCom === null) {
                        void att.direct({ type: 'clickComponent', componentId: incRefCom, reason: 'SDK' });
                    }
                }
                if (styleCom !== null) {
                    void att.direct({ type: 'clickComponent', componentId: styleCom, reason: 'SDK' });
                }
                void att.direct({ type: 'interactPlayer', playerIndex: target.index, optionIndex: 2, reason: 'SDK' });
                void att.direct({ type: 'clickComponent', componentId: logoutCom, reason: 'SDK' });
                swings++;

                const endReason = await Promise.race([
                    att.ended.then(e => e.reason),
                    waitTicks(att, 3).then(() => 'timeout'),
                ]);
                if (endReason === 'timeout') {
                    await logoutSession(att).catch(() => {});
                } else if (endReason !== 'logged-out' && endReason !== 'disconnected') {
                    throw Error(`unexpected relog end (${skill}): ${endReason}`);
                }
                await closeWithin([att], 5000).catch(() => {});
                intentionalRelog = false;

                let needWaveSwap = false;
                for (const tk of tanks) {
                    const hp = tk.sdk.getSkill('Hitpoints')?.level ?? 99;
                    const food = tk.sdk.getInventory().find(i => i.id === 391);
                    if (hp < 75 && food) {
                        void tk.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
                    }
                    if (tk.sdk.getInventory().filter(i => i.id === 391).length <= 3) needWaveSwap = true;
                }
                if (needWaveSwap && waveIdx + 1 < TANK_WAVES) {
                    await Promise.all(tanks.map(t => logoutSession(t).catch(() => {})));
                    await closeWithin(tanks, 3000).catch(() => {});
                    waveIdx++;
                    tanks = await openWave(waveIdx);
                    activeTankNames = waveTankNames[waveIdx]!;
                }
                att = await openAttacker();
            }

            const xpGained = xp(att, skill) - startXp;
            const endLvl = level(att, skill);
            intentionalRelog = true;
            await Promise.all([att, ...tanks].map(s => logoutSession(s).catch(() => {})));
            await closeWithin([att, ...tanks], 3000).catch(() => {});
            const playtimeTicks = Math.max(1, readPlaytimeTicks(attackerName) - pt0);
            const xpPerTick = xpGained / playtimeTicks;
            return { skill, playtimeTicks, swings, xpGained, xpPerTick, endLvl };
        } finally {
            intentionalRelog = true;
            await closeWithin([att, ...tanks], 3000).catch(() => {});
        }
    } finally {
        cleanup();
    }
}

async function main(): Promise<void> {
    const freeGiB = freemem() / 2 ** 30;
    if (freeGiB < PRACTICE_STARTUP_GB) {
        throw Error(`haggis-stage-pvp-combat needs ${PRACTICE_STARTUP_GB} GiB free (currently ${freeGiB.toFixed(1)} GiB)`);
    }
    ensurePackedGameAssets();
    process.env.SIM_LOCKSTEP = '1';
    configureSpecialistGuardEnv();
    process.env.DEMO_OK = '';

    const arg = process.argv.slice(2).find(a => !a.startsWith('-')) ?? 'Strength,Attack,Defence,Ranged';
    const wanted = arg.split(',').map(s => s.trim()).filter(Boolean) as PvpCombatSkill[];

    const stack = await startIsolatedStack();
    try {
        const parts: string[] = [];
        for (const sk of wanted) {
            const res = await runCombatPhase(sk);
            const seg = `${res.skill.toLowerCase()}=${res.playtimeTicks}t(swings=${res.swings},xp=${res.xpGained},rate=${res.xpPerTick.toFixed(1)},lvl=${res.endLvl})`;
            console.log(`PHASE pvp-combat ${seg}`);
            parts.push(seg);
        }
        console.log(`STAGE_PVP_COMBAT ${parts.join(' ')}`);
    } finally {
        await stack.stop().catch(() => {});
    }
}

if (import.meta.main) {
    main().catch(err => {
        console.log(`STAGE_PVP_COMBAT fail ${err instanceof Error ? err.stack || err.message : String(err)}`);
        process.exit(1);
    });
}
