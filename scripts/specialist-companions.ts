// The jobs of the accounts that play beside a combat specialist, and the checks of their levels, stock and memory.
// tools/specialist-launch.ts writes them to swarm.json, and the launch cases of the bench start them on practice.
import { LIVE_SERVER } from '../packages/core/src/websocket-proxy';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { FREE_FLOOR_GB } from '../packages/core/src/memory';
import { START_BUDGET_GB } from '../packages/fleet/src/swarm';
import { resolveSupplierKitPlan, SPECIALIST_KITS } from '../packages/workers/src/logistics/specialist-supply';
import { fresh, localFile, type SupplyRequirement } from '../packages/core/src/launch-evidence';
import { ironmanPartners } from '../packages/core/src/ironman-accounts';
import { statusReadDirs } from '../packages/core/src/practice-paths';
import { throwerFault } from '../packages/workers/src/gather/oak-plan';
import { CASTER_KIT } from '../packages/workers/src/gather/iron-beat-run';
import { DEFENCE_DUEL_TANK_HITPOINTS, POTION_TANK, WHIP_MELEE_WEAPON_ID, potionKitOf, resolveBoardOrder, resolveMeleeWeaponId, resolveSwingMode, resolveSwingPlace, resolveSwingPotions, swingKitsNeeded, SWING_TANKS, type MeleeBoard, type SwingPlace } from './combat-quest-specialists';

const HOUR_MS = 3_600_000;

export function isPlainRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function toRepoRel(root: string, filePath: string): string {
    return relative(root, resolve(root, filePath)).replaceAll('\\', '/');
}

export interface ItemEntry {
    readonly id: number;
    readonly baseId?: number;
    readonly name?: string;
    readonly count: number;
}

interface HolderBankSnapshot {
    readonly name: string;
    readonly server: string;
    readonly bankAt: number;
    readonly bank: readonly ItemEntry[];
    readonly inventory: readonly ItemEntry[];
    readonly sourcePath?: string;
}

export function normalizeItemRows(raw: unknown): ItemEntry[] {
    if (!Array.isArray(raw)) return [];
    const out: ItemEntry[] = [];
    for (const row of raw) {
        if (!isPlainRecord(row)) continue;
        const id = typeof row.id === 'number' ? row.id : -1;
        const count = typeof row.count === 'number' ? row.count : 0;
        if (!Number.isSafeInteger(id) || id < 0 || !Number.isSafeInteger(count) || count <= 0) continue;
        const baseId = typeof row.baseId === 'number' && Number.isSafeInteger(row.baseId) && row.baseId >= 0 ? row.baseId : undefined;
        out.push({
            id,
            ...(baseId !== undefined ? { baseId } : {}),
            ...(typeof row.name === 'string' ? { name: row.name } : {}),
            count,
        });
    }
    return out;
}

export function sumItemId(items: readonly ItemEntry[], itemId: number): number {
    let total = 0;
    for (const item of items) {
        if ((item.baseId ?? item.id) === itemId) total += item.count;
    }
    return total;
}

export function findHolderStatusFile(root: string, holder: string): string | null {
    const targetLower = `${holder.toLowerCase()}.json`;
    for (const dir of statusReadDirs(root)) {
        if (!existsSync(dir)) continue;
        const exact = join(dir, `${holder}.json`);
        if (existsSync(exact)) return exact;
        try {
            const match = readdirSync(dir).find((f) => f.toLowerCase() === targetLower);
            if (match) return join(dir, match);
        } catch {
            // Unreadable status dir.
        }
    }
    return null;
}

/** A packed helper must show the current load. Its bank proof can predate withdrawal only if the items are still there. */
export function loadHolderBankSnapshot(
    root: string,
    account: string,
    holder: string,
    now: number,
    explicitBankPath?: string,
    packedLines?: readonly SupplyRequirement[],
): HolderBankSnapshot {
    if (explicitBankPath) {
        const rel = toRepoRel(root, explicitBankPath);
        const raw = JSON.parse(readFileSync(localFile(root, rel), 'utf8')) as Record<string, unknown>;
        if (
            typeof raw.name !== 'string' ||
            raw.name.toLowerCase() !== holder.toLowerCase() ||
            raw.server !== LIVE_SERVER ||
            !fresh(raw.bankAt, now, HOUR_MS) ||
            !Array.isArray(raw.bank)
        ) {
            throw Error(`invalid or stale bank observation in ${rel}`);
        }
        return {
            name: raw.name,
            server: LIVE_SERVER,
            bankAt: Number(raw.bankAt),
            bank: normalizeItemRows(raw.bank),
            inventory: normalizeItemRows(raw.inventory),
            sourcePath: rel,
        };
    }

    const candidates: HolderBankSnapshot[] = [];
    const statusFile = findHolderStatusFile(root, holder);
    if (statusFile) {
        const raw = JSON.parse(readFileSync(statusFile, 'utf8')) as Record<string, unknown>;
        if (packedLines && (typeof raw.name !== 'string' || raw.name.toLowerCase() !== holder.toLowerCase()
            || !fresh(raw.at, now, HOUR_MS) || Number(raw.at) < Number(raw.bankAt) || !Array.isArray(raw.inventory))) {
            throw Error(`no fresh pack observation for holder ${holder}`);
        }
        if (raw.server === LIVE_SERVER && fresh(raw.bankAt, now, HOUR_MS) && Array.isArray(raw.bank)) {
            candidates.push({
                name: typeof raw.name === 'string' && raw.name ? raw.name : holder,
                server: LIVE_SERVER,
                bankAt: Number(raw.bankAt),
                bank: normalizeItemRows(raw.bank),
                inventory: normalizeItemRows(raw.inventory),
            });
        }
    }
    const current = candidates[0];
    if (packedLines && !current) throw Error(`no fresh pack and bank observation for holder ${holder}`);
    if (current && packedLines?.length === 0) return current;
    for (const rel of [
        `.practice/specialist-launch/${account}/bank.json`,
        `.practice/specialist-launch/${account}/${holder.toLowerCase()}/bank.json`,
        `.practice/specialist-launch/${account}.bank.json`,
    ]) {
        const abs = join(root, rel);
        if (!existsSync(abs)) continue;
        try {
            const raw = JSON.parse(readFileSync(abs, 'utf8')) as Record<string, unknown>;
            if (
                typeof raw.name === 'string' &&
                raw.name.toLowerCase() === holder.toLowerCase() &&
                raw.server === LIVE_SERVER &&
                fresh(raw.bankAt, now, HOUR_MS) &&
                Array.isArray(raw.bank)
            ) {
                candidates.push({
                    name: raw.name,
                    server: LIVE_SERVER,
                    bankAt: Number(raw.bankAt),
                    bank: normalizeItemRows(raw.bank),
                    inventory: normalizeItemRows(raw.inventory),
                    sourcePath: rel,
                });
            }
        } catch {
            // Skip malformed bank candidate.
        }
    }
    if (candidates.length === 0) {
        throw Error(`no fresh live bank observation (< 1 h old) found for holder ${holder}`);
    }
    candidates.sort((a, b) => b.bankAt - a.bankAt);
    if (!packedLines || !current) return candidates[0]!;
    return candidates.find(s => s.bankAt <= current.bankAt && packedLines.every(({ itemId, count }) => {
        if (itemId === undefined) return false;
        const staged = sumItemId(s.bank, itemId);
        const inPack = current.inventory.reduce((n, item) => n + (item.id === itemId ? item.count : 0), 0);
        return staged >= count && sumItemId(current.bank, itemId) + inPack >= staged;
    })) ?? current;
}

// The supplier kit whose items and counts equal the rehearsed external supplies: the kit that the holder hands over.
export function supplierKitFor(board: string, requirements: readonly SupplyRequirement[]): string {
    const key = (rows: readonly { id: number; count: number }[]) => {
        const m = new Map<number, number>();
        for (const r of rows) m.set(r.id, (m.get(r.id) ?? 0) + r.count);
        return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([id, n]) => `${id}x${n}`).join(',');
    };
    const want = key(requirements.map((r) => ({ id: r.itemId ?? -1, count: r.count })));
    const matches = Object.keys(SPECIALIST_KITS)
        .filter((name) => {
            try {
                return key(resolveSupplierKitPlan(name).combined) === want;
            } catch {
                return false;
            }
        })
        .sort();
    if (matches.length === 0) throw Error(`no supplier kit matches the ${requirements.length} rehearsed supply lines of ${board}`);
    return matches.find((name) => name === board.toLowerCase()) ?? matches[0]!;
}

/** Refuses a holder whose bank lacks coins that its job takes. A holder that pays a toll takes more than the player gets. */
export function assertKitCoins(holder: string, kitName: string, bank: readonly ItemEntry[]): void {
    const kit = resolveSupplierKitPlan(kitName).legs.flatMap((leg) => leg.kit), need = sumItemId(kit, 995), has = sumItemId(bank, 995);
    if (has < need) throw Error(`holder ${holder} has ${has} of the ${need} coins that the kit ${kitName} takes from its bank`);
}

const MELEE_BOARD_NAMES: readonly string[] = ['attack', 'strength', 'defence', 'hitpoints'];
/** A tank waits at its place for about 1,100 ticks until the specialist comes, and the holder waits for its first login.
 *  The default stall limit is 900. */
export const COMPANION_STALL_TICKS = '3000';

/** The Slayer run opens with the Defence leg of the duels, so it takes the same tanks. */
const swingBoardOf = (board: string): string => (board.toLowerCase() === 'slayer' ? 'defence' : board.toLowerCase());

/** In the Maxed run the holder and the two tanks wait for the end of the altars. With the breaks of the runners that is
 *  7,300 to 7,800 ticks in practice, and the login of the specialist can come up to 1,500 ticks after theirs. */
export const isMaxed = (board: string): boolean => board.toLowerCase() === 'overall';
const MAXED_STALL_TICKS = '12000';
export const stallTicksOf = (board: string): string => (isMaxed(board) ? MAXED_STALL_TICKS : COMPANION_STALL_TICKS);

/** The place of the normal swings of a rehearsed environment, or null for a route with no such swings. */
export function swingPlaceOf(board: string, env: Readonly<Record<string, string>>): SwingPlace | null {
    if (isMaxed(board)) return 'duel';
    if (board.toLowerCase() === 'ranged') return env.SWING_PLACE === 'duel' ? 'duel' : null;
    if (!MELEE_BOARD_NAMES.includes(swingBoardOf(board))) return null;
    if (resolveSwingMode(resolveMeleeWeaponId(env.WEAPON_ID ?? ''), env.SWING_MODE ?? '') !== 'normal') return null;
    return resolveSwingPlace(env.SWING_PLACE ?? '');
}

/** The Woodcutting run at the oaks names one helper with --tanks. It must wait ready beside the oaks (companion-thrower.ts --prepare). */
export const needsThrower = (board: string, env: Readonly<Record<string, string>>): boolean => board.toLowerCase() === 'woodcutting' && env.OAK_BEAT === '1';

export function assertThrower(root: string, board: string, tanks: string | undefined, env: Readonly<Record<string, string>>): void {
    if (!needsThrower(board, env)) return;
    const names = tanks ? tanks.split(',') : [];
    if (names.length !== 1) throw Error(`the oaks need one helper that throws, got ${names.length}: name it with --tanks`);
    const file = findHolderStatusFile(root, names[0]!);
    if (!file) throw Error(`helper ${names[0]} has no status file`);
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> & { skills?: Array<{ name: string; level: number }> };
    if (raw.server !== LIVE_SERVER) throw Error(`helper ${names[0]} has no status of the live server`);
    const fault = throwerFault({
        skills: Object.fromEntries((raw.skills ?? []).map(k => [k.name, k.level])),
        knives: sumItemId(normalizeItemRows(raw.inventory), 864),
        at: raw.pos as { x: number; z: number } | undefined,
    });
    if (fault) throw Error(`helper ${names[0]}: ${fault}. Run bun scripts/companion-thrower.ts ${names[0]} --prepare`);
}

/** The Mining run with a helper names one caster with --tanks. It must stand ready at the mine with its runes (companion-caster.ts --prepare). */
export const needsCaster = (board: string, env: Readonly<Record<string, string>>): boolean => board.toLowerCase() === 'mining' && env.IRON_BEAT === '1';

export function assertCaster(root: string, board: string, tanks: string | undefined, env: Readonly<Record<string, string>>): void {
    if (!needsCaster(board, env)) return;
    const names = tanks ? tanks.split(',') : [];
    if (names.length !== 1) throw Error(`the iron mine needs one caster, got ${names.length}: name it with --tanks`);
    const file = findHolderStatusFile(root, names[0]!);
    if (!file) throw Error(`caster ${names[0]} has no status file`);
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    if (raw.server !== LIVE_SERVER) throw Error(`caster ${names[0]} has no status of the live server`);
    const pack = normalizeItemRows(raw.inventory);
    for (const id of [556, 558]) if (sumItemId(pack, id) < CASTER_KIT[id]! * 0.8) throw Error(`caster ${names[0]} carries ${sumItemId(pack, id)} of ${CASTER_KIT[id]} runes (${id})`);
    const at = raw.pos as { x: number; z: number } | undefined;
    if (!at || at.x < 3126 || at.x > 3136 || at.z < 3760 || at.z > 3776) {
        throw Error(`caster ${names[0]} does not stand at the mine: run bun scripts/companion-caster.ts ${names[0]} --prepare`);
    }
}

/** Refuses normal swings without enough qualified tanks, potions and food, and names the first missing thing. */
export function assertSwingTanks(root: string, board: string, tanks: string | undefined, env: Readonly<Record<string, string>>, now: number): void {
    const place = swingPlaceOf(board, env);
    if (!place) return;
    const names = tanks ? tanks.split(',') : [];
    const whipDefence = place === 'duel' && swingBoardOf(board) === 'defence' && Number(env.WEAPON_ID) === WHIP_MELEE_WEAPON_ID;
    const need = whipDefence ? { ...SWING_TANKS[place], minHitpoints: DEFENCE_DUEL_TANK_HITPOINTS } : SWING_TANKS[place];
    if (names.length < need.count) throw Error(`the ${place} needs ${need.count} tanks, got ${names.length}: name them with --tanks`);
    const kits = resolveSwingPotions(env.SWING_POTIONS ?? '') ? swingKitsNeeded(resolveBoardOrder(swingBoardOf(board) as MeleeBoard, env), place) : 0;
    for (const [post, name] of names.entries()) {
        const stock = loadHolderBankSnapshot(root, name, name, now);
        const status = JSON.parse(readFileSync(findHolderStatusFile(root, name)!, 'utf8')) as { skills?: Array<{ name: string; level: number }> };
        const level = (skill: string) => status.skills?.find((k) => k.name === skill)?.level ?? 0;
        if (level('Hitpoints') < need.minHitpoints) throw Error(`tank ${name} is not qualified: Hitpoints ${level('Hitpoints')}, the ${place} needs ${need.minHitpoints}`);
        if (level('Defence') > need.maxDefence) throw Error(`tank ${name} is not qualified: Defence ${level('Defence')}, the ${place} takes at most ${need.maxDefence}`);
        const owned = (id: number) => sumItemId(stock.bank, id) + sumItemId(stock.inventory, id);
        const food = owned(385) + owned(391);
        if (food < need.food) throw Error(`tank ${name} has ${food} of ${need.food} sharks or manta rays`);
        if (post !== POTION_TANK || kits === 0) continue;
        for (const k of potionKitOf(place)) {
            if (owned(k.id) < k.count * kits) throw Error(`tank ${name} has ${owned(k.id)} of ${k.count * kits} ${k.name}`);
        }
    }
}

export interface CompanionJob {
    readonly account: string;
    readonly script: string;
    readonly args: readonly string[];
    readonly role: string;
    readonly goal: string;
    readonly enabled: true;
    readonly repeat: false;
    readonly env: Readonly<Record<string, string>>;
}

// The jobs that the route's other accounts run beside the specialist: the holder hands over the staged kit
// (scripts/aio-logistics.ts specialist-supplier) and each tank holds one Deserted Keep post, or takes duels at the
// Duel Arena (scripts/companion-tank.ts).
export function companionJobs(o: {
    readonly account: string;
    readonly board: string;
    readonly holder?: string;
    readonly tanks?: string;
    readonly requirements: readonly SupplyRequirement[];
    readonly runId: string;
    readonly cap: string;
    /** The rehearsed environment, with the swing mode and the place. */
    readonly swingEnv?: Readonly<Record<string, string>>;
}): CompanionJob[] {
    const jobs: CompanionJob[] = [];
    const place = swingPlaceOf(o.board, o.swingEnv ?? {});
    const potions = resolveSwingPotions(o.swingEnv?.SWING_POTIONS ?? '');
    const tanks = o.tanks ? o.tanks.split(',') : [];
    if (tanks.length > 3) throw Error(`at most 3 tanks hold the Keep posts (got ${tanks.length})`);
    if (o.holder && tanks.some((t) => t.toLowerCase() === o.holder!.toLowerCase())) {
        throw Error(`holder ${o.holder} cannot also be a tank: one account runs one job`);
    }
    if (o.holder && o.requirements.length > 0) {
        const kit = supplierKitFor(o.board, o.requirements);
        jobs.push({
            account: o.holder,
            script: 'scripts/aio-logistics.ts',
            args: ['specialist-supplier', o.account, `--kit=${kit}`],
            role: 'specialist-supplier',
            goal: `${o.board} specialist ${o.account}: hand over the ${kit} kit`,
            enabled: true,
            repeat: false,
            env: { FLEET_RUN_ID: o.runId, STALL_TICKS: COMPANION_STALL_TICKS },
        });
    }
    // The Woodcutting run and the Mining run log their helper in themselves.
    if (needsThrower(o.board, o.swingEnv ?? {}) || needsCaster(o.board, o.swingEnv ?? {})) return jobs;
    tanks.forEach((tank, post) => {
        jobs.push({
            account: tank,
            script: 'scripts/companion-tank.ts',
            args: [o.account, String(post), o.cap],
            role: 'specialist-tank',
            goal: `${o.board} specialist ${o.account}: ${place === 'duel' ? 'duel tank' : 'tank Keep post'} ${post}`,
            enabled: true,
            repeat: false,
            env: {
                FLEET_RUN_ID: o.runId,
                ...(place ? { SWING_MODE: 'normal', SWING_PLACE: place, STALL_TICKS: stallTicksOf(o.board) } : {}),
                ...(place && potions && post === POTION_TANK ? { TANK_KIT: '1' } : {}),
            },
        });
    });
    return jobs;
}

// The swarm starts a job only while free memory stays over the floor after a start budget for each new session
// (admissionDecision in packages/fleet/src/swarm.ts). A ticket that the swarm cannot use expires in 10 minutes.
export function assertLaunchMemory(sessions: number, freeGB: number, minFreeGB: number | undefined): void {
    const floorGB = Math.max(FREE_FLOOR_GB, minFreeGB ?? 0);
    const needGB = floorGB + START_BUDGET_GB * sessions;
    if (freeGB < needGB) {
        throw Error(
            `host has ${freeGB.toFixed(1)} GiB free; ${sessions} sessions need ${needGB.toFixed(1)} GiB (floor ${floorGB} + ${START_BUDGET_GB} each), so the first-login window would expire`,
        );
    }
}

// Checked before the ticket is written: the companion jobs, their stock and levels, their free accounts and the memory for every session.
export function planLaunchCompanions(o: {
    readonly root: string;
    readonly account: string;
    readonly board: string;
    readonly holder?: string;
    /** The jobs of several holders (scripts/specialist-holders.ts), in place of the one job of `holder`. */
    readonly holderJobs?: readonly CompanionJob[];
    /** Holders that the worker of the specialist opens itself. They get no job, and no other job may run on them. */
    readonly opened?: readonly string[];
    readonly tanks?: string;
    readonly requirements: readonly SupplyRequirement[];
    readonly env: Readonly<Record<string, string>>;
    readonly runId: string;
    readonly freeGB: number;
    readonly now: number;
}): CompanionJob[] {
    const { root, account, board, tanks, runId } = o;
    const holderJobs = o.holderJobs ?? [], opened = o.opened ?? [];
    const tankNames = tanks ? tanks.toLowerCase().split(',') : [];
    const both = holderJobs.find((j) => tankNames.includes(j.account.toLowerCase()));
    if (both) throw Error(`holder ${both.account} cannot also be a tank: one account runs one job`);
    const companions = [...holderJobs, ...companionJobs({
        account,
        board,
        holder: holderJobs.length + opened.length > 0 ? undefined : o.holder,
        tanks,
        requirements: o.requirements,
        runId,
        cap: o.env.CAP ?? '1600',
        swingEnv: o.env,
    })];
    if (o.holder && board.toLowerCase() === 'slayer') assertKitCoins(o.holder, supplierKitFor(board, o.requirements), loadHolderBankSnapshot(root, account, o.holder, o.now).bank);
    assertSwingTanks(root, board, tanks, o.env, o.now);
    assertCaster(root, board, tanks, o.env);
    assertThrower(root, board, tanks, o.env);
    const swarmPath = join(root, 'swarm.json');
    const swarm = existsSync(swarmPath)
        ? (JSON.parse(readFileSync(swarmPath, 'utf8')) as { maxBots?: number; minFreeGB?: number; jobs?: Array<Record<string, unknown>> })
        : undefined;
    assertLaunchMemory(1 + companions.length + opened.length, o.freeGB, swarm?.minFreeGB);
    const partners = ironmanPartners(swarm);
    for (const name of [...companions.map((c) => c.account), ...opened]) {
        // The swarm starts no job on such an account (packages/fleet/src/swarm.ts holdCandidates).
        const runs = partners.get(name.toLowerCase());
        if (runs?.length) throw Error(`companion ${name} is the Iron Man partner of ${runs.join(', ')}: name another account`);
        const other = (swarm?.jobs ?? []).find(
            (j) => typeof j.account === 'string' && j.account.toLowerCase() === name.toLowerCase() && j.enabled === true
                && !(isPlainRecord(j.env) && j.env.FLEET_RUN_ID === runId),
        );
        if (other) throw Error(`companion ${name} already has an enabled swarm.json job (${String(other.script)})`);
    }
    return companions;
}
