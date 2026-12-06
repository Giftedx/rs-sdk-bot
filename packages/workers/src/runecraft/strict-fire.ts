// Strict self-mined Fire Altar Runecraft loop: Distentor (Magic 66+) or Aubury essence -> Air (1..14) -> Fire (14..target).
import { accountOf as defaultAccountOf, getWorld as defaultGetWorld, sessionDied } from '../../../core/src/bot';
import { depositObserved } from '../../../core/src/deposit';
import type { Session } from '../../../core/src/inprocess';
import { waitUntil } from '../../../core/src/ticks';
import { knownBanks } from '../../../core/src/trip';
import { goTo } from '../../../core/src/walk';
import type { Tile } from '../../../core/src/world';
import { ESSENCE_SITES, type EssenceSite, parseEssenceSite, runEssenceGatherer } from '../gather/mining';
import { MINING_PICKAXES_DESC } from '../gather/tools';
import { isStopFilePresent } from '../stop';
import { AIR, DRAYNOR_BANK, ESSENCE, RING_OF_DUELING_IDS, nearestBankForAltar } from './altars';
import { RUNE_BANK_XP_RATE, runeBankTarget, runRuneBankCraft } from './bank-craft';
import { type RunecraftExternalDeps, xpForLevel } from './types';

export const FIRE_TALISMAN_ID = 1442;
export const AIR_TALISMAN_ID = 1438;
export const FIRE_RUNE_ID = 554;

export interface StrictFirePlan {
    airEssence: number;
    fireEssence: number;
    totalEssenceNeeded: number;
    mineNeeded: number;
    site: EssenceSite;
}

export function planStrictFireEssence(opts: {
    rcXp: number;
    targetLevel: number;
    ownedEssence: number;
    magicLevel: number;
    xpRate?: number;
    siteOverride?: EssenceSite;
}): StrictFirePlan {
    const rate = opts.xpRate ?? RUNE_BANK_XP_RATE;
    const targetLevel = runeBankTarget(opts.targetLevel);
    const l14Xp = xpForLevel(14);
    const targetXp = xpForLevel(targetLevel);
    const airEssence = opts.rcXp < l14Xp ? Math.ceil((l14Xp - opts.rcXp) / (5 * rate)) : 0;
    const xpAfterAir = opts.rcXp + airEssence * 5 * rate;
    const fireEssence = xpAfterAir < targetXp ? Math.ceil((targetXp - xpAfterAir) / (7 * rate)) : 0;
    const totalEssenceNeeded = airEssence + fireEssence;
    const mineNeeded = Math.max(0, totalEssenceNeeded - Math.max(0, opts.ownedEssence));
    const site: EssenceSite = opts.siteOverride ?? (opts.magicLevel >= ESSENCE_SITES.distentor.minMagic ? 'distentor' : 'aubury');
    return { airEssence, fireEssence, totalEssenceNeeded, mineNeeded, site };
}

export interface StrictFireDeps {
    gatherEssence?: typeof runEssenceGatherer;
    craftBank?: (
        s: Session,
        target?: number,
        options?: Parameters<typeof runRuneBankCraft>[2],
    ) => Promise<{ ok: boolean; level: number; consumed: number; crafted: number; trips: number; xp?: number | null; failure?: string }>;
    travel?: (s: Session, to: Tile) => Promise<{ ok: boolean; detail?: string }>;
    getWorld?: typeof defaultGetWorld;
    accountOf?: typeof defaultAccountOf;
    runecraftDeps?: Pick<RunecraftExternalDeps, 'getWorld' | 'accountOf'>;
}

export interface StrictFireOptions {
    cap?: number;
    site?: EssenceSite;
    xpRate?: number;
    stop?: () => boolean;
    deps?: StrictFireDeps;
}

function cheb(a: { worldX: number; worldZ: number; level: number }, b: { x: number; z: number; level?: number }): number {
    if (a.level !== (b.level ?? 0)) return Infinity;
    return Math.max(Math.abs(a.worldX - b.x), Math.abs(a.worldZ - b.z));
}

function nearestKnownBank(p: { worldX: number; worldZ: number; level: number } | null | undefined): Tile | undefined {
    if (!p || p.level !== 0) return undefined;
    let best: Tile | undefined;
    let bestDist = Infinity;
    for (const b of knownBanks()) {
        if (b.level !== 0) continue;
        const d = Math.max(Math.abs(p.worldX - b.x), Math.abs(p.worldZ - b.z));
        if (d < bestDist) {
            bestDist = d;
            best = { x: b.x, z: b.z, level: 0 };
        }
    }
    return best;
}

export async function runStrictFireRunecraft(
    s: Session,
    target = 99,
    options: StrictFireOptions = {},
) {
    const targetLevel = runeBankTarget(target);
    const cap = options.cap ?? 60000;
    if (!Number.isSafeInteger(cap) || cap < 1) throw Error('invalid strict fire runecraft tick cap');
    const deps = options.deps ?? {};
    const gather = deps.gatherEssence ?? runEssenceGatherer;
    const craft = deps.craftBank ?? runRuneBankCraft;
    const getWorldFn = deps.getWorld ?? deps.runecraftDeps?.getWorld ?? defaultGetWorld;
    const accountOfFn = deps.accountOf ?? deps.runecraftDeps?.accountOf ?? defaultAccountOf;
    const travel = deps.travel ?? (async (sess: Session, to: Tile) => goTo(sess, await getWorldFn(), to, accountOfFn(sess)));

    const start = s.tick();
    const initialLife = s.sdk.getState()?.player;
    let ended = false;
    void s.ended.then(() => { ended = true; });
    const stopReason = () => sessionDied(initialLife, s.sdk.getState()?.player)
        ? 'died'
        : ended
            ? 'session-ended'
            : options.stop?.()
                ? 'operator'
                : isStopFilePresent(s.name)
                    ? 'stop-file'
                    : s.tick() - start >= cap
                        ? 'tick-cap'
                        : undefined;
    const stop = () => stopReason() !== undefined;
    const check = (stage: string) => {
        const why = stopReason();
        if (why) throw Error(`strict fire runecraft stopped at ${stage}: ${why}`);
    };
    const remainingCap = () => Math.max(1, cap - (s.tick() - start));

    const pos = () => s.sdk.getState()?.player;
    const rcLevel = () => s.sdk.getSkill('Runecraft')?.baseLevel ?? 1;
    const rcXp = () => s.sdk.getSkillXp('Runecraft') ?? 0;
    const magicLevel = () => s.sdk.getSkill('Magic')?.baseLevel ?? 1;
    const invCount = (id: number) => s.sdk.getInventory().filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
    let lastKnownBankItems: readonly { id: number; count: number }[] = s.bankObservation?.()?.items ?? [];
    const bankItemsNow = () => {
        const cur = s.bankObservation?.()?.items;
        if (cur) lastKnownBankItems = cur;
        return cur ?? lastKnownBankItems;
    };
    const offBankWatch = s.onTick(() => {
        const cur = s.bankObservation?.()?.items;
        if (cur) lastKnownBankItems = cur;
    });
    const bankCount = (id: number) => bankItemsNow().filter(i => i.id === id).reduce((n, i) => n + i.count, 0);

    const openBankChecked = async (stage: string) => {
        check(stage);
        const gen = s.bankObservation?.()?.generation ?? 0;
        const r = await s.bot.openBank();
        if (!r.success || !(await waitUntil(s, () => stop() || (!!s.sdk.getState()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > gen), { timeoutTicks: 15 }))) {
            throw Error(`bank observation unavailable at ${stage}`);
        }
        bankItemsNow();
        check(stage);
    };

    const depositAll = async (stage: string) => {
        if (!s.sdk.getInventory().length) return;
        await openBankChecked(stage);
        for (const item of [...s.sdk.getInventory()]) {
            if (!s.sdk.getInventory().some(i => i.id === item.id)) continue;
            await depositObserved(s, item);
            check(stage);
        }
    };

    const unequipAll = async (stage: string) => {
        const worn = [...(s.sdk.getState()?.equipment ?? [])];
        for (const eq of worn) {
            if (!eq?.id) continue;
            await s.bot.unequipItem(eq).catch(() => undefined);
            check(stage);
        }
    };

    if (rcLevel() >= targetLevel) {
        return {
            ok: false,
            level: rcLevel(),
            xp: 0,
            mined: 0,
            consumed: 0,
            crafted: 0,
            trips: 0,
            failure: `refused: already at Runecraft ${rcLevel()} (target ${targetLevel})`,
        };
    }

    const startXp = rcXp();
    let totalMined = 0;
    let totalConsumed = 0;
    let totalCrafted = 0;
    let totalTrips = 0;
    const siteOverride = options.site ?? (process.env.ESSENCE_SITE ? parseEssenceSite(process.env.ESSENCE_SITE) : undefined);

    try {
    if (!s.bankObservation?.()) {
        const near = nearestKnownBank(pos());
        const siteBank = ESSENCE_SITES[siteOverride ?? (magicLevel() >= ESSENCE_SITES.distentor.minMagic ? 'distentor' : 'aubury')].bank;
        const targetBank: Tile = near && pos() && cheb(pos()!, near) <= 30 ? near : { x: siteBank.x, z: siteBank.z, level: 0 };
        if (pos() && cheb(pos()!, targetBank) > 12) {
            const tr = await travel(s, targetBank);
            if (!tr.ok) throw Error(`route refusal initial bank: ${tr.detail ?? 'walk failed'}`);
        }
        await openBankChecked('initial-observe');
        await s.bot.closeBank();
    }

    for (let round = 0; round < 3 && rcLevel() < targetLevel && !stop(); round++) {
        const ownedEssence = invCount(ESSENCE) + bankCount(ESSENCE);
        const plan = planStrictFireEssence({
            rcXp: rcXp(),
            targetLevel,
            ownedEssence,
            magicLevel: magicLevel(),
            xpRate: options.xpRate,
            siteOverride,
        });
        console.log('STRICT_FIRE_PLAN ' + JSON.stringify({ round, rcLevel: rcLevel(), rcXp: rcXp(), ownedEssence, ...plan }));

        if (plan.mineNeeded > 0) {
            const weapon = (s.sdk.getState()?.equipment ?? []).find(e => e.slot === 3);
            if (weapon && !(MINING_PICKAXES_DESC as readonly number[]).includes(weapon.id)) {
                await s.bot.unequipItem(weapon).catch(() => undefined);
            }
            if (s.sdk.getInventory().length > 0) {
                const near = nearestKnownBank(pos());
                if (near && pos() && cheb(pos()!, near) > 12) {
                    const tr = await travel(s, near);
                    if (!tr.ok) throw Error(`route refusal pack-deposit: ${tr.detail ?? 'walk failed'}`);
                }
                await depositAll('pre-mine-deposit');
                await s.bot.closeBank();
            }
            const essSiteBank = ESSENCE_SITES[plan.site].bank;
            const essBank: Tile = { x: essSiteBank.x, z: essSiteBank.z, level: 0 };
            if (pos() && cheb(pos()!, essBank) > 20) {
                const tr = await travel(s, essBank);
                if (!tr.ok) throw Error(`route refusal essence bank (${plan.site}): ${tr.detail ?? 'walk failed'}`);
            }

            let essBanked = 0;
            let failStreak = 0;
            while (essBanked < plan.mineNeeded && !stop()) {
                const rem = plan.mineNeeded - essBanked;
                const fullTrips = Math.floor(rem / 28);
                const maxTrips = Math.max(1, fullTrips);
                const bankAt = fullTrips > 0 ? 28 : rem;
                const res = await gather(s, {
                    cap: Math.min(remainingCap(), maxTrips * 400 + 1000),
                    bankAt,
                    maxTrips,
                    allowShopUpgrade: false,
                    site: plan.site,
                    stop,
                });
                totalMined += res.totalMined;
                essBanked += res.totalBanked;
                console.log('STRICT_FIRE_ESSENCE_BATCH ' + JSON.stringify({ round, site: plan.site, essBanked, mineNeeded: plan.mineNeeded, totalMined: res.totalMined, totalBanked: res.totalBanked, trips: res.trips, ok: res.ok, failure: res.failure }));
                if (res.ok && res.totalBanked > 0) {
                    failStreak = 0;
                    continue;
                }
                failStreak++;
                if (failStreak >= 5 || !res.failure || /Quest required|Magic \d+ required|no eligible owned native pickaxe/i.test(res.failure)) {
                    throw Error(res.failure || `strict fire essence gather failed (${failStreak}x)`);
                }
            }

            if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
            await unequipAll('post-mine-unequip');
            if (s.sdk.getInventory().length > 0) {
                if (pos() && cheb(pos()!, essBank) > 12) {
                    const tr = await travel(s, essBank);
                    if (!tr.ok) throw Error(`route refusal post-mine bank: ${tr.detail ?? 'walk failed'}`);
                }
                await depositAll('post-mine-deposit');
                await s.bot.closeBank();
            }
        }

        if (rcLevel() < 14 && !stop()) {
            if (pos() && cheb(pos()!, DRAYNOR_BANK) > 80) {
                const tr = await travel(s, DRAYNOR_BANK);
                if (!tr.ok) throw Error(`route refusal air bank: ${tr.detail ?? 'walk failed'}`);
            }
            const airRes = await craft(s, 14, {
                altar: 'air',
                essenceTarget: plan.airEssence,
                cap: remainingCap(),
                stop,
                deps: deps.runecraftDeps,
            });
            totalConsumed += airRes.consumed;
            totalCrafted += airRes.crafted;
            totalTrips += airRes.trips;
            if (!airRes.ok && rcLevel() < 14) {
                throw Error('failure' in airRes && airRes.failure ? String(airRes.failure) : 'strict fire air phase failed');
            }
        }

        if (rcLevel() < targetLevel && !stop()) {
            const hasRing = RING_OF_DUELING_IDS.some(id => bankCount(id) > 0 || invCount(id) > 0);
            const fireBank = nearestBankForAltar('fire');
            if (!hasRing && pos() && cheb(pos()!, fireBank) > 80) {
                const tr = await travel(s, fireBank);
                if (!tr.ok) throw Error(`route refusal fire bank: ${tr.detail ?? 'walk failed'}`);
            }
            const fireRes = await craft(s, targetLevel, {
                altar: 'fire',
                cap: remainingCap(),
                stop,
                deps: deps.runecraftDeps,
            });
            totalConsumed += fireRes.consumed;
            totalCrafted += fireRes.crafted;
            totalTrips += fireRes.trips;
            if (!fireRes.ok && rcLevel() < targetLevel) {
                const msg = 'failure' in fireRes && fireRes.failure ? String(fireRes.failure) : 'strict fire craft phase failed';
                if (/needs\d+ essence|shortage/i.test(msg)) continue;
                throw Error(msg);
            }
        }
    }
    } finally {
        offBankWatch();
    }

    const levelNow = rcLevel();
    const xpGained = rcXp() - startXp;
    const ok = levelNow >= targetLevel && !stop();
    const result = {
        ok,
        level: levelNow,
        xp: xpGained,
        mined: totalMined,
        consumed: totalConsumed,
        crafted: totalCrafted,
        trips: totalTrips,
        ticks: s.tick() - start,
        airRemaining: invCount(AIR),
        fireRemaining: invCount(FIRE_RUNE_ID),
        ...(ok ? {} : { failure: stopReason() ?? `Runecraft ${levelNow} below target ${targetLevel}` }),
    };
    console.log('STRICT_FIRE_RESULT ' + JSON.stringify(result));
    return result;
}
