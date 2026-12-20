import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { agilityRows, contentRows, fishingRows, inputCounts, objParamRows, procCatches, skillActions, slayerRows, withEssence } from './gen-skill-actions';

test('skill actions give the XP of one action on this server: base XP times the XP rate', () => {
    const names = new Map([['logs', 'Logs'], ['oak_logs', 'Oak logs']]);
    const out = skillActions([
        { skill: 'woodcutting', row: 'oak_table', level: 15, xp: 37.5, outputs: ['oak_logs'] },
        { skill: 'woodcutting', row: 'tree_table', level: 1, xp: 25, outputs: ['logs'] },
        { skill: 'woodcutting', row: 'dead_table', level: 1, xp: 0 },
    ], names, 25);
    expect(out.woodcutting).toEqual([['Logs', 1, 625, [], ['Logs'], []], ['Oak logs', 15, 937.5, [], ['Oak logs'], []]]);
});

test('map variants of one rock give one action without the number', () => {
    const out = skillActions([1, 2, 3].map(n => ({ skill: 'mining', row: `limestone_rock${n}_table`, level: 10, xp: 26.5 })), new Map(), 1);
    expect(out.mining).toEqual([['Limestone rock', 10, 26.5, [], [], []]]);
});

test('an action is named after its table row when several rows of the skill give the same first output', () => {
    const out = skillActions([
        { skill: 'thieving', row: 'pickpocket_man', level: 1, xp: 8, outputs: ['coins'] },
        { skill: 'thieving', row: 'pickpocket_farmer', level: 10, xp: 14.5, outputs: ['coins'] },
        { skill: 'thieving', row: 'cake_stall', level: 5, xp: 16, outputs: ['cake'] },
    ], new Map([['coins', 'Coins'], ['cake', 'Cake']]), 1);
    expect(out.thieving!.map(a => a[0])).toEqual(['Pickpocket man', 'Cake', 'Pickpocket farmer']);
    expect(out.thieving![0]![4]).toEqual(['Coins']);
});

test('item params give Prayer and Firemaking actions: bone_exp and productexp in tenths, tradeable items only', () => {
    const files: [string, string][] = [
        ['scripts/skill_prayer/configs/bones.obj', '[bones]\nname=Bones\nparam=bone_exp,45\n\n[mm_skeleton_bones]\nname=Bones\nparam=bone_exp,30\n'],
        ['scripts/skill_firemaking/configs/firemaking.obj', '[oak_logs]\nname=Oak logs\nparam=levelrequire,15\nparam=productexp,600\n'],
        ['scripts/tutorial/configs/tutorial.obj', '[tut_bones]\nparam=bone_exp,45\n'],
    ];
    const rows = objParamRows(files, debug => debug !== 'mm_skeleton_bones');
    expect(skillActions(rows, new Map([['bones', 'Bones'], ['oak_logs', 'Oak logs']]), 25, new Map([['bones', 526], ['oak_logs', 1521]]))).toEqual({
        prayer: [['Bones', 1, 112.5, ['Bones'], [], [526]]],
        firemaking: [['Oak logs', 15, 1500, ['Oak logs'], [], [1521]]],
    });
});

test('Smithing and Herblore actions from the smelting and potion structs, the smithing dbrow and the herb params', () => {
    const rows = contentRows({
        smelting: '[smelting_steel_bar]\nparam=product,steel_bar\nparam=levelrequired,30\nparam=productexp,175\nparam=ingredient,iron_ore\nparam=bar_count,1\nparam=ingredient_secondary,coal\nparam=ingredient_secondary_count,2\n',
        smithingStruct: '[smithing_rune_bar]\nparam=xpperbar,750\nparam=namedobj,runite_bar\n',
        smithingRows: '[rune_platebody]\ntable=smithing\ndata=product,rune_platebody\ndata=product_amount,1\ndata=levelrequired,99\ndata=bar,runite_bar\ndata=bar_amount,5\n',
        brewing: '[unf_guam_potion]\nparam=brew_potion_ingredient,guam_leaf\nparam=brew_potion_solvent,vial_water\nparam=brew_potion_mixture,guamvial\n\n[attack_potion]\nparam=brew_potion_ingredient,eye_of_newt\nparam=brew_potion_solvent,guamvial\nparam=brew_potion_mixture,attack_potion3\nparam=brew_potion_exp,250\n',
        herbs: '[guam_leaf]\nname=Guam leaf\nparam=identified_herb_exp,25\n\n[marentill]\nparam=identified_herb_level,5\nparam=identified_herb_exp,38\n',
        identify: '[opheld1,unidentified_guam]\n~attempt_identify_herb(guam_leaf, last_slot());\n',
        params: '[identified_herb_level]\ntype=int\ndefault=3\n\n[identified_herb_exp]\ntype=int\ndefault=0\n\n[brew_potion_level]\ntype=int\ndefault=3\n\n[brew_potion_solvent]\ntype=namedobj\ndefault=null\n',
    });
    const names = new Map([['steel_bar', 'Steel bar'], ['iron_ore', 'Iron ore'], ['coal', 'Coal'], ['runite_bar', 'Runite bar'], ['rune_platebody', 'Rune platebody'],
        ['eye_of_newt', 'Eye of newt'], ['guamvial', 'Unfinished potion'], ['attack_potion3', 'Attack potion(3)'], ['guam_leaf', 'Guam leaf'], ['marentill', 'Marrentill'], ['unidentified_guam', 'Herb']]);
    const ids = new Map([['iron_ore', 440], ['coal', 453], ['runite_bar', 2363], ['eye_of_newt', 221], ['guamvial', 91], ['unidentified_guam', 199]]);
    expect(skillActions(rows, names, 25, ids)).toEqual({
        smithing: [['Steel bar', 30, 437.5, ['Iron ore', 'Coal', 'Coal'], ['Steel bar'], [440, 453, 453]], ['Rune platebody', 99, 9375, ['Runite bar', 'Runite bar', 'Runite bar', 'Runite bar', 'Runite bar'], ['Rune platebody'], [2363, 2363, 2363, 2363, 2363]]],
        // The unfinished potion gives no XP. Identifying takes the unidentified herb that identify.rs2 pairs (all named
        // "Herb", told apart by id) at the param default level 3; a herb with no pairing has no input.
        // Attack potion has no brew_potion_level: it takes the param default 3.
        herblore: [['Guam leaf', 3, 62.5, ['Herb'], ['Guam leaf'], [199]], ['Attack potion(3)', 3, 625, ['Eye of newt', 'Unfinished potion'], ['Attack potion(3)'], [221, 91]], ['Marrentill', 5, 95, [], ['Marrentill'], []]],
    });
});

test('input counts come from the dbrow block of the row; each input is listed once a unit, with its item id', () => {
    const block = '[craft_dragonhide_body_black]\ntable=craft_leather_table\ndata=levelrequired,84\ndata=leather,dragon_leather_black,3\r\ndata=product,black_dragonhide_body\n';
    expect(inputCounts(['dragon_leather_black', 'thread'], block)).toEqual([3, 1]);
    const out = skillActions([{ skill: 'crafting', row: 'craft_dragonhide_body_black', level: 84, xp: 258, inputs: ['dragon_leather_black'], outputs: ['black_dragonhide_body'], counts: [3] }],
        new Map([['dragon_leather_black', 'Dragon leather'], ['black_dragonhide_body', "Black d'hide body"]]), 25, new Map([['dragon_leather_black', 2509]]));
    expect(out.crafting).toEqual([["Black d'hide body", 84, 6450, ['Dragon leather', 'Dragon leather', 'Dragon leather'], ["Black d'hide body"], [2509, 2509, 2509]]]);
});

test('Fishing actions from the spot scripts: the gate level, the second fish at its own level, and the bait', () => {
    const spot = '[label,fish_trout_salmon]\nif (stat(fishing) < 20) {\n    return;\n}\nif (%action_delay = map_clock) {\n    if (stat(fishing) >= 30) {\n        ~fish_roll(raw_trout, raw_salmon, fly_fishing_rod, feather);\n    } else {\n        ~fish_roll(raw_trout, null, fly_fishing_rod, feather);\n    }\n}\n\n[label,fish_shrimps]\n~fish_roll(raw_shrimp, null, net, null);\n';
    const obj = '[raw_trout]\nparam=fishing_struct,fs_trout\n\n[raw_salmon]\nparam=fishing_struct,fs_salmon\n\n[raw_shrimp]\nparam=fishing_struct,fs_shrimp\n';
    const struct = '[fs_trout]\nparam=productexp,500\n\n[fs_salmon]\nparam=productexp,700\n\n[fs_shrimp]\nparam=productexp,100\n';
    const names = new Map([['raw_trout', 'Raw trout'], ['raw_salmon', 'Raw salmon'], ['raw_shrimp', 'Raw shrimps'], ['feather', 'Feather']]);
    expect(skillActions(fishingRows([spot], obj, struct), names, 25)).toEqual({ fishing: [
        ['Raw shrimps', 1, 250, [], ['Raw shrimps'], []],
        ['Raw trout', 20, 1250, ['Feather'], ['Raw trout'], [0]],
        ['Raw salmon', 30, 1750, ['Feather'], ['Raw salmon'], [0]],
    ] });
});

test('a proc that rolls its own catches: the caller gate, each level step, the roll and the XP of each raw fish', () => {
    const spot = [
        '[label,fish_mackerel]', 'if (stat(fishing) < 16) {', '    return;', '}', '~fish_roll_big_net;', '',
        '[proc,fish_roll_big_net]', 'if (stat_random(fishing, 10, 10) = true) {', '    inv_add(inv, leather_boots, 1);', '    stat_advance(fishing, 10);', '}',
        'if (stat_random(fishing, 5, 65) = true) {', '    inv_add(inv, raw_mackerel, 1);', '    stat_advance(fishing, 200);', '}',
        'if ($level < 23) {', '    return;', '}', 'if (stat_random(fishing, 4, 55) = true) {', '    inv_add(inv, raw_cod, 1);', '    stat_advance(fishing, 450);', '}',
    ].join('\n');
    expect(procCatches([spot])).toEqual([{ fish: 'raw_mackerel', level: 16, xp: 200, roll: [5, 65] }, { fish: 'raw_cod', level: 23, xp: 450, roll: [4, 55] }]);
});

test('a runecraft row with no input takes rune essence, one an action; other rows keep their inputs', () => {
    expect(withEssence({ skill: 'runecraft', row: 'runecraft_air', level: 1, xp: 5, outputs: ['airrune'] })).toEqual({ skill: 'runecraft', row: 'runecraft_air', level: 1, xp: 5, outputs: ['airrune'], inputs: ['blankrune'], counts: [1] });
    const crafting = { skill: 'crafting', row: 'gloves', level: 1, xp: 13.8, inputs: ['leather'] };
    expect(withEssence(crafting)).toBe(crafting);
});

test('the written asset names herblore and smelting rows by item, with one row for each potion, and keeps the bar counts of the anvil rows', () => {
    const asset = JSON.parse(readFileSync(new URL('./client-assets/skill-actions.json', import.meta.url), 'utf8')) as Record<string, [string, number, number, string[], string[], number[]][]>;
    // No debug name of the brew structs (3dose1attack, 3doseantipoison, 3dose2defense) and no underscore name.
    for (const skill of ['herblore', 'smithing', 'firemaking']) {
        for (const [name] of asset[skill]!) expect([skill, name, /^\d+dose|_|^smelting /i.test(name)]).toEqual([skill, name, false]);
    }
    // One Attack potion row (level 3), not one for each source of the same potion.
    expect(asset.herblore!.filter(r => r[0] === 'Attack potion(3)').map(r => r[1])).toEqual([3]);
    expect(new Set(asset.herblore!.map(r => r[0])).size).toBe(asset.herblore!.length);
    // An anvil row lists every bar that it takes: the XP row of skills.json holds one bar.
    expect(asset.smithing!.find(r => r[0] === 'Bronze platebody')![3]).toEqual(Array(5).fill('Bronze bar'));
    // Slayer actions include Crawling Hand (5) through Abyssal demon (85) at 25x hitpoints XP.
    expect(asset.slayer!.length).toBeGreaterThanOrEqual(17);
    expect(asset.slayer!.find(r => r[0] === 'Abyssal demon')).toEqual(['Abyssal demon', 85, 3750, [], [], []]);
    // Agility actions cover all 5 courses including Werewolf Agility (60, 540 base XP = 13,500) and Skullball (25, 750 base XP = 18,750).
    expect(asset.agility).toEqual([
        ['Gnome stronghold course', 1, 2162.5, [], [], []],
        ['Werewolf skullball', 25, 18750, [], [], []],
        ['Barbarian outpost course', 35, 2862.5, [], [], []],
        ['Wilderness course', 52, 14285, [], [], []],
        ['Werewolf agility course', 60, 13500, [], [], []],
    ]);
});

test('agilityRows parses lap XP from course scripts and excludes entry gates and fall branches', () => {
    const out = skillActions(agilityRows({
        gnome: '[oploc1,log]\n~agility_force_move(75, a, b);\n[proc,end]\nstat_advance(agility, 390);\n',
        barbarian: '[oploc1,barbarian_obstacle_pipe]\nif (stat(agility) < 35) return;\nstat_advance(agility, 100);\n[oploc1,swing]\nstat_advance(agility, 200);\n',
        wilderness: '[oploc1,loc_2309]\nif (stat(agility) < 52) return;\nstat_advance(agility, 150);\n[oploc1,rocks]\nstat_advance(agility, 4989);\n',
        werewolf: '[label,werewolf_jump_stone]\nif (stat(agility) < 60) return;\nstat_advance(agility, 100);\n[label,werewolf_jump_hurdle]\nstat_advance(agility, 200);\n[label,werewolf_deathslide]\nstat_advance(agility, 2000);\n[label,werewolf_deathslide_fall]\nstat_advance(agility, 1400);\n',
        skullball: '[opnpc1,boss]\nif (stat(agility) < 25) return;\n[queue,fin]\ndef_int $xp = 7500;\nstat_advance(agility, $xp);\n',
    }), new Map(), 25);
    expect(out.agility).toEqual([
        ['Gnome stronghold course', 1, 1162.5, [], [], []],
        ['Werewolf skullball', 25, 18750, [], [], []],
        ['Barbarian outpost course', 35, 500, [], [], []],
        ['Wilderness course', 52, 12472.5, [], [], []],
        ['Werewolf agility course', 60, 7750, [], [], []],
    ]);
});

test('slayerRows parses monster HP and slayer_req.enum levels at 25x XP', () => {
    const monsters = [
        '[slayer_crawling_hand_1]',
        'name=Crawling Hand',
        'hitpoints=15',
        'param=slayer_category,^slayer_crawlinghand',
        '[slayer_abyssal]',
        'name=Abyssal demon',
        'hitpoints=150',
        'param=slayer_category,^slayer_abyssaldemon',
        '[slayer_gargoyle_dead]',
        'name=Gargoyle',
        'hitpoints=0',
        'param=slayer_category,^slayer_gargoyle',
    ].join('\n');
    const reqEnum = 'val=^slayer_crawlinghand,5\nval=^slayer_abyssaldemon,85\nval=^slayer_gargoyle,75\n';
    expect(skillActions(slayerRows(monsters, reqEnum), new Map(), 25)).toEqual({
        slayer: [
            ['Crawling Hand', 5, 375, [], [], []],
            ['Abyssal demon', 85, 3750, [], [], []],
        ],
    });
});
