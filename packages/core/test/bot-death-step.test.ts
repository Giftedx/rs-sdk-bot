import { expect, test } from 'bun:test';
import { deathNeedsAlert, deathStep, errorNamesDeath, namesDeath, sessionDied, stopReasonOf, unseenDeath } from '../src/bot';

const alive = (lifeId: number, respawnCount = 0) => ({ isDead: false, respawnCount, lifeId });
const dead = (lifeId: number, respawnCount = 0) => ({ isDead: true, respawnCount, lifeId });

test('by default a death is a stop', () => {
    const born = alive(1);
    expect(deathStep(born, alive(1), false, false)).toEqual({ died: false, born, seen: false, announce: false });
    expect(deathStep(born, dead(1), false, false).died).toBe(true);
    expect(deathStep(born, alive(2, 1), false, false).died).toBe(true);
});

test('a respawn is a death when the Hitpoints never read 0', () => {
    // Cut sweep 52755604525, rc-fire-yanille seed 7: 99 Hitpoints, 1 at the lethal hit in the Body altar, 99 in Lumbridge.
    const altar = { x: 2892, z: 4814, level: 0 }, home = { worldX: 3222, worldZ: 3218, level: 0, isDead: false };
    const said = (tick: number, text = 'Oh dear you are dead!', type = 0) => () => [{ type, text, tick }];
    expect(unseenDeath(altar, home, 9135, said(9135))).toBe(true);
    // A home teleport, an old death, the words of a player, and a tick with no jump.
    expect(unseenDeath(altar, home, 9135, () => [])).toBe(false);
    expect(unseenDeath(altar, home, 9135, said(9000))).toBe(false);
    expect(unseenDeath(altar, home, 9135, said(9135, 'Oh dear you are dead!', 2))).toBe(false);
    expect(unseenDeath({ x: 3222, z: 3218, level: 0 }, home, 9136, said(9135))).toBe(false);
    expect(unseenDeath(altar, { ...home, isDead: true }, 9135, said(9135))).toBe(false);
    expect(unseenDeath(undefined, home, 9135, said(9135))).toBe(false);
});

test('the death message of another player is no death', () => {
    const altar = { x: 2892, z: 4814, level: 0 }, home = { worldX: 3222, worldZ: 3218, level: 0, isDead: false }, text = 'Oh dear you are dead!';
    expect(unseenDeath(altar, home, 50, () => [{ type: 0, text, sender: '', tick: 50 }])).toBe(true);
    for (const type of [0, 1, 2, 3, 6, 7]) expect(unseenDeath(altar, home, 50, () => [{ type, text, sender: 'Someone', tick: 50 }])).toBe(false);
    // A real message, but the jump comes later: a home teleport after a respawn elsewhere.
    expect(unseenDeath(altar, home, 53, () => [{ type: 0, text, sender: '', tick: 50 }])).toBe(false);
});

test('0 Hitpoints and the death message together are one death', () => {
    const born = alive(1), hit = deathStep(born, dead(1), true, false), respawn = deathStep(hit.born, alive(2, 1), true, hit.seen, true);
    expect([hit.announce, respawn.announce]).toEqual([true, false]);
    expect(respawn.born).toEqual(alive(2, 1));
    expect(deathStep(respawn.born, alive(2, 1), true, respawn.seen)).toMatchObject({ died: false, announce: false });
    // Only the message: one announcement, or one stop.
    expect(deathStep(born, alive(1), true, false, true)).toEqual({ died: false, born, seen: false, announce: true });
    expect(deathStep(born, alive(1), false, false, true).died).toBe(true);
});

test('with continueAfterDeath a death asks for one DEATH line, moves the baseline to the new life and is not a stop', () => {
    const born = alive(1);
    // Dead: announced once, no stop, the baseline stays until the account is alive in the new life.
    const first = deathStep(born, dead(1), true, false);
    expect(first).toEqual({ died: false, born, seen: true, announce: true });
    const still = deathStep(first.born, dead(1), true, first.seen);
    expect(still).toEqual({ died: false, born, seen: true, announce: false });
    // Alive in the new life: the baseline moves, and a later check sees no death.
    const respawned = deathStep(still.born, alive(2, 1), true, still.seen);
    expect(respawned).toEqual({ died: false, born: alive(2, 1), seen: false, announce: false });
    expect(sessionDied(respawned.born, alive(2, 1))).toBe(false);
    // A second death is announced again.
    expect(deathStep(respawned.born, dead(2, 1), true, respawned.seen)).toMatchObject({ died: false, seen: true, announce: true });
    // A respawn seen in one tick is announced and moves the baseline at once.
    expect(deathStep(alive(1), alive(2, 1), true, false)).toEqual({ died: false, born: alive(2, 1), seen: false, announce: true });
});

test('after a death that the caller handles, a stop file, a lost lease and a stall still end the session', () => {
    const base = { stallTicks: 3000, stopFile: () => false, leaseLost: () => false, stalled: () => false };
    // The tick of a death, with continueAfterDeath, is not died, so the other reasons are read.
    const afterDeath = (o: Partial<Parameters<typeof stopReasonOf>[0]>) => stopReasonOf({ ...base, died: false, stopTicks: 25, ...o });
    expect(afterDeath({})).toBeNull();
    expect(afterDeath({ stopFile: () => true })).toBe('stop file');
    expect(afterDeath({ leaseLost: () => true })).toBe('fleet controller lease unavailable');
    // The controller writes a stop file for each account when it loses its lease.
    expect(afterDeath({ leaseLost: () => true, stopFile: () => true })).toBe('fleet controller lease unavailable');
    expect(afterDeath({ stopTicks: 50, stalled: () => true })).toBe('no progress: 3000 ticks without xp, items, a new dialog or a journey');
    // The checks run every 25 and 50 ticks only; a death is a stop in the default case.
    expect(afterDeath({ stopTicks: 24, stopFile: () => true })).toBeNull();
    expect(afterDeath({ stopTicks: 25, stalled: () => true })).toBeNull();
    expect(stopReasonOf({ ...base, died: true, stopTicks: 1 })).toBe('died');
});

test('a live death writes an alert, and a death that the caller planned at that tile does not', () => {
    const inPit = (at: { x: number }) => at.x === 3350;
    const at = (x: number) => ({ x, z: 3250, level: 0 });
    expect(deathNeedsAlert(false, at(3350), undefined)).toBe(true);
    expect(deathNeedsAlert(false, at(3350), inPit)).toBe(false);
    expect(deathNeedsAlert(false, at(3376), inPit)).toBe(true);
    // The place of the death is not known.
    expect(deathNeedsAlert(false, null, inPit)).toBe(true);
    expect(deathNeedsAlert(true, at(3376), undefined)).toBe(false);
});

test('a text names a death only when something died', () => {
    const none = ['RESULT fail x died=false hpMin=40', '{"died":false,"failure":"no pickaxe"}', '{"died": null}', 'died=0', 'diedA=1'];
    const dead = ['RESULT fail died during to gerrant', 'x died=true', '{"died":true}', 'stopped=died', 'Error: player died'];
    for (const text of none) expect([text, namesDeath(text), errorNamesDeath(text)]).toEqual([text, false, false]);
    for (const text of dead) expect([text, namesDeath(text), errorNamesDeath(text)]).toEqual([text, true, true]);
    for (const text of ['Cook job death', 'isDead']) expect([text, errorNamesDeath(text)]).toEqual([text, true]);
    for (const text of ['short of 9 Death runes', 'missing Death rune', 'death rocks down', 'isDead=false']) expect([text, errorNamesDeath(text)]).toEqual([text, false]);
});
