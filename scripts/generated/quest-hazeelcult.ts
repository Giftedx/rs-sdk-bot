// Hazeel Cult (good side): enter Ceril's house from the exterior south door, west of the Ardougne
// zoo. Ordinary quest-sweep accounts keep their combat kit. Reward: 1 QP, 1,500 Thieving XP before 25x, 2,005 coins
// (quest_hazeelcult.rs2:169-175).
// Varp %hazeelcultquest (223): 2 after Ceril (ceril_carnillean.rs2:8-31), 3 then 4 after Clivet when the bot refuses to
// join (clivet.rs2:147-158,228-272; side 0 = good), 6 when Alomone dies (alomone.rs2:100-123, he drops the armour), 7
// after the armour goes to Ceril upstairs (ceril_carnillean.rs2:108-139), complete after the cupboard search with Ceril
// and Jones near (quest_hazeelcult.rs2:84-122). %hazeelcult_valves (224): the raft goes to the hideout end only when all 5
// valve bits are set (quest_hazeelcult.rs2:11-70): valve 3 turns left, the other 4 turn right.
// The good side needs one raft trip; the evil side needs two hideout visits and the house chest, so it is longer.
import { openQuest, type PlanToken } from './quest-lib';
import { questFlags } from '../../packages/core/src/quest-status';
import { canSessionLootGroundItem } from '../../packages/core/src/loot';

/** The stage that Ceril's answer shows (ceril_carnillean.rs2): 2 also stands for 3 (Clivet, no decision yet). At 6
 *  Alomone is dead and the player has no armour. At 7 the armour is back and only the cupboard is left. Bench cases
 *  extra:sweep-hazeelcult-resume-4, extra:sweep-hazeelcult-resume-6 and extra:sweep-hazeelcult-resume-7. */
export const cerilStage = (said: (re: RegExp) => boolean): 2 | 4 | 6 | 7 | undefined =>
    said(/i owe you nothing/i) ? 7 : said(/what are you waiting for/i) ? 6 : said(/had any luck yet/i) ? 4
        : said(/see what i can do|recovering my armour/i) ? 2 : undefined;

type Entry = {
    lvl(): number;
    near(x: number, z: number, tolerance: number): boolean;
    npc(re: RegExp): { reachable?: boolean } | undefined;
    walk(label: string, points: {x:number;z:number;tol:number}[]): Promise<void>;
    openDoor(label: string, x: number, z: number): Promise<void>;
    waitUntil(f: () => boolean, ticks: number): Promise<boolean>;
    observeEntry?(stage: string): void;
    probeEntry?(): Promise<void>;
    fail(why: string): Promise<never>;
};
// m40_51.jm2: loc_1533 at 0_40_51_5_8, angle 3. Collision has a
// north/south wall between z=3271 and z=3272; distance alone cannot prove entry. Ceril wanders through his south
// door: the talk starts from whichever side the client can path to him on, so a reachable Ceril ends the entry at any
// stage, and a bot inside with Ceril outside goes back out through the door.
export async function enterCerilHouse(q: Entry): Promise<void> {
    const reachable = () => q.lvl() === 0 && q.npc(/^ceril carnillean$/i)?.reachable === true;
    q.observeEntry?.('before');
    if (reachable()) return;
    await q.walk('Ceril exterior', [{x:2565,z:3271,tol:0}]);
    q.observeEntry?.('exterior');
    if (reachable()) return;
    await q.openDoor('Ceril south door', 2565, 3272);
    q.observeEntry?.('door');
    await q.walk('Ceril interior', [{x:2565,z:3273,tol:0}]);
    q.observeEntry?.('interior');
    if (await q.waitUntil(() => { q.observeEntry?.('waiting'); return reachable(); }, 12)) return;
    await q.openDoor('Ceril south door out', 2565, 3272);
    await q.walk('Ceril exterior again', [{x:2565,z:3271,tol:0}]);
    q.observeEntry?.('exterior again');
    if (await q.waitUntil(() => { q.observeEntry?.('waiting outside'); return reachable(); }, 12)) return;
    q.observeEntry?.('deadline');
    await q.probeEntry?.();
    await q.fail('Ceril entry unreachable');
}

const CERIL = { x: 2565, z: 3271 };
const CERIL_UP = { x: 2573, z: 3268 };
const VALVES = [
    { id: 2845, x: 2572, z: 3263, op: 2 },     // sewervalve2
    { id: 2844, x: 2562, z: 3247, op: 2 },     // sewervalve1
    { id: 2846, x: 2585, z: 3245, op: 1 },     // sewervalve3 turns left
    { id: 2847, x: 2597, z: 3263, op: 2 },     // sewervalve4
    { id: 2848, x: 2609, z: 3243, op: 2 },     // sewervalve5
];
const CAVE = { id: 2852, x: 2585, z: 3233 };          // -> 0_40_151_10_18 = 2570,9682
const RAFT = { id: 2849, x: 2567, z: 9679 };
const RAFT_END = { id: 2849, x: 2606, z: 9693 };      // any other raft -> 2567,9680
const CAVE_STAIRS = { id: 2853, x: 2570, z: 9683 };   // -> 0_40_50_27_37 = 2587,3237
const HOUSE_STAIRS = { x: 2568, z: 3268 };
const CUPBOARD = { x: 2573, z: 3267 };
const ITEM = { armour: 2405 };
// quest_hazeelcult.rs2:86-120 has exact 28 dialog pages (86..87, 94..113, 115..120) before queue(hazeelcult_quest_complete).
const CUPBOARD_PLAN: readonly PlanToken[] = Array(28).fill('R');

async function main() {
const q = await openQuest({ cap: 3000, food: [385,379], burst: true });
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const z = () => q.pos()?.worldZ ?? 0;
    const lv = () => q.lvl();
    const loc = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? l;
    const dlg = (): string => { const d: any = q.s.sdk.getDialog(); return d?.isOpen ? [d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].join(' ') : ''; };
    const ground = (id: number): any => (q.st()?.groundItems ?? []).filter((g: any) => g.id === id && canSessionLootGroundItem(q.s, g)).sort((a: any, b: any) => q.cheb(a.x, a.z) - q.cheb(b.x, b.z))[0];

    // Diagnostic only: snapshot the published route observation and one real OP dispatch.
    const observeEntry = (stage: string) => {
        const st = q.st(), client: any = q.s.client;
        const candidates = (st?.nearbyNpcs ?? []).filter((n: any) => n.id === 885 || /ceril|carnillean/i.test(n.name ?? ''));
        console.log('CERIL_ENTRY ' + JSON.stringify({stage, tick: st?.tick, revision: st?.revision,
            player: q.pos() && {x:q.pos().worldX,z:q.pos().worldZ,level:q.lvl()}, sceneLevel:client.minusedlevel,
            selected:q.npc(/^ceril carnillean$/i) ?? null,
            candidates:candidates.map((n: any) => {
                const entity = client.npc?.[n.index];
                return {...n, reachable:n.reachable ?? 'unknown',
                    route:entity ? {x:client.mapBuildBaseX + entity.routeX?.[0],z:client.mapBuildBaseZ + entity.routeZ?.[0]} : null};
            }), nearbyNames:(st?.nearbyNpcs ?? []).map((n:any)=>({id:n.id,index:n.index,name:n.name})),
            doors:q.locs().filter((l:any)=>l.x>=2563&&l.x<=2567&&l.z>=3269&&l.z<=3274),
            feedback:st?.opFeedback ?? null, dialog:q.s.sdk.getDialog()}));
    };
    let stage = q.has(ITEM.armour) ? 6 : 0;
    if (!stage) {
    await enterCerilHouse({...q, observeEntry, probeEntry:async()=>{
        const n=q.npc(/^ceril carnillean$/i);
        if(!n){console.log('CERIL_PROBE '+JSON.stringify({outcome:'absent',tick:q.st()?.tick}));return;}
        const before=q.st()?.revision;
        const reply=await q.talkTo(n);
        const dialog=await q.waitUntil(()=>q.dialogOpen(),8);
        console.log('CERIL_PROBE '+JSON.stringify({index:n.index,id:n.id,beforeRevision:before,reply,dialog}));
        observeEntry('probe-result');
    }});
    q.milestone('house-entry');
    if (process.env.Q_STOP_AFTER_ENTRY === '1') await q.fail('interrupted house entry');
    // 1. Ceril: "What's wrong?", "Yes, of course, I'd be happy to help." sets 2. A resumed quest reads its stage from him.
    await q.talk('ceril', /^ceril carnillean$/i, [/what's wrong/i, /yes, of course/i], () => !!cerilStage(q.sawText), CERIL, 80);
    stage = cerilStage(q.sawText)!;
    q.milestone(2);
    }

    if (!q.has(ITEM.armour) && stage < 7) {
    // 2. The 5 sewer valves (sewervalve3 left, rest right): walking/clicking next loc closes the valve ~mesbox automatically.
    //    They keep their places, so a player who killed Alomone does not turn them again.
    if (stage < 6) {
        for (const [i, v] of VALVES.entries()) {
            await q.walk(`to valve ${i}`, [{ x: v.x, z: v.z, tol: 4 }]);
            await q.step(`valve ${i}`, () => q.opLoc(loc(v), v.op), () => /large metal valve/i.test(dlg()), 10, 4);
        }
        q.milestone('valves');
    }

    // 3. The cave; Clivet sets 4 (good side) before jumping onto the raft and deleting himself.
    await q.walk('to cave', [{ x: CAVE.x, z: CAVE.z + 1, tol: 1 }]);
    await q.step('cave', () => q.opLoc(loc(CAVE), 1), () => z() > 9000, 10, 4);
    if (stage < 4) {
        if (!q.npc(/^clivet$/i)) await q.waitUntil(() => !!q.npc(/^clivet$/i), 130);
        await q.talk('clivet', /^clivet$/i, [/what do you mean/i, /you're crazy/i], () => q.msgCount(/never find us/i) > 0, { x: 2566, z: 9683 }, 120, true);
    }
    q.milestone(4);

    // 4. The raft to the hideout end, kill Alomone, take the armour (6). His death counts without his talk, and he drops
    //    the armour again at 6 for a player who has none (alomone.rs2:112-123).
    await q.step('raft', () => q.opLoc(loc(RAFT), 1), () => q.near(2606, 9692, 4), 12, 4);
    await q.walk('to alomone', [{ x: 2609, z: 9670, tol: 6 }]);
    const alo = (): any => q.npc(/^alomone$/i);
    for (let t = 0; t < 120 && !ground(ITEM.armour); t++) {
        await q.guard('alomone');
        const a = alo();
        const c: any = (q.pos() as any)?.combat;
        if (a && (!c?.inCombat || c.targetIndex !== a.index || t % 5 === 0)) await q.attackNpc(a);
        await q.waitTicks(1);
    }
    await q.step('armour', () => { const g = ground(ITEM.armour); return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }) : q.waitTicks(1); }, () => q.has(ITEM.armour), 12, 6);
    q.milestone(6);
    }

    // 5. A raft back to the cave mouth, the stairs out (clicking stairs clears the raft mesbox), upstairs to Ceril (7).
    if (z() > 9000) {
        await q.walk('to end raft', [{ x: RAFT_END.x, z: RAFT_END.z - 1, tol: 1 }]);
        await q.step('raft back', () => q.opLoc(loc(RAFT_END), 1), () => q.near(2567, 9680, 3), 12, 4);
        await q.step('cave stairs', () => q.opLoc(loc(CAVE_STAIRS), 1), () => z() < 9000, 10, 4);
    }
    if (stage < 7) await q.walk('to house', [{ x: 2577, z: 3231, tol: 4 }, { x: 2565, z: 3233, tol: 4 }]);
    // The hall north of the stairs, their only side (3 tiles long, forceapproach). A wall and the door at 2567,3271 part
    // the hall from the sitting room, where Ceril's talk ends.
    await q.walk('to house stairs', [{ x: HOUSE_STAIRS.x, z: HOUSE_STAIRS.z + 3, tol: 0 }]);
    const stairs = () => q.findLoc(l => l.x === HOUSE_STAIRS.x && l.z === HOUSE_STAIRS.z && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text)));
    await q.climb('house stairs', stairs, /climb-up/i, () => lv() === 1);
    await q.openDoor('upstairs door', 2572, 3268);
    if (stage < 7) await q.talk('ceril up', /^ceril carnillean$/i, [], () => !q.has(ITEM.armour) && q.sawText(/don't darken my doorstep|smirks at you/i), CERIL_UP, 80, true);
    await q.s.direct({ type: 'closeModal', reason: 'SDK' });     // the "kind of completed" quest scroll (:159-167)
    q.milestone(7);

    // 6. The cupboard: open it, search it with Ceril and Jones near; burst the 28-page ending cutscene.
    const cb = () => q.findLoc(l => l.x === CUPBOARD.x && l.z === CUPBOARD.z);
    await q.step('open cupboard', () => { const k = cb(); return k ? q.opLoc(k, q.opIndex(k, /^open$/i)) : q.waitTicks(1); }, () => (cb()?.optionsWithIndex ?? []).some((o: any) => /search/i.test(o.text)), 8, 4);
    await q.step('search cupboard', () => { const k = cb(); return k ? q.opLoc(k, q.opIndex(k, /search/i)) : q.waitTicks(1); }, () => q.dialogOpen() || questDone, 8, 4);
    await q.converse([], () => questDone, 60, true, CUPBOARD_PLAN);
    const complete = () => questFlags(q.s.client)?.some(f => f.name === 'Hazeel Cult' && f.state === 'complete') === true;
    if (!await q.waitUntil(() => questDone && complete(), 10)) await q.fail('Hazeel completion flag unobserved');
    q.milestone(100);
    off();
    await q.end(questDone, 'qp=1');
} catch (e) { await q.fail(String(e)); }
}

if (import.meta.main || (globalThis as {QUEST_SESSION?:unknown}).QUEST_SESSION) await main();
