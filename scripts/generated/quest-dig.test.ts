import { readFileSync } from 'node:fs';
import { expect, test } from 'bun:test';

test('the talk with the panning guide answers each of his choice pages, also after he has had his tea', () => {
    const server = readFileSync('vendor/rs-sdk/server/content/scripts/quests/quest_itexam/scripts/panning_guide.rs2', 'utf8');
    const source = readFileSync('scripts/generated/quest-dig.ts', 'utf8');
    const list = /talkId\('panning guide', NPC\.guide, \[(.*?)\], /.exec(source)![1]!;
    const patterns = [...list.matchAll(/\/((?:[^/\\]|\\.)+)\/([a-z]*)/g)].map(m => new RegExp(m[1]!, m[2]));
    // converseDialogue (quest-lib.ts) clicks the first option in page order that a pattern matches.
    const pages = [...server.matchAll(/~p_choice\d\(([^)]*)\)/g)].map(m => [...m[1]!.matchAll(/"([^"]*)"/g)].map(o => o[1]!));
    expect(pages.map(options => options.find(o => patterns.some(p => p.test(o))))).toEqual(['So how do I become invited then?', 'Thank you!']);
});
