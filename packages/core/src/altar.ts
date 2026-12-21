import { pickBestAltarAsync, passingAltarPrayOp, type PickedAltar, type PrayerAltar } from './altar-catalog';
import { accountForSdk } from './door-policy';
import { waitUntil } from './ticks';
import { takeItems, type BankStock } from './trip';
import { goTo, walkRoute, type WalkOptions, type Walker } from './walk';
import { withoutReserveCounts } from './walk-leg';
import type { Account, RouteOptions, Tile, World } from './world';

export * from './altar-catalog';

export interface RechargePrayerOptions extends WalkOptions {
    altars?: readonly PrayerAltar[];
    stock?: BankStock;
    routeOpts?: RouteOptions;
    minMissing?: number;
    maxCost?: number;
    allowUnsafe?: boolean;
    /** Optional next destination after praying so altar selection minimizes `reach + toDestination`. */
    destination?: Tile;
    // The floor the account ends on after it prays. The Camelot Castle chapel altar is on floor 1, and a combat trip
    // walks only from the ground floor.
    endLevel?: number;
}

export interface RechargePrayerResult {
    ok: boolean;
    altar?: PrayerAltar;
    before: number;
    after: number;
    base: number;
    ticks: number;
    detail?: string;
}

/**
 * Finds the tick-optimal prayer altar reachable from the session's current location (combining
 * direct walks, teleport spells, charged jewellery, spirit trees, gliders, and stairs via
 * `pickBestAltar`), travels to it, and prays until prayer points reach `baseLevel`.
 */
export async function rechargePrayerNearest(
    s: Walker & { sdk: any },
    world: World,
    opts: RechargePrayerOptions = {},
): Promise<RechargePrayerResult> {
    const startTick = s.tick();
    const st = () => s.sdk.getState() as any;
    const baseLevel = (): number => {
        const sk = st()?.skills?.find((k: { name?: string }) => k.name === 'Prayer');
        return sk?.baseLevel ?? sk?.level ?? 1;
    };
    const points = (): number => st()?.prayers?.prayerPoints ?? 0;

    const base = baseLevel();
    const before = points();
    const minMissing = opts.minMissing ?? 1;
    if (base <= 1 || base - before < minMissing) {
        return { ok: true, before, after: before, base, ticks: 0 };
    }

    const p = st()?.player;
    if (!p) {
        return { ok: false, before, after: before, base, ticks: 0, detail: 'no player state' };
    }
    const from = { x: p.worldX, z: p.worldZ, level: p.level };
    const rawAcct: Account = accountForSdk(s.sdk);
    const acct: Account = opts.reserveCounts ? withoutReserveCounts(rawAcct, opts.reserveCounts) : rawAcct;
    const routeOpts: RouteOptions = {
        ...opts.routeOpts,
        deadline: opts.routeOpts?.deadline ?? performance.now() + 10_000,
    };
    const picked: PickedAltar | null = await pickBestAltarAsync(world, from, acct, {
        altars: opts.altars,
        stock: opts.stock,
        routeOpts,
        allowUnsafe: opts.allowUnsafe,
        maxCost: opts.maxCost,
        destination: opts.destination,
    });
    if (!picked) {
        return {
            ok: false,
            before,
            after: points(),
            base,
            ticks: s.tick() - startTick,
            detail: `no reachable safe prayer altar from ${from.x},${from.z},${from.level}`,
        };
    }

    const { altar, plan } = picked;
    if (plan.bank) {
        const bankWalk = await walkRoute(s, plan.legs, opts);
        if (!bankWalk.ok) {
            return { ok: false, altar, before, after: points(), base, ticks: s.tick() - startTick, detail: bankWalk.detail };
        }
        const banker = s as unknown as Parameters<typeof takeItems>[0];
        const taken = await takeItems(banker, plan.bank.coins, plan.bank.items, n => waitUntil(s, () => false, { timeoutTicks: n }));
        if (!taken.ok) {
            return { ok: false, altar, before, after: points(), base, ticks: s.tick() - startTick, detail: taken.detail };
        }
        const thenWalk = await walkRoute(s, plan.bank.then, opts);
        if (!thenWalk.ok) {
            return { ok: false, altar, before, after: points(), base, ticks: s.tick() - startTick, detail: thenWalk.detail };
        }
    } else if (plan.legs.length > 0) {
        const walkRes = await walkRoute(s, plan.legs, opts);
        if (!walkRes.ok) {
            return { ok: false, altar, before, after: points(), base, ticks: s.tick() - startTick, detail: walkRes.detail };
        }
    } else {
        const cur = st()?.player;
        if (cur && (cur.level !== altar.stand.level || Math.max(Math.abs(cur.worldX - altar.stand.x), Math.abs(cur.worldZ - altar.stand.z)) > 3)) {
            const walkRes = await goTo(s, world, altar.stand, acct, opts);
            if (!walkRes.ok) {
                return { ok: false, altar, before, after: points(), base, ticks: s.tick() - startTick, detail: walkRes.detail };
            }
        }
    }

    const directSend = (s as { direct?: (a: unknown) => Promise<unknown> }).direct?.bind(s);
    const findAltarLoc = () => (st()?.nearbyLocs ?? []).find((l: any) =>
        l.id === altar.id && Math.abs(l.x - altar.x) <= 2 && Math.abs(l.z - altar.z) <= 2 && l.level === altar.level);

    for (let attempt = 0; attempt < 3 && points() < baseLevel() && !opts.signal?.aborted; attempt++) {
        const loc = findAltarLoc();
        const op = loc ? (passingAltarPrayOp(loc, altar.level) ?? 1) : 1;
        if (directSend) {
            await directSend({
                type: 'interactLoc',
                x: loc?.x ?? altar.x,
                z: loc?.z ?? altar.z,
                locId: loc?.id ?? altar.id,
                optionIndex: op,
                reason: 'SDK rechargePrayerNearest',
            });
        } else if (loc && typeof (s.bot as { interactLoc?: unknown })?.interactLoc === 'function') {
            await s.bot.interactLoc!(loc, op);
        }
        await waitUntil(s, () => points() >= baseLevel() || opts.signal?.aborted === true, { timeoutTicks: 10 });
    }

    const after = points();
    const prayed = after >= baseLevel();
    let downDetail: string | undefined;
    const end = opts.endLevel;
    if (prayed && end !== undefined && !opts.signal?.aborted && st()?.player && st()!.player.level !== end) {
        let down = await goTo(s, world, { x: altar.stand.x, z: altar.stand.z, level: end }, acct, opts);
        if (!down.ok && from.level === end) down = await goTo(s, world, from, acct, opts);
        if (!down.ok || st()?.player?.level !== end) downDetail = `prayed at ${altar.name} but not back on floor ${end}: ${down.ok ? 'floor unchanged' : down.detail}`;
    }
    const ok = prayed && !downDetail;
    console.log(`PRAYER_ALTAR_RECHARGE ${JSON.stringify({ altar: altar.name, x: altar.x, z: altar.z, level: altar.level, before, after, base, cost: plan.cost, ok })}`);
    return {
        ok,
        altar,
        before,
        after,
        base,
        ticks: s.tick() - startTick,
        ...(ok ? {} : { detail: downDetail ?? `prayer ${after}/${base} after praying at ${altar.name}` }),
    };
}
