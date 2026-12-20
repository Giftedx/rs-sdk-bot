import { expect, test } from 'bun:test';
import { freeQuestEdges, isFreeQuestEdge, type QuestEdgeFields } from '../src/free-quest';

const at = (x: number, z: number) => ({ x, z, level: 0 });
const edge = (over: Partial<QuestEdgeFields> = {}): QuestEdgeFields => ({ kind: 'quest', locName: 'cave', option: 'op1', from: at(10, 10), starts: [at(10, 11)], to: at(50, 50), exact: true, ...over });

test('a quest loc is a walker edge only when the walker can test each of its checks', () => {
    expect(isFreeQuestEdge(edge())).toBe(true);
    expect(isFreeQuestEdge(edge({ requires: { varps: [{ varp: 'upass', op: '>=', value: 4, quest: true }], skills: [{ name: 'agility', level: 28 }] } }))).toBe(true);
    for (const gate of [
        { kind: 'minigame' }, { option: 'opu' }, { exact: false }, { failure: {} }, { via: {} }, { fee: 10 }, { choices: ['Yes'] },
        { conditions: ['random(250) = 0'] }, { consumes: ['rope'] }, { damage: ['calc((stat(hitpoints) * 15) / 100)'] },
        { requires: { items: [{ item: 'rope' }] } }, { requires: { useItem: {} } },
        { requires: { varps: [{ varp: 'druidspirit', op: '!', value: 110, quest: true }] } },
        { requires: { varps: [{ varp: 'elenaquestin', op: '=', value: '10 | 20', quest: true }] } },
        { requires: { varps: [{ varp: 'castlewars', op: '=', value: 1, quest: false }] } },
    ] as Partial<QuestEdgeFields>[]) expect(isFreeQuestEdge(edge(gate))).toBe(false);
});

test('a start tile with two landings for the same needs drops the loc, other needs and other tiles keep theirs', () => {
    // The battlement of Gu'Tanoth lands on either side by the start tile: one landing per tile.
    const sides = [edge({ starts: [at(10, 11)], to: at(9, 10) }), edge({ starts: [at(9, 10)], to: at(10, 11) })];
    expect(freeQuestEdges(sides)).toEqual(sides);
    // A raft with no parsed check that goes to one of two places from the same tile.
    const raft = [edge({ to: at(60, 60) }), edge({ to: at(70, 70) })];
    expect(freeQuestEdges(raft)).toEqual([]);
    // The unicorn door of the Underground Pass: the landing changes with the quest stage.
    const door = [
        edge({ to: at(60, 60), requires: { varps: [{ varp: 'upass', op: '>=', value: 4, quest: true }] } }),
        edge({ to: at(70, 70), requires: { varps: [{ varp: 'upass', op: '<', value: 4, quest: true }] } }),
    ];
    expect(freeQuestEdges(door)).toEqual(door);
    // A parse of another kind from the same tile counts: a minigame landing elsewhere drops the quest edge.
    expect(freeQuestEdges([edge(), edge({ kind: 'minigame', to: at(70, 70) })])).toEqual([]);
    // A loc and option the parser did not read in full stays out.
    expect(freeQuestEdges([edge()], [{ locName: 'cave', option: 'op1' }])).toEqual([]);
    expect(freeQuestEdges([edge()], [{ locName: 'cave', option: 'op2' }])).toEqual([edge()]);
});
