// Helper accounts at the desert mining camp of The Tourist Trap, for the Agility specialist.
//   CaptainHelper: an account with the quest complete. It holds the Mercenary Captain at a few hitpoints, and its last
//     spell flies when the player ends the challenge, so the captain dies while he fights the player and the player gets
//     the metal key (mercenary_captain.rs2 ai_queue3).
//   MercenaryMage: an account of any quest state outside the rocks. It kills the mercenary that jails a player who fails
//     at the slave's lock (mining_slave.rs2:116).
import { openBot, settle } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { componentId } from '../packages/core/src/logout';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';

const MIND_RUNE = 558, BLOOD_RUNE = 565, FIRE_STAFF = 1387;
const FOOD: readonly number[] = [385, 379, 373];
export const CAMP_RUNES = { air: 556, mind: MIND_RUNE, blood: BLOOD_RUNE, fireStaff: FIRE_STAFF } as const;

const posOf = (s: Session) => s.sdk.getState()?.player;
const cheb = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const count = (s: Session, id: number) => (s.sdk.getState()?.inventory ?? []).filter(i => i.id === id).reduce((n, i) => n + i.count, 0);

abstract class CampHelper {
    protected session: Session | null = null;
    protected stopFlag = false;
    protected task: Promise<void> | null = null;
    private lastCast = -99;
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
            const food = st.inventory.find(i => FOOD.includes(i.id));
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

    protected async cast(s: Session, npcIndex: number, spell: 'magic:fire_wave' | 'magic:wind_strike'): Promise<void> {
        this.lastCast = s.tick();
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

export const CAPTAIN_SPAWN = { x: 3270, z: 3029 };

export class CaptainHelper extends CampHelper {
    /** The hitpoints of the captain as the helper sees them, or null. */
    hp: number | null = null;
    private hits = 0;
    private fireAt: number | null = null;

    constructor(name: string) { super(name, { x: 3269, z: 3032 }); }

    /** The captain stands next to the helper with 2 hitpoints or fewer, and the helper can cast. */
    holds(): boolean {
        const s = this.session;
        return !!s && !this.stopFlag && this.hp !== null && this.hp > 0 && this.hp <= 2 && this.castReady(s);
    }

    /** Casts the last spell now. True when the rune is gone one tick later. */
    async finish(): Promise<boolean> {
        const s = this.session;
        const n = s && npcAt(s, /^mercenary captain$/i, CAPTAIN_SPAWN, 10);
        if (!s || !n) return false;
        const runes = count(s, BLOOD_RUNE);
        this.fireAt = s.tick();
        await this.cast(s, n.index, 'magic:fire_wave');
        await waitTicks(s, 1);
        const flew = count(s, BLOOD_RUNE) < runes;
        console.log(`CAPTAIN_LAST_SPELL t=${s.tick()} flew=${flew} hp=${n.hp} captain=${n.tileX},${n.tileZ}`);
        return flew;
    }

    protected async work(s: Session): Promise<void> {
        while (!this.stopFlag) {
            const n = npcAt(s, /^mercenary captain$/i, CAPTAIN_SPAWN, 10);
            if (!n) { this.hp = null; this.hits = 0; }
            else if (n.hp !== null && this.hits > 0) this.hp = n.hp;
            // After the last spell the captain fights the player for up to 8 ticks (player_combat.rs2:122).
            if (await this.ready(s) && n && this.castReady(s) && !(this.fireAt !== null && s.tick() - this.fireAt < 9)) {
                if (this.hp === null || this.hp > 22) { this.hits++; await this.cast(s, n.index, 'magic:fire_wave'); }
                else if (this.hp > 2) { this.hits++; await this.cast(s, n.index, 'magic:wind_strike'); }
            }
            await waitTicks(s, 1);
        }
    }
}

export class MercenaryMage extends CampHelper {
    /** The tick of the last kill on the helper's own clock. */
    deadAt = -9999;
    private kill = false;
    private hp: number | null = null;
    private hits = 0;
    private index: number | null = null;

    constructor(name: string, post: { x: number; z: number }, readonly spawn: { x: number; z: number }) { super(name, post); }

    /** From now on kill the mercenary; before, the helper only wounds him. */
    startKills(): void { this.kill = true; }
    dead(): boolean { return !!this.session && this.session.tick() - this.deadAt < 95; }
    state(): string { return `${this.name} hp=${this.hp} dead=${this.dead()}`; }

    protected async work(s: Session): Promise<void> {
        while (!this.stopFlag) {
            // The two mercenaries can meet, so the helper keeps the one that it saw alone at this spawn.
            if (this.index === null) {
                const here = s.sdk.getNearbyNpcs().filter(m => /^mercenary$/i.test(m.name) && cheb({ x: m.tileX ?? m.x, z: m.tileZ ?? m.z }, this.spawn) <= 3);
                if (here.length === 1) this.index = here[0]!.index;
            }
            const n = s.sdk.getNearbyNpcs().find(m => m.index === this.index && /^mercenary$/i.test(m.name));
            if (!n) {
                if (this.hits > 0 && this.hp !== null) { this.deadAt = s.tick(); console.log(`MERC_DEAD ${this.name} t=${s.tick()}`); }
                this.hp = null; this.hits = 0;
            } else if (n.hp !== null && this.hits > 0) this.hp = n.hp;
            if (await this.ready(s) && n && this.castReady(s)) {
                if (this.hp === null || this.hp > 20 || this.kill && this.hp > 0) { this.hits++; await this.cast(s, n.index, 'magic:fire_wave'); }
            }
            await waitTicks(s, 1);
        }
    }
}

/** South of the rocks: reaches the mercenary at (3296,3018). */
export const mercenaryMageSouth = (name: string) => new MercenaryMage(name, { x: 3306, z: 3008 }, { x: 3296, z: 3018 });
/** East of the rocks: reaches the mercenary at (3301,3022). */
export const mercenaryMageEast = (name: string) => new MercenaryMage(name, { x: 3311, z: 3016 }, { x: 3301, z: 3022 });
