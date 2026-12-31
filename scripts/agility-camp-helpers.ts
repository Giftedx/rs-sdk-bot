// Helper accounts at the desert mining camp of The Tourist Trap, for the Agility specialist.
//   CaptainHelper: an account at quest stage 4 or more (it killed the captain once). It holds the Mercenary Captain at a few hitpoints, and its last
//     spell flies when the player ends the challenge, so the captain dies while he fights the player and the player gets
//     the metal key (mercenary_captain.rs2 ai_queue3).
//   MercenaryKiller: an account at quest stage 5 or more, inside the camp with a metal key. Before the quest is complete it
//     must wear no weapon and no armour (quest_desertrescue.rs2:147). scripts/agility-camp-stage.ts prepares both accounts.
//     It kills two of the mercenaries who jail a player that fails at the slave's lock (mining_slave.rs2:116).
import { openBot, settle } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { componentId } from '../packages/core/src/logout';
import { countById } from '../packages/core/src/inventory-count';
import { isMeal } from '../packages/core/src/meals';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';

const MIND_RUNE = 558, BLOOD_RUNE = 565, FIRE_STAFF = 1387;
export const CAMP_RUNES = { air: 556, mind: MIND_RUNE, blood: BLOOD_RUNE, fireStaff: FIRE_STAFF } as const;

const posOf = (s: Session) => s.sdk.getState()?.player;
const cheb = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const count = (s: Session, id: number) => countById(s.sdk.getState()?.inventory ?? [], id);

/** Auto retaliate off (controls:com_3): a hit back with the staff would kill the captain too early. */
async function retaliateOff(s: Session): Promise<void> {
    for (let t = 0; t < 5 && s.sdk.getState()?.autoRetaliateEnabled !== false; t++) {
        await s.direct({ type: 'clickComponent', componentId: 151, reason: 'SDK' });
        await waitTicks(s, 1);
    }
}

type Spell = 'magic:fire_wave' | 'magic:fire_strike' | 'magic:wind_strike';
const SPELL_MAX: Readonly<Record<Spell, number>> = { 'magic:fire_wave': 20, 'magic:fire_strike': 8, 'magic:wind_strike': 2 };
/** A spell lands and its hit shows within this many ticks. Until then the hitpoints that the helper sees are too high. */
const SETTLE_TICKS = 8;
/**
 * The strongest spell that cannot kill a target with `hp` hitpoints (null: not hit yet), when a hit of up to `pending`
 * does not show yet. Null when no spell is safe: the target has 2 or fewer, or the pending hit must show first.
 */
export function woundSpell(hp: number | null, pending = 0): Spell | null {
    if (hp === null) return pending ? null : 'magic:fire_wave';
    return (Object.keys(SPELL_MAX) as Spell[]).find(spell => hp - pending - SPELL_MAX[spell] >= 1) ?? null;
}

const REGEN_TICKS = 100;
/**
 * The hitpoints of a target. The client learns them only from a hit, and an NPC heals 1 each 100 ticks (NpcType.ts
 * regenrate). So `low` is the fewest that the target can have now.
 */
export class TargetHp {
    hp: number | null = null;
    private at = 0;
    see(hp: number | null, tick: number, lastHit: number): void {
        if (hp !== null && hp !== this.hp) { this.hp = hp; this.at = tick; }
        else if (lastHit > this.at) this.at = lastHit;
    }
    low(tick: number): number | null { return this.hp === null ? null : this.hp + Math.max(0, Math.floor((tick - this.at) / REGEN_TICKS)); }
    reset(): void { this.hp = null; }
}

abstract class CampHelper {
    protected session: Session | null = null;
    protected stopFlag = false;
    protected task: Promise<void> | null = null;
    private lastCast = -99;
    private lastTarget = -1;
    private lastMax = 0;
    private lastEat = -99;
    private error: Error | null = null;

    constructor(readonly name: string, readonly post: { x: number; z: number }) {}

    protected abstract work(s: Session): Promise<void>;

    async start(): Promise<void> {
        const s = this.session = await openBot(this.name, {
            log: line => { if (!/^START |^RELEASE |^LOGOUT /.test(line)) console.log(`${this.name} ${line}`); },
            onStop: async (_s, reason) => {
                this.stopFlag = true;
                if (!/^no progress:/.test(reason)) this.error ??= Error(`${this.name} stopped: ${reason}`);
            },
        });
        await waitUntil(s, () => !!posOf(s) && Array.isArray(s.sdk.getState()?.inventory), { timeoutTicks: 8 });
        this.task = this.work(s).catch(err => { this.error ??= err instanceof Error ? err : Error(String(err)); });
    }

    lastError(): Error | null { return this.error; }

    /** Puts the staff on, keeps the helper at its post and lets it eat. False while it is not at the post. */
    protected async ready(s: Session): Promise<boolean> {
        const st = s.sdk.getState();
        const p = posOf(s);
        if (!st || !p) return false;
        const hp = st.skills?.find(k => k.name === 'Hitpoints');
        if (hp && hp.level <= hp.baseLevel * 0.5 && s.tick() - this.lastEat >= 3) {
            const food = st.inventory.find(i => isMeal(i.id));
            if (food) {
                this.lastEat = s.tick();
                await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
            }
        }
        const staff = st.inventory.find(i => i.id === FIRE_STAFF);
        if (staff) {
            await s.direct({ type: 'useInventoryItem', slot: staff.slot, optionIndex: 2, reason: 'SDK' });
            return false;
        }
        if (p.worldX === this.post.x && p.worldZ === this.post.z) return true;
        await s.direct({ type: 'walkTo', x: this.post.x, z: this.post.z, running: true, reason: 'SDK' });
        return false;
    }

    protected castReady(s: Session): boolean { return s.tick() - this.lastCast >= 5; }

    /** The largest hit on this target that may not show yet. */
    protected pending(s: Session, npcIndex: number): number {
        return npcIndex === this.lastTarget && s.tick() - this.lastCast < SETTLE_TICKS ? this.lastMax : 0;
    }

    /** The tick in which the last spell on this target was sure to have hit. */
    protected lastHit(npcIndex: number): number { return npcIndex === this.lastTarget ? this.lastCast + 4 : 0; }

    protected async cast(s: Session, npcIndex: number, spell: Spell): Promise<void> {
        this.lastCast = s.tick();
        this.lastTarget = npcIndex;
        this.lastMax = SPELL_MAX[spell];
        const n = s.sdk.getNearbyNpcs().find(m => m.index === npcIndex), p = posOf(s);
        if (process.env.AGI_TRACE) console.log(`CAST ${this.name} t=${s.tick()} ${spell} hp=${n?.hp} at=${n?.tileX},${n?.tileZ} me=${p?.worldX},${p?.worldZ} blood=${count(s, BLOOD_RUNE)} last=${s.sdk.getState()?.gameMessages?.at(-1)?.text ?? ''}`);
        await s.direct({ type: 'spellOnNpc', npcIndex, spellComponent: componentId(spell), reason: 'SDK' });
    }

    async close(): Promise<void> {
        this.stopFlag = true;
        await this.task?.catch(() => {});
        const s = this.session;
        this.session = null;
        if (s) await settle([s], !this.error, this.error?.message ?? 'helper complete', {
            log: line => { if (!/^START |^RELEASE |^LOGOUT |^RESULT /.test(line)) console.log(`${this.name} ${line}`); },
        });
    }
}

const npcAt = (s: Session, re: RegExp, near: { x: number; z: number }, r: number) =>
    s.sdk.getNearbyNpcs().filter(n => re.test(n.name) && cheb({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z }, near) <= r)
        .sort((a, b) => cheb({ x: a.tileX ?? a.x, z: a.tileZ ?? a.z }, near) - cheb({ x: b.tileX ?? b.x, z: b.tileZ ?? b.z }, near))[0];

export const CAPTAIN_SPAWN = { x: 3270, z: 3029 }, CAPTAIN_POST = { x: 3269, z: 3032 };

export class CaptainHelper extends CampHelper {
    private readonly target = new TargetHp();
    private hits = 0;
    private fireAt: number | null = null;
    private left = false;

    constructor(name: string) { super(name, CAPTAIN_POST); }

    /** The captain stands next to the helper with 2 hitpoints or fewer, and the helper can cast. */
    holds(): boolean {
        const s = this.session;
        const hp = this.hp;
        return !!s && !this.stopFlag && hp !== null && hp > 0 && hp <= 2 && this.castReady(s);
    }

    /** The fewest hitpoints that the captain can have, or null before the first hit. */
    get hp(): number | null { return this.session ? this.target.low(this.session.tick()) : null; }

    /** The helper leaves the captain, for good. Its session stays open. */
    async leave(): Promise<Session> {
        this.left = true;
        await this.task?.catch(() => {});
        if (!this.session || this.stopFlag) throw this.lastError() ?? Error(`${this.name} has no session`);
        return this.session;
    }

    /** Casts the last spell now. True when the server took it: the blood rune is gone. */
    async finish(): Promise<boolean> {
        const s = this.session;
        const n = s && npcAt(s, /^mercenary captain$/i, CAPTAIN_SPAWN, 10);
        if (!s || !n) return false;
        this.fireAt = s.tick();
        const runes = count(s, BLOOD_RUNE);
        await this.cast(s, n.index, 'magic:fire_wave');
        return await waitUntil(s, () => count(s, BLOOD_RUNE) < runes, { timeoutTicks: 3 });
    }

    protected async work(s: Session): Promise<void> {
        await retaliateOff(s);
        while (!this.stopFlag && !this.left) {
            const n = npcAt(s, /^mercenary captain$/i, CAPTAIN_SPAWN, 10);
            if (!n) { this.target.reset(); this.hits = 0; }
            else if (this.hits > 0) this.target.see(n.hp, s.tick(), this.lastHit(n.index));
            // After the last spell the captain fights the player for up to 8 ticks (player_combat.rs2:122).
            if (await this.ready(s) && n && this.castReady(s) && !(this.fireAt !== null && s.tick() - this.fireAt < 9)) {
                const spell = woundSpell(this.hp, this.pending(s, n.index));
                if (spell) { this.hits++; await this.cast(s, n.index, spell); }
            }
            await waitTicks(s, 1);
        }
    }
}

/** The two mercenaries that come within 10 tiles of the slave at (3302,3016) (m51_47.jm2); each wanders 3 tiles.
 *  In the order of the kills: the first one is the nearest to the slave most of the time. */
const SLAVE_GUARDS = [{ x: 3301, z: 3022 }, { x: 3296, z: 3018 }];
/** This one cannot reach the helper and is out of its sight there: a hit sends it to the far corner of its square. */
const FAR_GUARD = { x: 3288, z: 3018 };

/**
 * From this tile the helper sees every tile of the two squares within 10 tiles, and no mercenary can come next to it. A
 * helper that a mercenary fights cannot attack another one ("I'm already under attack!").
 */
export const GUARDS_POST = { x: 3295, z: 3024 };

export class MercenaryKiller extends CampHelper {
    private readonly index: (number | null)[] = SLAVE_GUARDS.map(() => null);
    private readonly targets = SLAVE_GUARDS.map(() => new TargetHp());
    private readonly deadAt = SLAVE_GUARDS.map(() => -9999);
    private kill = false;

    constructor(name: string) { super(name, GUARDS_POST); }

    /** Before this the helper only wounds the three mercenaries, so that the kills are quick. */
    startKills(): void { this.kill = true; }
    stopKills(): void { this.kill = false; }
    private get hp(): (number | null)[] { return this.targets.map(v => this.session ? v.low(this.session.tick()) : null); }
    /** Each has 2 hitpoints or fewer (one spell kills) or is dead. */
    wounded(): boolean { return this.hp.every((hp, i) => this.gone(i) || hp !== null && hp <= 2); }
    /** All are dead; each comes back after 100 ticks. */
    done(): boolean { return this.hp.every((_, i) => this.gone(i)); }
    state(): string { return `hp=${this.hp.join()} gone=${this.hp.map((_, i) => this.gone(i)).join()}`; }
    private gone(i: number): boolean { return !!this.session && this.session.tick() - this.deadAt[i]! < 95; }

    protected async work(s: Session): Promise<void> {
        await retaliateOff(s);
        while (!this.stopFlag) {
            const all = s.sdk.getNearbyNpcs().filter(m => /^mercenary$/i.test(m.name));
            SLAVE_GUARDS.forEach((spawn, i) => {
                const near = all.filter(m => !this.index.includes(m.index) && cheb({ x: m.tileX ?? m.x, z: m.tileZ ?? m.z }, spawn) <= 3);
                // The wander squares overlap, so the helper takes a mercenary only when no other one is in the square.
                if (this.index[i] === null && near.length === 1) this.index[i] = near[0]!.index;
                const n = all.find(m => m.index === this.index[i]);
                if (n) this.targets[i]!.see(n.hp, s.tick(), this.lastHit(n.index));
                else if (this.targets[i]!.hp !== null) {
                    this.targets[i]!.reset();
                    this.deadAt[i] = s.tick();
                    console.log(`MERC_DEAD ${i} t=${s.tick()}`);
                }
            });
            if (await this.ready(s) && this.castReady(s)) {
                const spellFor = (k: number): Spell | null => !all.some(m => m.index === this.index[k]) || this.targets[k]!.hp === 0 ? null
                    : this.kill ? 'magic:fire_wave' : woundSpell(this.hp[k]!, this.pending(s, this.index[k]!));
                const i = SLAVE_GUARDS.findIndex((_, k) => spellFor(k) !== null);
                const far = this.kill && i < 0 ? all.find(m => !this.index.includes(m.index) && cheb({ x: m.tileX ?? m.x, z: m.tileZ ?? m.z }, FAR_GUARD) <= 3) : undefined;
                if (i >= 0) await this.cast(s, this.index[i]!, spellFor(i)!);
                else if (far) await this.cast(s, far.index, 'magic:wind_strike');
            }
            await waitTicks(s, 1);
        }
    }
}
