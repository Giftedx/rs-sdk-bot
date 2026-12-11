import { expect, test } from 'bun:test';
import { parseStep } from '../../packages/core/src/chain-step';
import { holdCoinsStep, holdCoinsTarget, safeStop } from './retry-safe-stop';

const RUNE_PICKAXE = 'scripts/aio-skiller.ts thieving knights -- HOLD_COINS=32000 TICKS=4000';

test('HOLD_COINS farms only the shortfall: the knight worker gets TARGET_COINS = target - held', () => {
    const step = parseStep(RUNE_PICKAXE);
    expect(holdCoinsTarget(step)).toBe(32000);
    // The strict run held 9,135 coins before rune-pickaxe and picked a fixed 35,000 (hosted run 48184926601).
    const next = holdCoinsStep(step, 9135)!;
    expect(next.short).toBe(22865);
    expect(next.step.args).toEqual(['thieving', 'knights', 'TICKS=4000', 'TARGET_COINS=22865']);
    expect(next.step.script).toBe('scripts/aio-skiller.ts');
    // Holding the price already: no knight run.
    expect(holdCoinsStep(step, 32000)).toBeNull();
    expect(holdCoinsStep(step, 61339)).toBeNull();
});

test('a step with no HOLD_COINS runs unchanged; a bad target throws', () => {
    const plain = parseStep('scripts/aio-skiller.ts thieving knights -- TARGET_COINS=1500 TICKS=2000');
    expect(holdCoinsTarget(plain)).toBeNull();
    expect(holdCoinsStep(plain, 0)).toEqual({ step: plain, short: 0 });
    expect(() => holdCoinsTarget(parseStep('scripts/aio-skiller.ts thieving knights HOLD_COINS=-5'))).toThrow(/whole number/);
    // An env HOLD_COINS (before --) works the same and leaves no HOLD_COINS for the worker.
    const env = holdCoinsStep(parseStep('scripts/aio-skiller.ts HOLD_COINS=100 thieving knights'), 40)!;
    expect(env.step.env.HOLD_COINS).toBeUndefined();
    expect(env.step.args.at(-1)).toBe('TARGET_COINS=60');
    expect(safeStop('RESULT fail stopped hp=0 died=false')).toBe(true);
});
