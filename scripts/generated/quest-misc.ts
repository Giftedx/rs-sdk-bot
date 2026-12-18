// Throne of Miscellania from preset quest_misc (north of King Vargas's throne room door, level 1 of the Miscellania
// castle; every skill 99; Heroes' Quest and The Fremennik Trials done; an iron sickle worn; helper items
// below). Reward: 1 QP (quest_misc.rs2:1-6). Server truth: quests/quest_misc/scripts/*.rs2.
// %misc_quest (varp 359, quest_misc.constant): King Vargas 10 (king_vargas.rs2:42-59; the approval is set to 32 of
// 127), Queen Sigrid 20 (queen_sigrid.rs2:56-81), the King 30 (king_vargas.rs2:76-88), Sigrid 40 (:83-96), Prince Brand's
// anthem 50 (prince_brand.rs2:22-36), Advisor Ghrim's correction 60 (advisor_ghrim.rs2:36-46), Sigrid's treaty 70
// (queen_sigrid.rs2:131-145), the King 80 (king_vargas.rs2:102-109), the giant pen 90 (:117-126); the King queues the
// completion when Princess Astrid has agreed (%misc_affection 40) and the approval is 96 or more (:139-168).
// Princess Astrid (male player, princess_astrid.rs2): 3 sets of 3 talks; each talk asks the next open question, and
// the 3 right answers come in a random order with a fourth nonsense option (misc_quest.rs2:28-48). Set 1 also needs
// flowers and the dance emote in her room, set 2 a bow, set 3 the blow-kiss emote and a ring (:622-766).
// The approval: each herb weeded in the garden by the castle adds 1 (area_miscellania/scripts/weed_herbs.rs2), with
// no decay before the quest ends (managing_miscellania.rs2:148-150).
// MI_FROM=<stage> starts at a debug preset (packages/practice/src/presets-long.ts). The sweep's resume
// (packages/workers/src/quest/resume.ts miscJournalStage) or MI_STAGE=<stage> picks the part from the journal and skips
// each peace talk already done; a second weeding stops on the gardener's full-approval line. Benches:
// extra:sweep-misc-resume-*.
import { openQuest, readQuestJournalStage } from './quest-lib';
import { MISC_SUPPORTED, miscJournalStage } from '../../packages/workers/src/quest/resume';
import { componentId } from '../../packages/core/src/logout';
import { loadTravel } from '../../packages/core/src/travel';
import { walkRoute } from '../../packages/core/src/walk';

const ITEM = { flowers: 2472, bow: 841, ring: 1635, bar: 2351, logs: 1511, anthemBad: 3894, anthemGood: 3895, treaty: 3896, nib: 3897, pen: 3898 };
const KING = { x: 2501, z: 3859 };                          // level 1
const ASTRID = { x: 2502, z: 3868 };                        // level 1
const BRAND = { x: 2502, z: 3852 };                         // level 1
const GHRIM = { x: 2499, z: 3857 };                         // level 1
const DOOR_S = { x: 2506, z: 3857 };                        // misc_ulby_throneroomdoor
const DOOR_N = { x: 2506, z: 3863 };
const STAIRS_N = { id: 1742, x: 2505, z: 3871 };            // level 0 <-> level 1 (1743)
const STAIRS_S = { id: 1742, x: 2505, z: 3848 };
const SIGRID = { x: 2612, z: 3877 };                        // level 1 of the Etceteria castle
const SIG_STAIRS = { id: 1738, x: 2613, z: 3867 };          // level 0; the top is 2614,3867 (1740)
const SIG_DOOR = { x: 2615, z: 3870 };                      // level 1
const DERRIK = { x: 2551, z: 3897 };
const HERBS = [4677, 4678, 4679];                           // misc_heather_light/normal/dark; 2524-2530, 3847-3855
const EMOTE = { dance: 'controls:com_18', kiss: 'controls:com_45' };
const NEED = 64;                                            // approval 32 -> 96

const STAGES = ['start', 'weed', 'peace', 'pen'];
const from = (s: string) => STAGES.indexOf(FROM) <= STAGES.indexOf(s);



const q = await openQuest({ cap: 4000, burst: true });
// The resume stage: %misc_quest plus the Astrid and approval flags (resume.ts miscJournalStage); 0 on a fresh start.
const RESUME = q.stageFrom('MI_STAGE');
const QV = RESUME - (RESUME % 10);
const supported = (RESUME % 10 & MISC_SUPPORTED) !== 0;
const FROM = process.env.MI_FROM ?? (QV === 0 ? 'start' : QV < 20 ? 'weed' : QV < 70 ? 'peace' : 'pen');
try {
    let questDone = false;
    const seen = new Set<string>();
    let weeded = 0;
    const off = q.s.onTick(() => {
        if (q.msgCount(/quest complete/i) > 0) questDone = true;
        for (const m of (q.st()?.gameMessages ?? [])) {
            if (m.type !== 0 || !/weed some herbs/i.test(m.text)) continue;
            const k = `${m.tick}:${m.text}`;
            if (!seen.has(k)) { seen.add(k); weeded++; }
        }
    });
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const lv = () => q.lvl();
    const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 20); };
    const stairs = (l: { id: number; x: number; z: number }) => q.findLoc((k: any) => Math.abs(k.x - l.x) <= 1 && Math.abs(k.z - l.z) <= 1 && /stair/i.test(k.name)) ?? l;
    const climb = async (label: string, l: { id: number; x: number; z: number }, re: RegExp, toLevel: number) => {
        await q.climb(label, () => stairs(l), re, () => lv() === toLevel, 5);
    };
    // Miscellania castle: level 1 <-> level 0 by the north stairs.
    const down = async () => { if (lv() === 0) return; await leave(true); await q.walk('to stairs n', [{ x: STAIRS_N.x - 1, z: STAIRS_N.z, tol: 1 }]); await climb('stairs down', STAIRS_N, /climb-down/i, 0); };
    const up = async () => { if (lv() === 1) return; await q.walk('to stairs n', [{ x: STAIRS_N.x - 1, z: STAIRS_N.z, tol: 1 }]); await climb('stairs up', STAIRS_N, /climb-up/i, 1); };
    // The throne room (x 2499-2510, z 3857-3863, level 1) has a door in its north wall (2506,3863) and one in its south
    // wall (2506,3857). Each op walks the player through and shuts it (~open_and_close_door); from outside the guard
    // within 1 tile is asked first until %misc_quest > 0 (misc_door_guard.rs2:1-8).
    const inRoom = () => lv() === 1 && z() >= 3857 && z() <= 3863;
    const pass = async (label: string, d: { x: number; z: number }, side: () => boolean) => {
        const inner = d.z;
        const outer = d.z === DOOR_N.z ? d.z + 1 : d.z - 1;
        await q.walk(`${label} approach`, [{ x: d.x, z: inRoom() ? inner : outer, tol: 0 }]);
        await q.step(label, async () => { await closeDlg(); const l = q.locAt(d.x, d.z); return l ? q.opLoc(l, q.opIndex(l, /open/i)) : q.waitTicks(1); }, side, 8, 6);
    };
    const throne = async () => {
        await up();
        if (inRoom()) return;
        if (z() >= 3864) await pass('throne door n', DOOR_N, inRoom);
        else await pass('throne door s', DOOR_S, inRoom);
    };
    const leave = async (north: boolean) => {
        if (!inRoom()) return;
        if (north) await pass('out door n', DOOR_N, () => z() >= 3864);
        else await pass('out door s', DOOR_S, () => z() <= 3856);
    };
    const king = async (label: string, pats: RegExp[], ok: () => boolean) => {
        await throne();
        await q.talk(label, /king vargas/i, pats, ok, KING, 120);
        await closeDlg();
    };
    const sigrid = async (label: string, pats: RegExp[], ok: () => boolean) => {
        await down();
        await q.walk('to etceteria', [{ x: SIG_STAIRS.x - 1, z: SIG_STAIRS.z, tol: 1 }]);
        await climb('sigrid stairs up', SIG_STAIRS, /climb-up/i, 1);
        // Her room's south door (loc 1512, north wall of 2615,3870) is shut on a fresh server and stays open once opened.
        if (!q.locAt(SIG_DOOR.x, SIG_DOOR.z) || q.shutAt(SIG_DOOR.x, SIG_DOOR.z)) {
            await q.walk('sigrid door', [{ ...SIG_DOOR, tol: 0 }]);
            await q.openDoor('sigrid door', SIG_DOOR.x, SIG_DOOR.z);
            await q.walk('sigrid room', [{ x: SIG_DOOR.x, z: SIG_DOOR.z + 1, tol: 0 }]);
        }
        await q.talk(label, /queen sigrid/i, pats, ok, SIGRID, 120);
        await closeDlg();
        if (!q.locAt(SIG_DOOR.x, SIG_DOOR.z) || q.shutAt(SIG_DOOR.x, SIG_DOOR.z)) {
            await q.walk('sigrid door out', [{ x: SIG_DOOR.x, z: SIG_DOOR.z + 1, tol: 0 }]);
            await q.openDoor('sigrid door out', SIG_DOOR.x, SIG_DOOR.z);
            await q.walk('sigrid landing', [{ ...SIG_DOOR, tol: 0 }]);
        }
        await q.walk('sigrid stairs top', [{ x: 2614, z: 3868, tol: 1 }]);
        await climb('sigrid stairs down', { id: 1740, x: 2614, z: 3867 }, /climb-down/i, 0);
    };
    const emote = async (label: string, comp: string, reply: RegExp) => {
        if (!q.near(ASTRID.x, ASTRID.z, 8)) await q.walk(`${label} spot`, [{ ...ASTRID, tol: 3 }]);
        await q.step(label, async () => { await closeDlg(); return q.s.direct({ type: 'clickComponent', componentId: componentId(comp), reason: 'SDK' }); }, () => q.sawText(reply), 6, 4);
        await closeDlg();
    };
    const give = async (label: string, item: number, reply: RegExp) => {
        if (!q.has(item)) await q.fail(`missing ${label} item ${item}`);
        await q.step(label, async () => { await closeDlg(); const n = q.npc(/princess astrid/i); return n ? q.useOnNpc(item, n) : q.walk('astrid', [{ ...ASTRID, tol: 2 }]); },
            () => q.dialogOpen() || !q.has(item), 10, 4);
        await q.converse([/^yes$/i], () => !q.has(item) && q.sawText(reply) && !q.dialogOpen(), 30);
        if (q.has(item)) await q.fail(label);
        await closeDlg();
    };
    // One Astrid talk per call; stops on the reply that shows the answer counted (or the set's end).
    // @multi4miscrand shuffles options per seed, so talk uses empty patterns and lets regex matching pick the answer.
    const astrid = async (label: string, pats: RegExp[], ok: () => boolean) => {
        await q.talk(label, /princess astrid/i, pats, ok, ASTRID, 80, false, []);
        await closeDlg();
    };
    const astridSet = async (n: number, pats: RegExp[], replies: RegExp[], end?: RegExp) => {
        for (const r of replies) await astrid(`astrid ${n} ${r.source}`, pats, () => q.sawText(r));
        if (end) await astrid(`astrid ${n} end`, pats, () => q.sawText(end));
    };

    if (from('start')) {
        // 1. The door guard grants the audience (misc_door_guard.rs2:24-30); King Vargas: "If I may be so bold..." (10).
        // The door op asks the guard within 1 tile (misc_door_guard.rs2:1-8).
        await q.walk('to throne door', [{ x: DOOR_N.x, z: DOOR_N.z + 1, tol: 0 }]);
        for (let i = 0; i < 4 && !q.sawText(/then you may pass/i); i++) {
            await q.guard('door guard');
            const d = q.locAt(DOOR_N.x, DOOR_N.z);
            if (d) await q.opLoc(d, q.opIndex(d, /open/i));
            await q.waitUntil(() => q.dialogOpen(), 10);
            await q.converse([], () => q.sawText(/then you may pass/i) && !q.dialogOpen(), 60);
        }
        if (!q.sawText(/then you may pass/i)) await q.fail('door guard');
        await throne();
        await king('king 1', [/if i may be so bold/i], () => q.sawText(/convince my daughter/i));
        q.milestone(10);
        // 2. Princess Astrid (her room north of the throne room). Set 1: flowers, the dance, 3 answers (20).
        await leave(true);
        await q.walk('to astrid', [{ ...ASTRID, tol: 2 }]);
        await astrid('astrid start', [], () => q.sawText(/if you impress me enough/i));
        await give('flowers', ITEM.flowers, /they're lovely/i);
        await emote('dance', EMOTE.dance, /you dance well/i);
        await astridSet(1, [/archery is a noble art/i, /^hahahaha!?$/i, /he's been very helpful/i],
            [/glad you agree/i, /wouldn't hit you as well/i, /wise decision/i], /call me 'princess'/i);
        q.milestone('astrid1');
        // Set 2: the bow, 3 answers (30).
        await give('bow', ITEM.bow, /it's lovely/i);
        await astridSet(2, [/quite fond of it myself/i, /sounds like a good idea/i, /what happened next/i],
            [/shares my interests/i, /that sounds like a good idea/i, /neither of us have an army/i], /onto the shortlist/i);
        q.milestone('astrid2');
        // Set 3: the blow kiss, 3 answers, the ring (40).
        await emote('kiss', EMOTE.kiss, /you flatter me/i);
        await astridSet(3, [/what a great bard he makes/i, /much opportunity to/i, /lovely little country/i],
            [/quite the bard, he is/i, /take me with you sometime/i, /glad you like it/i]);
        await give('ring', ITEM.ring, /thought you'd never ask/i);
        q.milestone('astrid3');
        await down();
    }
    // 3. The approval: weed the herbs by the castle until 64 have counted (approval 32 -> 96 on a fresh start), or until
    // the gardener says the approval is full. At full approval weed_herbs.rs2 returns before "You swing your sickle": the
    // gardener says so only when he stands by his spawn, so 3 clicks in a row with no swing also count. A resume does not
    // know the approval (it decays each day, managing_miscellania.rs2:181-182): with check, it re-reads the journal every
    // 3 weeds and stops when the stage-90 support line is gone (misc_journal.rs2:110-124).
    const weed = async (check: boolean) => {
        let support = false, checked = weeded;
        const enough = () => (check ? support : weeded >= NEED);
        let swings = q.msgCount(/you swing your sickle/i), noSwing = 0;
        const full = () => q.sawText(/don't trouble yourself further/i) || noSwing >= 3;
        await down();
        // Inside the fence: 2523,3851 is the far side of the castle wall, where every herb has no route and each
        // refused click costs about a minute. The way in is the fence's north-east corner (2530,3855).
        await q.walk('to herbs', [{ x: 2527, z: 3852, tol: 1 }]);
        const t1 = q.T();
        let target: { id: number; x: number; z: number } | null = null;
        let sent = 0, lastCount = weeded, idle = 0;
        while (!enough() && !full() && q.T() - t1 < 1200) {
            await q.guard('weeding');
            if (check && weeded - checked >= 3) {
                checked = weeded;
                const stage = await readQuestJournalStage(q as never, 'misc', /Throne of Miscellania/i, miscJournalStage);
                support = stage === 100 || (stage !== undefined && (stage % 10 & MISC_SUPPORTED) !== 0);
                continue;
            }
            if (q.dialogOpen()) { await closeDlg(); continue; }
            if (weeded !== lastCount) { lastCount = weeded; target = null; idle = 0; }
            const locs = q.st()?.nearbyLocs ?? [];
            const prevTarget: { id: number; x: number; z: number } | null = target;
            const active: any = prevTarget && locs.find((l: any) => l.id === prevTarget.id && l.x === prevTarget.x && l.z === prevTarget.z && HERBS.includes(l.id));
            const herb: any = active ?? locs
                .filter((l: any) => HERBS.includes(l.id) && l.distance <= 12 && l.reachable !== false)
                .sort((a: any, b: any) => {
                    const da = Math.max(Math.abs(a.x - x()), Math.abs(a.z - z()));
                    const db = Math.max(Math.abs(b.x - x()), Math.abs(b.z - z()));
                    const ca = Math.abs(a.x - 2527) + Math.abs(a.z - 3851);
                    const cb = Math.abs(b.x - 2527) + Math.abs(b.z - 3851);
                    return da - db || ca - cb;
                })[0];
            if (!herb) { await q.walk('herbs', [{ x: 2527, z: 3851, tol: 2 }]); continue; }
            if (!active || ++idle > 10) {
                idle = 0;
                target = { id: herb.id, x: herb.x, z: herb.z };
                sent++;
                const now = q.msgCount(/you swing your sickle/i);
                noSwing = now > swings ? 0 : noSwing + 1;
                swings = now;
                await q.opLoc(herb, q.opIndex(herb, /weed|clear|pick/i));
            }
            await q.waitTicks(1);
        }
        console.log(`WEED weeded=${weeded} clicks=${sent} ticks=${q.T() - t1} check=${check} support=${support}`);
        if (!enough() && !full()) await q.fail('weeding');
        q.milestone('approval');
    };
    if (RESUME === 0 || process.env.MI_FROM ? from('weed') : QV === 90 && !supported) await weed(RESUME > 0);
    if (from('peace')) {
        // 4. The peace: Sigrid (20), the King (30), Sigrid (40), Brand's anthem (50), Ghrim's (60), Sigrid's treaty (70).
        if (QV < 20) {
            await sigrid('sigrid 1', [], () => q.sawText(/officially recognise etceteria/i));
            q.milestone(20);
        }
        if (QV < 30) {
            await king('king 2', [], () => q.sawText(/better anthems/i));
            q.milestone(30);
        }
        if (QV < 40) {
            await sigrid('sigrid 2', [], () => q.sawText(/find a bard/i));
            q.milestone(40);
        }
        if (QV < 50) {
            // Brand's room is south of the throne room: up by the south stairs. A resume at 40 starts on level 1 by the
            // throne room, so it goes down first.
            if (QV === 40) await down();
            await q.walk('to stairs s', [{ x: STAIRS_S.x - 1, z: STAIRS_S.z, tol: 1 }]);
            await climb('stairs s up', STAIRS_S, /climb-up/i, 1);
            // Two shut doors the planner treats as open: the landing's north door (2506,3851) and Brand's east door (2504,3853).
            if (q.shutAt(2506, 3851)) {
                await q.walk('brand landing', [{ x: 2506, z: 3851, tol: 0 }]);
                await q.openDoor('brand landing door', 2506, 3851);
            }
            if (q.shutAt(2504, 3853)) {
                await q.walk('brand corridor', [{ x: 2505, z: 3853, tol: 0 }]);
                await q.openDoor('brand door', 2504, 3853);
            }
            await q.talk('brand', /prince brand/i, [], () => q.has(ITEM.anthemBad) && q.sawText(/don't mention it/i), BRAND, 120);
            await closeDlg();
            if (q.shutAt(2504, 3853)) {
                await q.walk('brand door out', [{ x: 2504, z: 3853, tol: 0 }]);
                await q.openDoor('brand door out', 2504, 3853);
            }
            if (q.shutAt(2506, 3851)) {
                await q.walk('brand corridor out', [{ x: 2505, z: 3853, tol: 0 }]);
                await q.openDoor('brand landing door out', 2506, 3851);
            }
            q.milestone(50);
        }
        if (QV < 60) {
            await throne();
            await q.talk('ghrim', /advisor ghrim/i, [/what am i meant to be doing/i], () => q.has(ITEM.anthemGood) && q.sawText(/negotiating peace/i), GHRIM, 120);
            await closeDlg();
            q.milestone(60);
        }
        if (QV < 70) {
            await sigrid('sigrid 3', [], () => q.has(ITEM.treaty));
            q.milestone(70);
        }
    }
    if (from('pen')) {
        // 5. The King takes the treaty (80); Derrik makes the nib from the iron bar; the nib on the logs is the pen; the
        // King signs (90) and, with Astrid's yes and the approval, queues the completion.
        if (QV < 80) {
            await king('king 3', [], () => !q.has(ITEM.treaty) && q.sawText(/pen large enough/i));
            q.milestone(80);
        }
        if (QV < 90 && !q.has(ITEM.pen)) {
            if (!q.has(ITEM.nib)) {
                await down();
                await q.walk('to derrik', [{ x: DERRIK.x, z: DERRIK.z - 2, tol: 2 }]);
                await q.talk('derrik', /derrik/i, [/slightly strange request/i], () => q.has(ITEM.nib), DERRIK, 80);
                await closeDlg();
            }
            await q.step('pen', async () => { await closeDlg(); return q.useOnItem(ITEM.nib, ITEM.logs); }, () => q.has(ITEM.pen), 6, 4);
            q.milestone('pen');
        }
        // Below 75 % approval the King refuses (king_vargas.rs2:148-151): a resume that skipped the weeding weeds now.
        const refused = () => q.sawText(/not yet very supportive/i);
        await king('king 4', [], () => questDone || refused());
        if (!questDone && refused()) {
            await weed(true);
            await king('king 4 again', [], () => questDone);
        }
        await q.waitUntil(() => questDone, 10);
    }
    off();
    if (!questDone) await q.fail('no quest complete message');
    q.milestone(100);
    if (process.env.IRONMAN_LIVE_STAGE === '1') {
        // The next gather starts on the mainland. Leave the two shut throne-room doors
        // through the quest's verified stairs before asking the walker for the pier.
        await down();
        const boat = loadTravel().find(t => t.id === 'npc:misc_sailor:rellekka@2581,3847');
        if (!boat?.from || boat.coins !== 0) throw Error('Miscellania return crossing unavailable');
        await q.walk('return to Sailor Fjord', [{ x: boat.from.x, z: boat.from.z, tol: 2 }]);
        const sailing = await walkRoute(q.s, [{ kind: 'travel', travel: boat, at: boat.from, to: boat.to }], { maxRetriesPerLeg: 1, legTimeoutTicks: 100 });
        if (!sailing.ok || !q.near(boat.to.x, boat.to.z, 8) || lv() !== 0) throw Error('Rellekka landing unobserved');
    }
    await q.end(true, 'qp=1');
} catch (e) {
    await q.fail(`error ${(e as Error).message}`);
}
