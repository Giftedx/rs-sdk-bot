import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isClaimHeldResult } from '../../packages/brain/src/outcome-text';
import { partnerClaimHold, type PartnerClaimDeps } from './owner-hold';

const deps = (refusal: PartnerClaimDeps['refusal'], log: string[] = []): PartnerClaimDeps => ({
    server: name => (name === 'Billionaire' ? 'rs-sdk-demo.fly.dev' : 'localhost:8888'),
    side: () => 'local',
    refusal,
    log: line => log.push(line),
});

test('a partner whose claim refuses a login stops the stage with a hold that the swarm does not retry', async () => {
    const asked: unknown[] = [];
    const held = 'fleet account claim held by swarm (billionaire by pid 30696 since 2026-12-16T22:32:10.932Z; logout held)';
    const hold = await partnerClaimHold('Billionaire', deps(async input => { asked.push(input); return held; }));
    expect(asked).toEqual([{ account: 'Billionaire', server: 'rs-sdk-demo.fly.dev', side: 'local' }]);
    expect(hold).toBe('partner Billionaire needs a session recovery: its account claim is held by swarm '
        + '(billionaire by pid 30696 since 2026-12-16T22:32:10.932Z; logout held)');
    // The swarm retries a "fleet account claim held" result after a backoff (worker-outcome-inbox.ts gateHeldRunEnd).
    expect(isClaimHeldResult(`RESULT fail Stopped before plan-32-qp-free-early: ${hold}`)).toBe(false);
    expect(isClaimHeldResult(`RESULT fail Stopped before plan-32-qp-free-early: ${held}`)).toBe(true);
    expect(await partnerClaimHold('Mightyrod', deps(async () => 'fleet trade claim held for order o-1'))).toBe(
        'partner Mightyrod needs a session recovery: its trade claim is held for order o-1');
});

test('a partner a login can take, or a claim that cannot be read, does not stop the stage', async () => {
    expect(await partnerClaimHold('Mightyrod', deps(async () => undefined))).toBeUndefined();
    const log: string[] = [];
    expect(await partnerClaimHold('Mightyrod', deps(async () => { throw Error('fleet swarm claim authority timed out'); }, log))).toBeUndefined();
    expect(log).toEqual(['[live-runner] PARTNER_CLAIM_CHECK Mightyrod unknown: Error: fleet swarm claim authority timed out']);
});

test('the runner checks the partner of a stage before the launch, and stops logged out', () => {
    const src = readFileSync(join(import.meta.dir, 'live-runner.ts'), 'utf8');
    const check = src.indexOf('const partnerHold = partner ? await partnerClaimHold(partner) : undefined;');
    expect(check).toBeGreaterThan(src.indexOf('const prestage = prestages.get(stage.id);'));
    expect(check).toBeLessThan(src.indexOf('const launchHold = liveHold(account, altOf(stage));'));
    expect(src.slice(check, check + 300)).toContain("await settleCarried(true, `partner claim before ${stage.id}`);");
    expect(src.slice(check, check + 400)).toContain('throw new StageFailure(`Stopped before ${stage.id}: ${partnerHold}`, false);');
});

test('the program that prepares a partner gets the release of the checkout, which it loads, and not the pinned one of the runner', () => {
    const src = readFileSync(join(import.meta.dir, 'live-runner.ts'), 'utf8');
    expect(src).toContain('runPartnerPrestage(pre, liveStageEnv(target, process.env, await cachedReleaseForAsync([], ROOT)),');
});
