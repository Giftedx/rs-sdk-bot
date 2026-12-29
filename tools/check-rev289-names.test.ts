import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isPinnedForm, loadNameSets, nearestName, scanNames, type NameSets } from './check-rev289-names';

const sets = loadNameSets();

function scanText(text: string) {
    const dir = mkdtempSync(join(tmpdir(), 'names-'));
    try {
        const file = join(dir, 'sample.ts');
        writeFileSync(file, text);
        return scanNames({ sets, files: [file], allow: [] }).faults;
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

describe('rev289 name sweep', () => {
    test('the name sets read the content', () => {
        expect(sets.items.has('bronze axe')).toBe(true);
        expect(sets.npcs.has('cook')).toBe(true);
        expect(sets.quests.has("cook's assistant")).toBe(true);
        expect(sets.quests.has("hero's quest")).toBe(true);
        expect(sets.all.has('abyssal whip')).toBe(true);
        expect(sets.all.has('twisted bow')).toBe(false);
    });

    test('pinned forms map to real names', () => {
        expect(isPinnedForm('studded chap', sets)).toBe(true);
        expect(isPinnedForm('mort myre fungus', sets)).toBe(true);
        expect(isPinnedForm('guam potion (unf)', sets)).toBe(true);
        expect(isPinnedForm('abyssal whip', sets)).toBe(true);
        expect(isPinnedForm('twisted bow', sets)).toBe(false);
    });

    test('a game call with a name that the content lacks is a fault', () => {
        const faults = scanText(`bot.findInventoryItem('Twisted bow');\nbot.findBankItem('Bronze axe');\nbot.findInventoryItem('Abyssal whip');\nbot.findBankItem(/longbow \\(u\\)/i);`);
        expect(faults.map(f => `${f.kind}:${f.text}`)).toEqual(['osrs-only:Twisted bow', 'osrs-only:longbow \\(u\\)']);
    });

    test('display names only: a debugname or an unstrung-bow pattern matches nothing', () => {
        // The content names an unstrung bow like the strung one, and "Bow string" has a space.
        expect(sets.all.has('unstrung oak longbow')).toBe(false);
        expect(sets.all.has('bow string')).toBe(true);
        expect(sets.all.has('guamvial')).toBe(false);
        const faults = scanText(`bot.withdrawItem(/^unstrung .*longbow$/i, 14);\nbot.withdrawItem(/bowstring/i, 14);\nbot.withdrawItem(/bow string/i, 14);`);
        expect(faults.map(f => f.text)).toEqual(['^unstrung .*longbow$', 'bowstring']);
    });

    test('the patterns of a local helper are checked', () => {
        const faults = scanText(`const findItem = (re: RegExp) => inv().find(i => re.test(i.name));\nfindItem(/headless arrow/i);\nfindItem(/bronze arrowtips/i);\nfindItem(/longbow \\(u\\)/i);`);
        expect(faults.map(f => f.text)).toEqual(['longbow \\(u\\)']);
    });

    test('a name table with a spelling mismatch or an unknown name is a fault', () => {
        const faults = scanText(`const T = ['Bronze axe', 'Iron axe', 'Steel axe', 'Heroes Guild helm', 'Dragon medium helm'];`);
        expect(faults.map(f => f.text).sort()).toEqual(['Dragon medium helm', 'Heroes Guild helm']);
    });

    test('the destination of a journey is a place, and the names beside it stay checked', () => {
        const faults = scanText(`const T = [{ destination: 'Port Nowhere', npc: 'Cow', item: 'Bronze axe', tool: 'Iron axe', gift: 'Dragon medium helm' }];`);
        expect(faults.map(f => f.text)).toEqual(['Dragon medium helm']);
    });

    test('an id beside a name must name that item', () => {
        const axe = [...sets.idNames.obj].find(([, names]) => names.includes('bronze axe'))![0];
        const shark = [...sets.idNames.obj].find(([, names]) => names.includes('shark'))![0];
        const faults = scanText(`const a = { id: ${axe}, name: 'Bronze axe' };\nconst b = { id: ${shark}, name: 'Bronze axe' };\nconst c = { itemId: 99999 };`);
        expect(faults.map(f => `${f.kind}:${f.text}`)).toEqual([`bad-id:${shark}`, 'bad-id:99999']);
    });

    test('a quest helper must talk to a real NPC', () => {
        const faults = scanText(`await q.talk('x', /^cook$/i, []);\nawait q.talk('y', /^zulrah$/i, []);`);
        expect(faults.map(f => f.text)).toEqual(['/^zulrah$/i']);
    });

    test('the label of a reconcileLoadout call is error text, not a name', () => {
        const faults = scanText(`await reconcileLoadout(s, { style: 'magic', pin: {}, label: 'alch stage' });
await other(s, { label: 'alch stage', a: 'Bronze axe', b: 'Shark', c: 'Rune scimitar' });`);
        expect(faults.filter(f => f.file.endsWith(':1'))).toEqual([]);
        expect(faults.some(f => f.file.endsWith(':2') && f.text === 'alch stage')).toBe(true);
    });

    test('scripts and packages hold no name that the revision-289 content lacks', () => {
        const scan = scanNames();
        expect(scan.namesChecked).toBeGreaterThan(500);
        expect(scan.faults).toEqual([]);
    }, 60_000);

    test('nearestName matches anagrams, tie-breaks to earliest index, bounds edits, and matches brute-force reference', () => {
        const list = [
            'bronze axed',
            'mithril axex',
            'mithril axey',
            'axe bronze',
            'steel battleaxeq',
            'steel battleaxew',
            'dragon two handed sword',
            'two handed sword dragon',
            'short',
        ];
        const syn: NameSets = {
            all: new Set(list),
            items: new Set(list),
            npcs: new Set(),
            locs: new Set(),
            quests: new Set(),
            list,
            npcList: [],
            debugs: new Set(),
            idNames: { obj: new Map(), npc: new Map(), loc: new Map() },
        };
        const brute = (text: string): string | null => {
            const t = text.trim().toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ');
            if (t.length < 8) return null;
            const words = t.split(' ').sort().join(' ');
            const dist = (a: string, b: string) => {
                if (Math.abs(a.length - b.length) > 2) return 3;
                let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
                for (let i = 1; i <= a.length; i++) {
                    const cur = [i];
                    let m = i;
                    for (let j = 1; j <= b.length; j++) {
                        cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
                        if (cur[j]! < m) m = cur[j]!;
                    }
                    if (m > 2) return 3;
                    prev = cur;
                }
                return prev[b.length]!;
            };
            let best: string | null = null;
            let bestD = 3;
            for (const n of list) {
                if (n.split(' ').sort().join(' ') === words) return n;
                const d = dist(t, n);
                if (d < bestD) { bestD = d; best = n; }
            }
            return best;
        };
        expect(nearestName('short', syn)).toBeNull();
        expect(nearestName('shortes', syn)).toBeNull();
        expect(nearestName('Bronze_Axe', syn)).toBe('axe bronze');
        expect(nearestName('Bronze_Axe', syn)).toBe('axe bronze');
        expect(nearestName('mithril axez', syn)).toBe('mithril axex');
        expect(nearestName('steel battleaxzz', syn)).toBe('steel battleaxeq');
        expect(nearestName('handed dragon sword two', syn)).toBe('dragon two handed sword');
        expect(nearestName('completely unknown item', syn)).toBeNull();
        for (const q of [
            'bronze axee', 'bronze axef', 'mithril axez', 'mithril axezz', 'steel battleaxzz',
            'handed sword dragon two', 'dragon axex', 'short', 'shorty1', 'abcdefgh',
            'unknown long string', 'axe bronze', 'bronze_axe',
        ]) {
            expect(nearestName(q, syn)).toBe(brute(q));
        }
    });

    test('fault line numbers handle LF, CRLF, and CR endings identically', () => {
        const lf = scanText("const a = 1;\nconst b = 2;\nbot.findInventoryItem('Twisted bow');");
        const crlf = scanText("const a = 1;\r\nconst b = 2;\r\nbot.findInventoryItem('Twisted bow');");
        const cr = scanText("const a = 1;\rconst b = 2;\rbot.findInventoryItem('Twisted bow');");
        expect(lf.map(f => f.file.split('/').pop())).toEqual(['sample.ts:3']);
        expect(crlf.map(f => f.file.split('/').pop())).toEqual(['sample.ts:3']);
        expect(cr.map(f => f.file.split('/').pop())).toEqual(['sample.ts:3']);
    });

    test('ast cache reuses clean summary and invalidates same-length edits', () => {
        const dir = mkdtempSync(join(tmpdir(), 'names-cache-'));
        try {
            const file = join(dir, 'sample.ts');
            const cachePath = join(dir, 'cache', 'rev289-names-v1.json');
            writeFileSync(file, "bot.findInventoryItem('Bronze axe');\n");
            const first = scanNames({ sets, files: [file], allow: [], cachePath });
            expect(first.faults).toEqual([]);
            expect(existsSync(cachePath)).toBe(true);

            const hit = scanNames({ sets, files: [file], allow: [], cachePath });
            expect(hit.faults).toEqual([]);

            // Overwrite with identical byte length.
            writeFileSync(file, "bot.findInventoryItem('Bronze axz');\n");
            const afterEdit = scanNames({ sets, files: [file], allow: [], cachePath });
            expect(afterEdit.faults.map(f => `${f.kind}:${f.text}`)).toEqual(['mismatch:Bronze axz']);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    test('ast cache ignores corrupt json or mismatched version', () => {
        const dir = mkdtempSync(join(tmpdir(), 'names-corrupt-'));
        try {
            const file = join(dir, 'sample.ts');
            const cachePath = join(dir, 'rev289-names-v1.json');
            writeFileSync(file, "bot.findInventoryItem('Twisted bow');\n");

            writeFileSync(cachePath, JSON.stringify({ version: 999, tsVersion: '0.0.0', files: {} }));
            const mismatchVer = scanNames({ sets, files: [file], allow: [], cachePath });
            expect(mismatchVer.faults.map(f => `${f.kind}:${f.text}`)).toEqual(['osrs-only:Twisted bow']);

            writeFileSync(cachePath, '{broken');
            const corrupt = scanNames({ sets, files: [file], allow: [], cachePath });
            expect(corrupt.faults.map(f => `${f.kind}:${f.text}`)).toEqual(['osrs-only:Twisted bow']);
            expect(JSON.parse(readFileSync(cachePath, 'utf8')).version).toBe(2);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
