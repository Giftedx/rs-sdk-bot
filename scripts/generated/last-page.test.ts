import { expect, test } from 'bun:test';
import { endsBlock, isLastPage, lastPages, literalPattern, parseBlocks, warmLastPages } from './last-page';
import { converseDialogue } from './quest-lib';

const CONTENT = `
[oploc2,vine]
~herb("vine", unidentified_snake_weed);

[proc,herb](string $str, namedobj $unid)
mes("You search the <$str>...");
if (inv_freespace(inv) = 0) {
    ~objbox($unid, "You find a herb, but you have no place to store it.", 250, 0, 0);
    return;
}
inv_add(inv, $unid, 1);
~objbox($unid, "You find a herb in the jungle.", 250, 0, 0);

[oploc2,crate]
~mesbox("You climb inside the crate and wait.");
p_teleport(0_43_153_26_47);
~mesbox("You feel the crate being put down.");
@leave_crate;

[label,leave_crate]
~mesbox("You climb out of the crate and look around.");

[opnpc1,guard]
~chatnpc("Halt! Who goes there, stranger?");
if (%quest = 1) {
    ~chatplayer("Just a friend of the king, sir.");
}

[opheld1,book]
def_int $page = 0;
while ($page < 2) {
    ~mesbox("You read a page of the old book.");
    $page = calc($page + 1);
}

[opheldu,boneshard]
stat_advance(crafting, 30);
inv_add(inv, bonekey, 1);
~mesbox("You successfully make a key out of the bone shard.");
return;

[opheld2,bones]
~mesbox("You find a herb in the jungle.");
~mesbox("Another page follows this one.");
`;

test('a page is the last when nothing after it in its script can show a page or pause', () => {
    const last = lastPages(parseBlocks(CONTENT));
    // Each call of the proc ends its script (the vine's oploc), so both proc pages are last. "You find a herb in the
    // jungle." is also a middle page of the bones script: a text shown as a middle page anywhere is not last.
    expect(last.get('You find a herb, but you have no place to store it.')).toBe(true);
    expect(last.get('You find a herb in the jungle.')).toBe(false);
    // A teleport is no pause, but a page and a jump follow.
    expect(last.get('You climb inside the crate and wait.')).toBe(false);
    expect(last.get('You feel the crate being put down.')).toBe(false);
    expect(last.get('You climb out of the crate and look around.')).toBe(true);
    // The guard's page has a page after it in a branch; the player's page ends the script.
    expect(last.get('Halt! Who goes there, stranger?')).toBe(false);
    expect(last.get('Just a friend of the king, sir.')).toBe(true);
    // An XP drop can level up: levelup.rs2 shows its page after the script ends.
    expect(last.get('You successfully make a key out of the bone shard.')).toBe(false);
    // A page in a loop shows again.
    expect(last.get('You read a page of the old book.')).toBe(false);
});

test('endsBlock stops at a return and sees a pause on the same line after the call', () => {
    expect(endsBlock(['~mesbox("A long enough text.");', 'return;', '~mesbox("Never shown here.");'], 0)).toBe(true);
    expect(endsBlock(['~mesbox("A long enough text."); ~mesbox("Next page.");'], 0)).toBe(false);
    expect(endsBlock(['~mesbox("A long enough text.");', '%quest = 2;', 'inv_del(inv, coins, 1);'], 0)).toBe(true);
});

test('a page literal matches its page with interpolations, line breaks and the continue text', () => {
    const re = literalPattern('You hand <$name> the <oc_name($obj)>.|Thanks!')!;
    expect(re.test('You hand Bob the bucket of milk. Thanks!')).toBe(true);
    expect(re.test('You hand Bob the bucket of milk. Thanks! More text')).toBe(false);
    expect(literalPattern('Ok.')).toBeNull();
    const table = [{ re: literalPattern('You find a herb.')!, last: true }];
    expect(isLastPage('You find a herb. Click here to continue', table)).toBe(true);
    expect(isLastPage('You find a herb.', [...table, { re: literalPattern('You find a herb.')!, last: false }])).toBe(false);
    expect(isLastPage('Some other page entirely.', table)).toBe(false);
});

test('the content holds the jungle potion herb page as a last page, and the crate ride pages as middle pages', () => {
    warmLastPages();
    // quest_junglepotion.rs2 junglepotion_pick_herb ends on this objbox; quest_arthur.rs2's crate ride jumps after its page.
    expect(isLastPage('You find a herb. Click here to continue')).toBe(true);
    expect(isLastPage('You feel the crate being put down. Click here to continue')).toBe(false);
});

test('converse returns on the state of the last page click, not a tick later', async () => {
    let tick = 0, open = true, closedAt = -1;
    const ok = await converseDialogue({
        tick: () => tick, stopped: () => false, guard: async () => {},
        dialog: () => ({ isOpen: open, isWaiting: false, options: [{ text: 'Click here to continue' }] }),
        live: () => undefined,
        click: async () => ({ success: true }),
        wait: async () => { tick++; open = false; },
        fail: async msg => { throw Error(msg); }, log: () => {},
        planGrace: () => false,
        clicked: () => { closedAt = tick; },
        closedEarly: () => closedAt === tick,
    }, [], () => !open || closedAt === tick, 10);
    expect(ok).toBe(true);
    expect(tick).toBe(0);
});

test('converse without the early close waits a tick for the closed state', async () => {
    let tick = 0, open = true;
    const ok = await converseDialogue({
        tick: () => tick, stopped: () => false, guard: async () => {},
        dialog: () => ({ isOpen: open, isWaiting: false, options: [{ text: 'Click here to continue' }] }),
        live: () => undefined,
        click: async () => ({ success: true }),
        wait: async () => { tick++; open = false; },
        fail: async msg => { throw Error(msg); }, log: () => {},
        planGrace: () => false,
    }, [], () => !open, 10);
    expect(ok).toBe(true);
    expect(tick).toBe(1);
});

test('a page in one branch of an if-else or one case of a switch is last when the other branches hold pages', () => {
    // quest_murder.rs2 [oploc2,quest_murder_beehive], trimmed: one mesbox in each branch, then return.
    const beehive = parseBlocks(`
[oploc2,beehive]
if (%quest >= 2) {
    if (%sus = 1) {
        ~mesbox("The beehive buzzes with activity.|These bees definitely don't seem poisoned at all.");
    } else if (%sus = 2) {
        ~mesbox("The hive is quiet today, with only a few bees.");
    } else {
        ~mesbox("The hive is empty. There are a few dead bees.");
    }
    return;
}
mes("It's a beehive.");

[opnpc1,general]
switch_int (%quest) {
    case 2 : ~chatnpc("Bring us orange armour then, little human.");
    case 3 :
        ~chatnpc("Blue might be better, go and get us some blue armour.");
    default : ~chatnpc("Go away, little human, we are busy arguing.");
}

[opnpc1,sage]
if (%quest = 1) {
    ~chatnpc("Come back when the stars are right, traveller.");
} else {
    ~chatnpc("The stars are right tonight, traveller.");
}
~chatplayer("I will wait for the night sky then.");
`);
    const last = lastPages(beehive);
    expect(last.get("The beehive buzzes with activity.|These bees definitely don't seem poisoned at all.")).toBe(true);
    expect(last.get('The hive is quiet today, with only a few bees.')).toBe(true);
    expect(last.get('The hive is empty. There are a few dead bees.')).toBe(true);
    expect(last.get('Bring us orange armour then, little human.')).toBe(true);
    expect(last.get('Blue might be better, go and get us some blue armour.')).toBe(true);
    expect(last.get('Go away, little human, we are busy arguing.')).toBe(true);
    // A page after the whole chain still runs after each branch.
    expect(last.get('Come back when the stars are right, traveller.')).toBe(false);
    expect(last.get('The stars are right tonight, traveller.')).toBe(false);
    expect(last.get('I will wait for the night sky then.')).toBe(true);
});

test('a skipped sibling never hides a pause after the closing brace or an incomplete branch', () => {
    const branch = ['if (%quest = 1) {', '~mesbox("A long enough page.");', '} else {'];
    expect(endsBlock([...branch, '} p_delay(2);'], 1)).toBe(false);
    expect(endsBlock([...branch, '} if (~check()) {', 'return;', '}'], 1)).toBe(false);
    expect(endsBlock([...branch, '~mesbox("An incomplete block.");'], 1)).toBe(false);
    expect(endsBlock([...branch, '~mesbox("The opening brace { is literal.");', '}', '~chatnpc("More to say.");'], 1)).toBe(false);
    expect(endsBlock([...branch, '}', '~chatnpc("More to say.");'], 1)).toBe(false);
    expect(endsBlock(['switch_int (%quest) {', 'case 1: ~mesbox("First branch.");', 'case 2: ~mesbox("Second branch.");', '} p_delay(1);'], 1)).toBe(false);
    expect(endsBlock(['~mesbox("Before the switch."); switch_int (%quest) {', 'case 1: ~mesbox("More to say.");', '}'], 0)).toBe(false);
});

test('indexed isLastPage matches unindexed RegExp scan across exact, pipe, wildcard, short-tail, and non-ASCII content pages', () => {
    warmLastPages();
    // Exact literal (no <...> or |), pipe break, <br>/<$var> wildcards, speaker-prefixed, mixed-case, and middle-page overrides.
    const probes: [string, boolean][] = [
        ['You find a herb. Click here to continue', true],
        ['NPC: YOU FIND A HERB. click here to continue', true],
        ['You feel the crate being put down. Click here to continue', false],
        ['You find a herb. Extra words after the end.', false],
        ['Some completely unknown dialog text that matches nothing.', false],
    ];
    for (const [text, expected] of probes) {
        expect(isLastPage(text)).toBe(expected);
    }
    // Verify multi-call lines and multi-level proc chains in lastPages().
    const chained = parseBlocks(`
[opnpc1,caller]
~inner_last(); ~helper_noop();

[proc,helper_noop]
mes("no pause");

[proc,inner_last]
~mesbox("Chained proc last page text.");

[opnpc1,dup_line]
~dup_proc(); ~dup_proc();

[proc,dup_proc]
~mesbox("Called twice on one line page.");
`);
    const lp = lastPages(chained);
    // caller has ~helper_noop() after ~inner_last() (MAY_PAUSE matches ~), so neither proc is last.
    expect(lp.get('Chained proc last page text.')).toBe(false);
    expect(lp.get('Called twice on one line page.')).toBe(false);
});

