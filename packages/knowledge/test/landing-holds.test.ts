import { expect, test } from 'bun:test';
import { buildLandingHolds, readTrigger } from '../src/landing-holds';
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

test('the longest hold of the paths is read, and a move with no delay before the end is free', () => {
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
    expect(boulder).toMatchObject({ holds: [{ delay: 2 }, { delay: 2 }], free: 0, unread: null });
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
