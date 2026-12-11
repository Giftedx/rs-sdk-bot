// The owner-goal scoreboard record (scoreboard.goals in .practice/live/scoreboard.json): written by
// packages/brain/src/scoreboard.ts, read by the dashboard and tools/now.ts.
export const COMBAT_SKILLS = ['Attack', 'Strength', 'Defence', 'Ranged', 'Magic', 'Prayer', 'Hitpoints'] as const;
export type CombatSkill = typeof COMBAT_SKILLS[number];
export type GoalEvidence = { source: string; at: number | null; ageMs: number | null; gap?: string };
export type GoalRank = { account: string; board: string; rank: number; at: number; source: string };
export type SpecialistGoal = { account: string; board: string; planTicks: number | null; recordTicks: number | null; rehearsalTicks: number | null; marginTicks: number | null; rank: number | null; rankAt: number | null; rank1: boolean | null; evidence: GoalEvidence[] };
export type CollectionNeed = { item: string; id?: number; need: number; owned: number; consumer: string; verifyOwned?: number };
export type ArmyKill = { account: string; victim: string; at: number; wilderness: number; multi: boolean; feedMatched: boolean | null; receipt: string };
export type ArmyAccount = { account: string; levels: Record<CombatSkill, number | null>; missingLevels: number; maxed: boolean; at: number | null };
export type OwnerGoals = {
    version: 1; at: number;
    main: { modelTicks: number | null; recordTicks: number | null; launchTargetTicks: number | null; gapTicks: number | null; rank: number | null; rankAt: number | null; rank1: boolean | null; evidence: GoalEvidence[] };
    specialists: { targets: SpecialistGoal[]; rank1s: (GoalRank & { rank: 1 })[]; scopeKnown: boolean; evidence: GoalEvidence[] };
    quests: { complete: number; total: number; remaining: string[]; observedAccounts: number; evidence: GoalEvidence[] };
    collection: { targets: number; held: number; missing: CollectionNeed[]; scopeKnown: boolean; evidence: GoalEvidence[] };
    army: { roster: string[]; accounts: ArmyAccount[]; maxed: number; missingLevels: number; creditedKills: number | null; kills?: ArmyKill[]; wildernessControl: null; evidence: GoalEvidence[] };
    metrics: Record<string, number>; remaining: string[]; done: boolean;
};
