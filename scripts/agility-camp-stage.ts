// Prepares one helper of the camp route (scripts/agility-camp-helpers.ts) once: it kills the Mercenary Captain, which gives
// quest stage 4 and the metal key, and goes to its post. The account needs The Tourist Trap started and Magic 75. Its pack
// holds the runes of the helper kit, food, waterskins and a Shantay pass. It wears no weapon and no armour.
// Usage: bun scripts/agility-camp-stage.ts <account> [--inside]   --inside: the post of the guard helper in the camp
import { finish, openBot } from '../packages/core/src/bot';
import { componentId } from '../packages/core/src/logout';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { CAPTAIN_POST, GUARDS_POST } from './agility-camp-helpers';
import { CHALLENGE, CHALLENGE_PATS } from './agility-camp-player';
import { AGILITY_TOOLS } from './agility-specialist';
import { openQuest } from './generated/quest-lib';

const METAL_KEY = 1839, GATE = { id: 2673, x: 3273, z: 3029 }, CAPTAIN = /^mercenary captain$/i;
const [bot, ...flags] = process.argv.slice(2);
if (!bot || flags.some(f => f !== '--inside')) { console.log('usage: agility-camp-stage.ts <account> [--inside]'); process.exit(2); }
const inside = flags.includes('--inside');
const s = await openBot(bot);
const at = () => { const p = s.sdk.getState()?.player; return { x: p?.worldX ?? 0, z: p?.worldZ ?? 0 }; };
let ok = false, note = '';
try {
    const q = await openQuest({ session: s, burst: true, cap: 2500, eatAt: 40, lumbridgeOk: true });
    if ((s.sdk.getState()?.equipment ?? []).length > 0 && inside) throw Error('take off all worn items: a guard in the camp arrests an armed helper');
    if (at().x < 3274 || !q.has(METAL_KEY)) await AGILITY_TOOLS.walkNear(s, CAPTAIN_POST, 3, 900, { ignoreHunters: true });
    for (let talk = 0; talk < 4 && !q.has(METAL_KEY); talk++) {
        const last = () => /guards gather around to watch/i.test(JSON.stringify(s.sdk.getDialog() ?? ''));
        for (let t = 0; t < 60 && !q.dialogOpen(); t++) {
            await q.guard('captain');
            const n = q.npc(CAPTAIN);
            if (n && t % 6 === 0) await q.talkTo(n);
            await waitTicks(s, 1);
        }
        if (!last()) await q.converse(CHALLENGE_PATS, last, 40, true, CHALLENGE);
        if (!last()) continue;
        await s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' });
        // The captain fights this account now, so its spells may hit him and the kill counts for it.
        for (let t = 0; t < 200 && !q.has(METAL_KEY); t++) {
            await q.guard('fight');
            const n = q.npc(CAPTAIN);
            if (n && t % 5 === 1) await s.direct({ type: 'spellOnNpc', npcIndex: n.index, spellComponent: componentId('magic:fire_wave'), reason: 'SDK' });
            await waitTicks(s, 1);
        }
    }
    if (!q.has(METAL_KEY)) throw Error('no metal key');
    console.log(`METAL_KEY t=${s.tick()}`);
    for (let t = 0; inside && t < 60 && at().x < 3274; t++) {
        if (t % 8 === 0) {
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            await s.direct({ type: 'interactLoc', x: GATE.x, z: GATE.z, locId: GATE.id, optionIndex: 1, reason: 'SDK' });
        }
        await waitTicks(s, 1);
    }
    const post = inside ? GUARDS_POST : CAPTAIN_POST;
    await waitUntil(s, () => !q.dialogOpen(), { timeoutTicks: 5 });
    await AGILITY_TOOLS.walkNear(s, post, 0, 80, { ignoreHunters: true });
    ok = at().x === post.x && at().z === post.z;
    note = `camp helper ready at=${at().x},${at().z} hp=${s.sdk.getSkill('Hitpoints')?.level}`;
} catch (e) { note = e instanceof Error ? e.message : String(e); }
await finish([s], ok, note);
