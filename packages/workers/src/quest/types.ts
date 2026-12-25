import { resolve } from 'node:path';

export const REPO_ROOT = resolve(import.meta.dir, '../../../..');

export type QuestSaveItem = { id: number; count: number; slot?: number };

export interface QuestSavePreset {
    position?: { x: number; z: number; level?: number };
    skills?: Record<string, number>;
    varps?: Record<number, number>;
    inventory?: QuestSaveItem[];
    equipment?: Array<{ id: number; count: number; slot: number }>;
    bank?: Array<{ id: number; count: number }>;
    coins?: number;
}

export type SaveConfig = QuestSavePreset;

export type Pt = readonly [x: number, z: number, tol?: number];
export type SweepApiOptions = { cap: number; prepareTicks: number; xpRate: number; maximumCasts?: number };

export type QuestOperation =
    | 'sweep'
    | 'order'
    | 'chain'
    | 'items'
    | 'cook-job'
    | 'generated'
    | 'seaslug-leave'
    | 'dusty-key'
    | 'clue'
    | 'clue-puzzle'
    | 'clue-guardian'
    | 'hero-owned'
    | 'legends-owned'
    | 'tbwt-owned'
    | 'watchtower-owned';

export interface QuestConfig {
    readonly operation: QuestOperation;
    readonly quest?: string;
    readonly quests?: readonly string[];
    readonly clueId?: number;
    readonly puzzleId?: number;
    readonly npcIndex?: number;
    readonly spell?: string;
    readonly maxCasts?: number;
    readonly ambientDamage?: number;
    readonly cap?: number;
    readonly savePath?: string;
    readonly timeoutMs?: number;
    readonly orderPath?: string;
    readonly fresh?: string;
    readonly apiOptions?: SweepApiOptions;
    readonly args?: readonly string[];
    readonly env?: Readonly<Record<string, string>>;
    readonly exitOnComplete?: boolean;
    readonly stop?: () => boolean;
}

