// Steal food from the Ardougne baker's stall for 300 game ticks without being attacked. Preset cake_stall
// (2669,3310,0, Thieving 5): the tucked tile east of the east stall. The thief steals there with stealAtBakerTuck: the
// Baker within 5 tiles with line of sight only refuses the steal, and the click waits while a guard sees the tile
// (skill_thieving stealing.rs2).
import { openBot, finish, countItems, sessionDied } from '../../packages/core/src/bot';
import { waitTicks } from '../../packages/core/src/ticks';
import { stealAtBakerTuck } from '../../packages/workers/src/gather/baker-tuck';

const RUN_TICKS = 300;
const CAKE = /^cake$/i;
const BREAD = /^bread$/i;
const CHOC = /^chocolate slice$/i;

const s = await openBot(process.argv[2]!).catch(e => finish([], false, `login: ${String(e)}`));
try {
    await waitTicks(s, 5);
    const xp = () => s.sdk.getSkillXp('Thieving') ?? 0;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const food = () => ({ cake: countItems(s, CAKE), bread: countItems(s, BREAD), choc: countItems(s, CHOC) });
    const xp0 = xp();
    const hp0 = hp();
    const f0 = food();
    const t0 = s.tick();

    let hpMin = hp0;
    let died = false;
    // A death is the server's (sessionDied): a blank state in a disconnect reads HP 0 and no position.
    const life0 = (({ isDead, respawnCount, lifeId }: any = {}) => ({ isDead, respawnCount, lifeId }))(s.sdk.getState()?.player);
    const off = s.onTick(() => {
        hpMin = Math.min(hpMin, hp());
        if (sessionDied(life0, s.sdk.getState()?.player)) died = true;
    });
    let lastFail = '';
    let r = { stolen: 0, refused: 0, guardTicks: 0, why: '' as string };
    try {
        r = await stealAtBakerTuck(s, { done: () => died || hpMin < hp0, deadline: t0 + RUN_TICKS });
    } catch (e) {
        lastFail = String(e).slice(0, 60);
    }
    off();

    const ticks = s.tick() - t0;
    const f = food();
    const cakes = f.cake - f0.cake, bread = f.bread - f0.bread, choc = f.choc - f0.choc;
    const n = cakes + bread + choc;
    console.log(`RATE thieving ${xp() - xp0} ${ticks}`);
    console.log(`FOOD ${cakes} ${bread} ${choc} ${ticks}`);
    const attacked = hpMin < hp0;
    const p = s.sdk.getState()?.player;
    const detail = `food=${n} cakes=${cakes} bread=${bread} choc=${choc} xp=${xp() - xp0} ticks=${ticks} hp0=${hp0} hpMin=${hpMin} `
        + `died=${died} tries=${r.stolen + r.refused} steals=${r.stolen} refused=${r.refused} guardTicks=${r.guardTicks} end=${r.why} at=${p?.worldX},${p?.worldZ}`;
    const ok = n >= 6 && !attacked && !died;
    const why = died ? 'died' : attacked ? 'attacked (hitpoints fell)' : `only ${n} food`;
    await finish([s], ok, ok ? detail : `${why} ${detail} last=${lastFail}`);
} catch (e) { await finish([s], false, String(e)); }
