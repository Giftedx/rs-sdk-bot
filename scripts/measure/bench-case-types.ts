// Shared BenchCase type definition used by aio-bench-cases.ts and modular case manifest files.
import type { SaveConfig } from '../../packages/practice/src/presets';

export type BenchCase = {
  key: string;
  engineEnv?: Record<string, string>;
  script: string;
  preset: string;
  presetConfig?: SaveConfig;
  scriptArgs: string[];
  pass: (stdout: string) => boolean;
  timeoutMs?: number;
  jobFiles?: Record<string, unknown>;
  // The account's status row holds the preset bank before the run, as a live account's row does after a bank visit
  // (status.ts loads it as the bank view, Session.bankView). Without it a fresh account has no bank view.
  // 'account' also gives the row the skills, the pack and the gear, as the plan row runner reads them after a restart.
  bankSeen?: boolean | 'account';
  companions?: { suffix: string; preset: string; presetConfig?: SaveConfig }[];
  output?: RegExp;
  known?: string;
  // The worker waits for a world event logged out (packages/core/src/wait-offline.ts offlineClock): the engine gets the
  // save port, which runs the parked world.
  offlineWait?: boolean;
  // The case plays with the Iron Man rules (soloRule): its workers attach the shop guard, or buy nothing.
  solo?: true;
  // Why this case plays without the Iron Man rules (soloRule), for example a helper that trades.
  notSolo?: string;
};

const caseText = (c: Pick<BenchCase, 'script' | 'scriptArgs'>): string => [c.script, ...c.scriptArgs].join(' ');

/** The case names the rule itself. IRONMAN_LIVE_STAGE=1 has the ground rules without the packet gate of trades and shops. */
export const namesSoloRule = (c: Pick<BenchCase, 'script' | 'scriptArgs'>): boolean => /\bIRONMAN_(?:ELIGIBLE|LIVE_STAGE)=1\b/.test(caseText(c));

/**
 * True when the bench gives the worker IRONMAN_ELIGIBLE=1, as the live run does: a case of a quest sweep or of a whole
 * plan row, unless it has a `notSolo` reason. Without the rule a case can pass with a ground pickup that live refuses.
 * Both attach the shop guard. A case of another worker that attaches it, or that buys nothing, has `solo`. Without the
 * guard the rule refuses each shop buy. A route segment takes the rule from its route (route-chain.ts --set).
 */
export const soloRule = (c: Pick<BenchCase, 'key' | 'script' | 'scriptArgs' | 'notSolo' | 'solo'>): boolean =>
  !c.notSolo && !c.key.startsWith('extra:route:') && (c.solo === true || c.script === 'scripts/aio-quester.ts' && c.scriptArgs[0] === 'sweep'
    || c.script === 'scripts/ironman-live-run/run-module.ts' && c.scriptArgs.includes('--row'));

/** The rule for the worker process of a case. A value from the caller stays, so --set IRONMAN_ELIGIBLE=0 compares both. */
export const soloEnv = (c: Parameters<typeof soloRule>[0], env: Readonly<Record<string, string | undefined>> = process.env): Record<string, string> =>
  (soloRule(c) ? { IRONMAN_ELIGIBLE: env.IRONMAN_ELIGIBLE ?? '1' } : {});

/** True when a lockstep case needs the engine's save port (packages/practice/src/save-endpoint.ts). */
export const needsSavePort = (c: Pick<BenchCase, 'key' | 'offlineWait'>): boolean =>
  c.offlineWait === true || c.key.startsWith('extra:route:ironman-plan-stages:');
