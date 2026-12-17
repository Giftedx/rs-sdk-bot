import { describe, expect, test } from 'bun:test';
import { dirname } from 'node:path';
import { LIVE_RUN_DIR, abortFlagPath, plannedLowHpPath } from './live-flags';

describe('live-flags', () => {
    test('two accounts get two abort flags, so one account abort does not stop the other run', () => {
        expect(abortFlagPath('IronKilt')).not.toBe(abortFlagPath('HaggisIron'));
        expect(plannedLowHpPath('IronKilt')).not.toBe(plannedLowHpPath('HaggisIron'));
    });

    test('one account has one flag of each kind, whatever the name case', () => {
        expect(abortFlagPath('IronKilt')).toBe(abortFlagPath('ironkilt'));
        expect(abortFlagPath('IronKilt')).not.toBe(plannedLowHpPath('IronKilt'));
    });

    test('the flags stay in the live-run folder', () => {
        expect(dirname(abortFlagPath('Iron Kilt/..'))).toBe(LIVE_RUN_DIR);
        expect(dirname(plannedLowHpPath('HaggisIron'))).toBe(LIVE_RUN_DIR);
    });
});
