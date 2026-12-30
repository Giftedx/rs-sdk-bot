import { expect, test } from 'bun:test';
import { parseConfigs } from '../src/config';
import { parseBarrowsChest, parseScriptSources, parseShopNpcs, questNames } from '../src/gear-sources';

test('the Ring of Charos uses the observed journal title for its quest and varp', () => {
    const title = 'Creature of Fenkenstrain';
    const labels = questNames([{ varp: 'fenk_quest', folder: 'quest_fenk' }], new Map([['creatureoffenkenstrain', title]]));
    expect(labels.folderToName.get('quest_fenk')).toBe(title);
    expect(labels.varpToName.get('fenk_quest')).toBe(title);
});

const names = questNames([{ varp: 'deathplateau', folder: 'quest_death' }, { varp: 'dragonquest', folder: 'quest_dragon' }], new Map([['deathplateau', 'Death Plateau'], ['dragonquest', 'Dragon Slayer']]));
const ids = new Map([['boots', 1], ['shield', 2], ['helm', 3], ['bark_helm', 4], ['clue_hat', 5]]);

const SHERPA = `[opnpc1,sherpa]
if(%death_equiproom = ^death_complete) {
    if(inv_total(inv, coins) < 12) {
    } else {
        inv_del(inv, coins, 12);
        inv_add(inv, boots, 1);
    }
}
`;

test('a coin check above inv_add is the price and the first if of the trigger is the gate', () => {
    const { npc } = parseScriptSources([{ file: 'scripts/quests/quest_death/scripts/sherpa.rs2', text: SHERPA }], ids, names);
    expect(npc).toEqual([{ npc: 'sherpa', item: 'boots', id: 1, cost: 12, gate: { text: '%death_equiproom = ^death_complete', src: 'scripts/quests/quest_death/scripts/sherpa.rs2:2', quest: 'Death Plateau' }, src: 'scripts/quests/quest_death/scripts/sherpa.rs2:6' }]);
});

test('a free hand-out names the quest of its varp; an unknown gate or an exchange is left out', () => {
    const duke = `[opnpc1,duke]\nif (%dragonquest >= ^dragon_complete) {\n}\n[label,duke_shield]\ninv_add(inv, shield, 1);\n`;
    const other = `[opnpc1,sage]\nif (%somethingelse = 1) {\n}\n[label,sage_gives]\ninv_add(inv, helm, 1);\n`;
    const exchange = `[opnpc1,smith]\n[label,smith_makes]\ninv_del(inv, hollow_bark, 2);\ninv_del(inv, coins, 6000);\ninv_add(inv, bark_helm, 1);\n`;
    const r = parseScriptSources([
        { file: 'scripts/areas/a/scripts/duke.rs2', text: duke },
        { file: 'scripts/areas/a/scripts/sage.rs2', text: other },
        { file: 'scripts/areas/a/scripts/smith.rs2', text: exchange },
    ], ids, names);
    expect(r.npc.map(n => [n.npc, n.item, n.cost, n.gate?.quest])).toEqual([['duke', 'shield', 0, 'Dragon Slayer']]);
});

test('quest folder calls without a price and clue reward procs are rows', () => {
    const quest = `[queue,x_complete]\ninv_add(inv, helm, 1);\n`;
    const clue = `[proc,trail_clue_hard_normal]\ninv_add(trail_rewardinv, clue_hat, 1);\n`;
    const r = parseScriptSources([
        { file: 'scripts/quests/quest_dragon/scripts/q.rs2', text: quest },
        { file: 'scripts/minigames/game_trail/scripts/hard/r.rs2', text: clue },
    ], ids, names);
    expect(r.quest).toEqual([{ quest: 'Dragon Slayer', item: 'helm', id: 3, src: 'scripts/quests/quest_dragon/scripts/q.rs2:2' }]);
    expect(r.clue).toEqual([{ tier: 'hard', item: 'clue_hat', id: 5, src: 'scripts/minigames/game_trail/scripts/hard/r.rs2:2' }]);
});

test('parseShopNpcs reads owned_shop params with the NPC spawns', () => {
    const blocks = parseConfigs('[oziach]\nname=Oziach\nparam=owned_shop,runeplateshop\n[bob]\nname=Bob\n', 'a.npc');
    expect(parseShopNpcs(blocks, n => (n === 'oziach' ? [{ x: 1, z: 2, level: 0 }] : []))).toEqual([{ shop: 'runeplateshop', npc: 'oziach', spawns: [{ x: 1, z: 2, level: 0 }] }]);
});

const ISLWYN = `[opnpc1,sherpa]
[label,sherpa_reward]
def_namedobj $gift = boots;
if ($choice = 2) {
    $gift = helm;
}
inv_add(inv, $gift, 1);
[label,sherpa_shop]
if (~sherpa_sell(shield, ^shield_price, "bow, new", "Oh well... see you later.") = true) {
}
[proc,sherpa_sell](namedobj $item, int $price, string $name, string $poor)(boolean)
if (inv_total(inv, coins) < $price) {
    return(false);
}
inv_del(inv, coins, $price);
inv_add(inv, $item, 1);
[label,sherpa_repair]
def_namedobj $made = bark_helm;
inv_del(inv, hollow_bark, 1);
inv_del(inv, coins, $cost);
inv_add(inv, $made, 1);
[proc,sherpa_undress]
def_namedobj $worn = clue_hat;
inv_delslot(worn, ^wearpos_hat);
inv_add(inv, $worn, 1);
`;

test('a give through a variable or a proc parameter names each item and the price of its call', () => {
    const file = 'scripts/quests/quest_death/scripts/sherpa.rs2';
    const r = parseScriptSources([{ file, text: ISLWYN }], ids, names, new Map([['shield_price', 750_000]]));
    expect(r.quest.map(q => [q.item, q.src])).toEqual([['boots', `${file}:7`], ['helm', `${file}:7`]]);
    expect(r.npc.map(n => [n.npc, n.item, n.cost, n.gate?.quest, n.src])).toEqual([['sherpa', 'shield', 750_000, 'Death Plateau', `${file}:9`]]);
});

const CHEST = `[oploc1,barrows_stone_chest_open]
~barrows_reward($potential);
[proc,barrows_rolls]()(int)
return(add(~barrows_killed_total, ^barrows_extra_rolls));
[proc,barrows_reward](int $potential)
    if ($killed > 0 & random(sub(450, multiply($killed, 58))) = 0) {
[proc,barrows_give_piece](int $given)(int)
~barrows_give(enum(int, namedobj, barrows_pieces, $piece), 1);
`;
const PIECES = parseConfigs(`[barrows_pieces]\ninputtype=int\noutputtype=namedobj\ndefault=null\n${Array.from({ length: 24 }, (_, i) => `val=${i},piece_${i}`).join('\n')}\n`, 'b.enum');

test('the Barrows chest gives each piece of its enum with the chance of one chest after six brothers', () => {
    const pieces = new Map(Array.from({ length: 24 }, (_, i) => [`piece_${i}`, 100 + i]));
    const tile = { x: 3551, z: 9694, level: 0 };
    const rows = parseBarrowsChest([{ file: 'c.rs2', text: CHEST }], PIECES, pieces, new Map([['barrows_extra_rolls', 1]]), () => [tile]);
    expect(rows).toHaveLength(24);
    // 7 rolls of 1 in 102, and 24 pieces.
    expect(rows[5]).toEqual({ chest: 'barrows_stone_chest_open', place: 'Barrows', item: 'piece_5', id: 105, chance: 7 / 102 / 24, src: 'b.enum:10', at: [tile] });
    expect(() => parseBarrowsChest([{ file: 'c.rs2', text: CHEST.replace('450', '$base') }], PIECES, pieces, new Map([['barrows_extra_rolls', 1]]), () => [])).toThrow('Barrows');
    expect(parseBarrowsChest([], PIECES, pieces, new Map(), () => [])).toEqual([]);
});
