import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { crossGridUnderJournal } from '../src/quest/upass-grid';

// The engine in one tick: the inputs, the trap timer (not under a window), then two tiles of the walk. Every grid tile is
// a trap here. The lever runs beside it with no window open.
function engine(opts: { loseWindowAt?: number; dead?: boolean } = {}) {
    let pos = { worldX: 2481, worldZ: 9679 }, open = false, walking = false, tick = 0;
    const input: (() => void)[] = [], log: string[] = [];
    const send = (name: string, f: () => void) => async () => { log.push(name); input.push(f); };
    return {
        log, at: () => pos,
        q: {
            pos: () => pos, journalOpen: () => open,
            pull: send('pull', () => { walking = !opts.dead; }),
            openJournal: send('open', () => { open = true; }),
            closeJournal: send('close', () => { open = false; }),
            waitTicks: async () => {
                tick++;
                for (const f of input.splice(0)) f();
                if (tick === opts.loseWindowAt) open = false;
                if (!open && pos.worldX >= 2467 && pos.worldX <= 2476) { pos = { worldX: 2396, worldZ: 9559 }; walking = false; }
                else if (walking && pos.worldX > 2466) pos = { worldX: Math.max(2466, pos.worldX - 2), worldZ: Math.max(9673, pos.worldZ - 2) };
                else if (walking && !open) pos = { worldX: 2464, worldZ: 9677 };
            },
        },
    };
}

test('the walk to the lever crosses the grid with the journal open and pulls the lever when it closes', async () => {
    const run = engine();
    expect(await crossGridUnderJournal(run.q)).toBe(true);
    expect(run.at()).toEqual({ worldX: 2464, worldZ: 9677 });
    // The journal opens in a later tick than the click, and nothing closes it on the grid.
    expect(run.log).toEqual(['pull', 'open', 'close']);
});

test('a lost window ends in the pit, and a click with no walk gives up at once', async () => {
    const lost = engine({ loseWindowAt: 5 });
    expect(await crossGridUnderJournal(lost.q)).toBe(false);
    expect(lost.at().worldZ).toBeLessThan(9600);
    const dead = engine({ dead: true });
    expect(await crossGridUnderJournal(dead.q)).toBe(false);
    expect(dead.log).toEqual(['pull']);
});

test('the trap of the grid is a normal timer, which waits for the window to close', () => {
    const server = 'vendor/rs-sdk/server/';
    expect(readFileSync(`${server}content/scripts/quests/quest_upass/scripts/upass_grid.rs2`, 'utf8')).toContain('[timer,upass_grid_traps]');
    expect(readFileSync(`${server}engine/src/engine/entity/Player.ts`, 'utf8')).toContain('timer.type === PlayerTimerType.SOFT || this.canAccess()');
});
