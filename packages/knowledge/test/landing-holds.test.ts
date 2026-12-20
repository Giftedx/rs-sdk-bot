import { expect, test } from 'bun:test';
import { MES_ANCHOR, buildDelayedModals, buildLandingHolds, buildMessageHolds, readTrigger, scriptEffects } from '../src/landing-holds';
import { parseScripts } from '../src/shortcuts';
import type { ConfigBlock } from '../src/config';

const scripts = (text: string) => parseScripts([{ text, file: 'scripts/test.rs2' }]);
const read = (text: string, key: string) => { const s = scripts(text); return readTrigger(s, s.get(key)!); };

test('a teleport and then p_delay(n) is a hold of n, through labels and procs', () => {
    // jungle_tree.rs2: [oploc1,_jungle_tree] @start_chop_jungle; ... p_teleport($dest); p_delay(0);
    const r = read(`
[oploc1,_jungle_tree] @start_chop_jungle;
[label,start_chop_jungle]
if (stat(woodcutting) < 10) {
    mes("You need a higher level.");
    return;
}
~hack_through;
[proc,hack_through]
mes("You hack your way through the tree.");
p_teleport(0_43_45_50_57);
p_delay(0);
`, 'oploc1,_jungle_tree');
    expect(r).toMatchObject({ holds: [{ delay: 0 }], free: 0, unread: null });
});

test('the hold is the delay after the last move of a path, and a last move with no delay is free', () => {
    // quest_legends.rs2:549-552: two teleports, each with p_delay(2); a failed roll does not move.
    const boulder = read(`
[oploc1,_boulder_legends]
if (stat_random(mining, 90, 255) = true) {
    p_teleport(0_43_145_58_34);
    p_delay(2);
    p_teleport(0_43_145_58_33);
    p_delay(2);
}
else {
    mes("You only succeed in scratching the rock.");
}
`, 'oploc1,_boulder_legends');
    expect(boulder).toMatchObject({ holds: [{ delay: 2, src: 'scripts/test.rs2:7' }], free: 0, unread: null });
    // border_gate.rs2:73-75 and :122-124: onto the gate with p_delay(2), then through it with p_delay(0). The bot's next
    // click follows the last landing.
    const toll = read(`
[oploc1,border_gate_toll_left]
p_teleport(0_51_49_25_59);
p_delay(2);
p_teleport(0_51_49_24_59);
p_delay(0);
`, 'oploc1,border_gate_toll_left');
    expect(toll).toMatchObject({ holds: [{ delay: 0 }], free: 0 });
    // quest_druidspirit.rs2:44-54: the fall holds, the clean jump lands with no delay.
    const jump = read(`
[oploc1,druidjump_loc]
if (stat_random(agility, 60, 252) = false) {
    p_teleport(0_53_52_47_2);
    p_delay(2);
    return;
}
p_teleport(0_53_52_48_3);
`, 'oploc1,druidjump_loc');
    expect(jump.holds.map(h => h.delay)).toEqual([2]);
    expect(jump.free).toBeGreaterThan(0);
});

test('a dialogue after the move ends the hold; a move that a dialogue chose is not counted as free', () => {
    const after = read(`
[oploc1,crack]
p_teleport(0_43_45_50_57);
~mesbox("You squeeze through.");
p_delay(1);
[proc,mesbox](string $text)
if_settext(text, $text);
p_pausebutton;
`, 'oploc1,crack');
    expect(after).toMatchObject({ holds: [], free: 1 });
    // jungle_tree.rs2:178-188: the escape teleport follows a choice dialogue.
    const chosen = read(`
[oploc1,escape]
~mesbox("Would you like to scrabble out?");
p_teleport(0_44_45_4_61);
[proc,mesbox](string $text)
p_pausebutton;
`, 'oploc1,escape');
    expect(chosen).toMatchObject({ holds: [], free: 0 });
});

test('a quiet while loop in a proc is skipped; the ring of life teleport is not the loc\'s own', () => {
    const r = read(`
[oploc1,gate]
~wrap_text("The gate creaks.");
p_teleport(0_43_145_58_34);
~damage_self(2);
p_delay(1);
[proc,wrap_text](string $s)
def_int $i = 0;
while ($i < 5) {
    $i = calc($i + 1);
}
[proc,damage_self](int $n)
~ring_of_life_check;
[proc,ring_of_life_check]
p_teleport(0_50_50_10_10);
`, 'oploc1,gate');
    expect(r).toMatchObject({ holds: [{ delay: 1 }], free: 0, unread: null });
});

test('the table keys each placed loc by its own trigger or its category trigger', () => {
    const s = scripts(`
[oploc1,_jungle_tree] p_teleport(0_43_45_50_57); p_delay(0);
[oploc2,own_wall]
p_teleport(0_43_45_50_57);
p_delay(3);
[oploc1,ladder] p_delay(0); p_telejump(0_43_45_50_57);
`);
    const cfg = (name: string, category?: string) => [name, { name, props: category ? { category: [category] } : {}, propLines: {}, file: 'x.loc' } as unknown as ConfigBlock] as const;
    const out = buildLandingHolds(s, new Map([cfg('plant', 'jungle_tree'), cfg('own_wall'), cfg('ladder')]), new Map([[10, 'plant'], [11, 'own_wall'], [12, 'ladder']]));
    expect(out.holds['10:1']).toMatchObject({ loc: 'plant', delay: 0 });
    expect(out.holds['11:2']).toMatchObject({ loc: 'own_wall', delay: 3 });
    expect(out.holds['12:1']).toBeUndefined();
});

test('a delay chain adds up, p_exactmove is a move, a proc delay reads its argument, and a moving proc moves', () => {
    // quest_legends.rs2:349-353: p_teleport, p_delay(1), mes, p_delay(2) holds 2 + 3 = 5 ticks, the same as p_delay(4).
    const rock = read(`
[oploc1,lgshamancaverock3]
p_teleport(0_43_145_21_61);
p_delay(1);
mes("You find a small narrow tunnel that goes for some distance.");
p_delay(2);
`, 'oploc1,lgshamancaverock3');
    expect(rock).toMatchObject({ holds: [{ delay: 4 }], free: 0, unread: null });
    // upass_obstacles.rs2:122-127 and agility.rs2 agility_exactmove: the swing lands by p_exactmove, then
    // p_delay($movement_delay) with 0 and p_delay(1): 1 + 2 = 3 ticks. The delays before the swing do not count.
    const swing = read(`
[oplocu,loc_2276]
p_teleport(0_38_151_30_35);
p_delay(1);
~agility_exactmove(0);
mes("You skillfully swing across.");
p_delay(1);
[proc,agility_exactmove](int $movement_delay)
p_exactmove(0_38_151_30_35, 0_38_151_34_35, 45, 70, 1);
p_delay($movement_delay);
`, 'oplocu,loc_2276');
    expect(swing).toMatchObject({ holds: [{ delay: 2 }], free: 0, unread: null });
    // gnome_gate.rs2: the delays before ~forcemove do not reach the end, because agility_walk moves the player at least
    // one tile. Its 0-tile return is a path that does not happen.
    const gate = read(`
[oploc1,gnome_areagate]
p_teleport(0_38_53_2_2);
p_delay(2);
p_delay(0);
~agility_walk(0, 3);
[proc,agility_walk](int $change_x, int $change_z)
if ($change_x = 0 & $change_z = 0) {
    return;
}
p_teleport(movecoord(coord, 0, 0, 1));
p_delay(0);
~agility_walk($change_x, calc($change_z - 1));
`, 'oploc1,gnome_areagate');
    expect(gate).toMatchObject({ holds: [{ delay: 0 }], free: 0, unread: null });
});

test('the paths with a dialogue before the last move are a kind of their own', () => {
    // border_gate.rs2: the toll is asked in a dialogue, then the gate moves the player.
    const toll = buildLandingHolds(scripts(`
[oploc1,border_gate_toll_left]
~chatplayer("<p,quiz>Can I come through this gate?");
p_teleport(0_51_49_25_59);
p_delay(2);
p_teleport(0_51_49_24_59);
p_delay(0);
[proc,chatplayer](string $text)
p_pausebutton;
`), new Map([['border_gate_toll_left', { name: 'border_gate_toll_left', props: {}, propLines: {}, file: 'x.loc' } as unknown as ConfigBlock]]), new Map([[2882, 'border_gate_toll_left']]));
    expect(toll.holds['2882:1']).toMatchObject({ dialogDelay: 0 });
    expect(toll.holds['2882:1']?.delay).toBeUndefined();
});

test('a game message and then p_delay(n) is a message hold of n; a text that ends a path with no delay gets none', () => {
    // quest_zombiequeen.rs2:436-446: the dig prints four messages, each with a p_delay; each delayed message holds 1 tick.
    const text = `
[oplocu,mound]
mes("You start digging...");
p_delay(1);
mes("You might just be able to crawl through it...");
p_delay(1);
anim(null, 0);
[oploc1,sacks]
mes("You search the sacks carefully...");
p_delay(2);
[oploc1,crate]
mes("You search the sacks carefully...");
[opheld1,bread]
mes("You eat the bread loaf.");
p_delay(0);
mes("It heals some health.");
`;
    const s = scripts(text);
    const r = readTrigger(s, s.get('oplocu,mound')!, scriptEffects(s, MES_ANCHOR.re), MES_ANCHOR);
    expect(r.holds).toEqual([
        { delay: 1, src: 'scripts/test.rs2:4', dialog: false, at: 'You start digging...' },
        { delay: 1, src: 'scripts/test.rs2:6', dialog: false, at: 'You might just be able to crawl through it...' },
    ]);
    const m = buildMessageHolds(s).messages;
    expect(Object.keys(m).sort()).toEqual([
        'You eat the bread loaf.',
        'You might just be able to crawl through it...',
        'You start digging...',
    ]);
    expect(m['You might just be able to crawl through it...']!.delay).toBe(1);
    expect(m['You start digging...']!.delay).toBe(1);
    expect(m['You eat the bread loaf.']!.delay).toBe(0);
});

test('intermediate mes->p_delay->mes holds are recorded with min delay across paths, while consecutive or non-op messages stay free', () => {
    // Run 50670547089 s7 Biohazard: [opheld1,pigeons] prints "The pigeons fly towards the watch tower", runs p_delay(4),
    // then prints "The mourners frantically try to scare them away" (5 refused MoveClick|delayed).
    const s = scripts(`
[opheld1,pigeons]
mes("The pigeons fly towards the watch tower");
p_delay(4);
mes("The mourners frantically try to scare them away");
[oploc1,dig_short]
mes("You start digging...");
p_delay(1);
mes("Nothing found.");
[oploc1,dig_long]
mes("You start digging...");
p_delay(5);
mes("Treasure found.");
[oploc1,double_mes]
mes("You board the small row boat.");
mes("You arrive at the dock.");
[oploc1,boat_delayed]
mes("You board the small row boat.");
p_delay(2);
[if_button,spell:cast]
mes("A non-op button message.");
[oploc1,op_same_nonop]
mes("A non-op button message.");
p_delay(2);
`);
    const m = buildMessageHolds(s).messages;
    expect(m['The pigeons fly towards the watch tower']?.delay).toBe(4);
    expect(m['The mourners frantically try to scare them away']).toBeUndefined();
    // Guaranteed minimum across paths (1 vs 5 -> 1) prevents 4-tick over-holds on the shorter path.
    expect(m['You start digging...']?.delay).toBe(1);
    // Consecutive mes with no p_delay between them marks the first message free.
    expect(m['You board the small row boat.']).toBeUndefined();
    // A message also printed by a non-op script (e.g. if_button) is excluded.
    expect(m['A non-op button message.']).toBeUndefined();
});

test('buildLandingHolds reads strings with nested tag quotes and emits opnpc holds', () => {
    const s = scripts(`
[oploc1,_shipyard_gate]
~chatnpc("Please step inside, <text_gender("Sir", "madam")>.");
p_teleport(0_46_47_1_33);
p_delay(0);
[opnpc1,borderguard1]
~chatnpc("Pay 10 coins.");
p_teleport(0_51_50_4_27);
p_delay(0);
[proc,chatnpc](string $text)
p_pausebutton;
`);
    const cfg = (name: string, category?: string) => [name, { name, props: category ? { category: [category] } : {}, propLines: {}, file: 'x.cfg' } as unknown as ConfigBlock] as const;
    const out = buildLandingHolds(
        s,
        new Map([cfg('grandtree_fencegate_l', 'shipyard_gate')]),
        new Map([[2438, 'grandtree_fencegate_l']]),
        new Map([cfg('borderguard1')]),
        new Map([[925, 'borderguard1']]),
    );
    expect(out.holds['2438:1']).toMatchObject({ loc: 'grandtree_fencegate_l', dialogDelay: 0 });
    expect(out.holds['npc:925:1']).toMatchObject({ loc: 'borderguard1', dialogDelay: 0 });
});

test('buildDelayedModals includes non-interactive delaying cutscenes and excludes button or open-ended modals', () => {
    const s = scripts(`
[proc,sail_entrana]
if_openmain(ship_journey);
p_delay(12);
if_close;
[proc,sail_misc]
if_openmain(misc_shipjourney);
p_telejump(0_40_60_20_5);
p_delay(6);
if_close;
[proc,chapter_screen]
if_openmain(inter_199);
[proc,map_screen]
if_openmain(world_map);
p_delay(1);
if_close;
[if_button,world_map:close]
if_close;
`);
    const ifacePack = new Map<number, string>([
        [3281, 'ship_journey'],
        [3282, 'ship_journey:com_0'],
        [11092, 'misc_shipjourney'],
        [11104, 'inter_199'],
        [9999, 'world_map'],
    ]);
    const modals = buildDelayedModals(s, ifacePack);
    expect(Object.keys(modals)).toEqual(['3281', '11092']);
    expect(modals['3281']).toMatchObject({ modal: 'ship_journey' });
    expect(modals['11092']).toMatchObject({ modal: 'misc_shipjourney' });
});

test('buildMessageHolds captures [queue,*] and [ai_queue*,*] cutscene p_delay holds with queue=true and excludes delay-free messages', () => {
    const s = scripts(`
[ai_queue3,san_tojalon]
mes("San Tojalon: Arrghhhhh");
p_delay(1);
mes("San Tojalan: till this beast is slain.");
p_delay(2);
[queue,aa_archer_knockout]
mes("You have been poisoned!");
p_delay(1);
[timer,poison]
mes("You have been poisoned!");
`);
    const out = buildMessageHolds(s);
    expect(out.messages['San Tojalon: Arrghhhhh']).toMatchObject({ delay: 1, queue: true });
    expect(out.messages['San Tojalan: till this beast is slain.']).toMatchObject({ delay: 2, queue: true });
    // Delay-free timer also prints "You have been poisoned!", so it stays excluded.
    expect(out.messages['You have been poisoned!']).toBeUndefined();
});

test('jump(label) and multi2..5 label-param trampolines propagate message holds, min NPC dialogDelay, ~.procs, and freeMessages exclusions', () => {
    const s = scripts(`
[label,multi2_header](string $s1, label $l1, string $s2, label $l2, string $hdr)
def_int $choice = ~p_choice2($s1, 1, $s2, 2);
if ($choice = 1) jump($l1);
jump($l2);
[proc,p_choice2](string $a, int $i, string $b, int $j)(int)
p_pausebutton;
return (1);
[oploc1,broken_multicannon]
@multi2_header("Pipe", fix_cannon_pipe, "Cancel", cannon_cancel, "Which part?");
[label,fix_cannon_pipe]
@attempt_repair("pipe");
[label,cannon_cancel]
return;
[label,attempt_repair](string $part_name)
mes("You use your tool kit and attempt to fix the <$part_name>...");
p_delay(2);
mes("After some tinkering you manage to fix it.");
p_delay(2);
[opnpc1,mm_daero]
@multi2_header("Hangar", daero_hangar, "Train", daero_train, "Choose");
[label,daero_hangar]
p_teleport(0_37_154_25_36);
p_delay(4);
[label,daero_train]
p_teleport(1_38_54_50_25);
p_delay(18);
[opnpc1,mm_lumo]
jump(mm_lumo_talk);
[label,mm_lumo_talk]
~.sound_area(explosion, 0, coord, 5);
mes("You hear a loud bang from outside. It echoes through the drain.");
p_delay(0);
[proc,.sound_area](int $a, int $b, coord $c, int $d)
return;
[opheld1,poison_karambwan]
mes("You eat the Karambwan.");
p_delay(2);
`);
    const cfg = (name: string) => [name, { name, props: {}, propLines: {}, file: 'x.cfg' } as unknown as ConfigBlock] as const;
    const out = buildLandingHolds(
        s,
        new Map([cfg('broken_multicannon')]),
        new Map([[6, 'broken_multicannon']]),
        new Map([cfg('mm_daero'), cfg('mm_lumo')]),
        new Map([[1407, 'mm_daero'], [1419, 'mm_lumo']]),
        undefined,
        ['You eat the Karambwan.'],
    );
    expect(out.messages['You use your tool kit and attempt to fix the <$part_name>...']).toMatchObject({ delay: 2 });
    expect(out.messages['After some tinkering you manage to fix it.']).toMatchObject({ delay: 2 });
    expect(out.messages['You hear a loud bang from outside. It echoes through the drain.']).toMatchObject({ delay: 0 });
    // Shared dbrow consumption message stays excluded even when a custom item effect delays after it.
    expect(out.messages['You eat the Karambwan.']).toBeUndefined();
    // NPC dialogue teleports keep guaranteed minimum delay across branches (4, not 18) to avoid over-holding repeated trips.
    expect(out.holds['npc:1407:1']).toMatchObject({ loc: 'mm_daero', dialogDelay: 4 });
});

test('trailing no-op p_teleport($end) after p_exactmove($start, $end) + p_delay(n) preserves the delay, while distinct or reassigned coords reset it', () => {
    const s = scripts(`
[proc,agility_exactmove](int $delay, coord $start_coord, coord $end_coord)
p_exactmove($start_coord, $end_coord, 0, 76, 0);
p_delay($delay);
[oploc1,mournerstewfence]
def_coord $start = loc_coord;
def_coord $end = movecoord(loc_coord, 1, 0, 0);
~agility_exactmove(2, $start, $end);
p_teleport($end);
[oploc1,death_fullstyle]
def_coord $start_coord = loc_coord;
def_coord $end_coord = movecoord(loc_coord, 0, 0, 1);
def_coord $walk_coord = movecoord($end_coord, 0, 0, 1);
~agility_exactmove(2, $start_coord, $end_coord);
p_teleport($walk_coord);
[oploc1,reassigned_fence]
def_coord $start = loc_coord;
def_coord $end = movecoord(loc_coord, 1, 0, 0);
~agility_exactmove(2, $start, $end);
$end = movecoord($end, 1, 0, 0);
p_teleport($end);
`);
    const cfg = (name: string) => [name, { name, props: {}, propLines: {}, file: 'x.cfg' } as unknown as ConfigBlock] as const;
    const out = buildLandingHolds(
        s,
        new Map([cfg('mournerstewfence'), cfg('death_fullstyle'), cfg('reassigned_fence')]),
        new Map([[2068, 'mournerstewfence'], [3730, 'death_fullstyle'], [9991, 'reassigned_fence']]),
    );
    expect(out.holds['2068:1']).toMatchObject({ loc: 'mournerstewfence', delay: 2 });
    expect(out.holds['2068:1']?.free).toBeUndefined();
    expect(out.holds['3730:1']).toBeUndefined();
    expect(out.holds['9991:1']).toBeUndefined();
});
