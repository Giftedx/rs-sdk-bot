import type { BotSDK } from '../../../vendor/rs-sdk/sdk/index';
import type { BotActions } from '../../../vendor/rs-sdk/sdk/actions';
import type { BotAction } from '../../../vendor/rs-sdk/sdk/types';
import type { SessionAttempt } from './session-lifecycle';
import type { TickRecorder } from './tick-record';

export interface BankObservation {
    generation: number;
    at: number;
    items: { id: number; name: string; count: number }[];
}

export type DirectBridgeAction =
    | { type: 'spellOnLoc'; x: number; z: number; locId: number; spellComponent: number; reason: string }
    | { type: 'orbFloorLoc'; x: number; z: number; locId: number; reason: string }
    | { type: 'nativeBankDrag'; from: unknown; to: unknown; mode: number; before: unknown; reason: string }
    | { type: 'pairedPvpCancel'; reason: string }
    | { type: 'specialSwapCancel'; reason: string }
    | { type: 'specialSwapChainAttack'; reason: string }
    | { type: 'guardianEmptyCrossbowAttack'; index: number; reason: string }
    | { type: 'trailPuzzleMove'; slot: number; tile: unknown; family: unknown; reason: string };

export type DirectAction = BotAction | DirectBridgeAction;

export interface SessionCore {
    name: string;
    sdk: BotSDK;
    bot: BotActions;
    tick(): number;
    onTick(cb: () => void): () => void;
    /** The silence limit of this session's game line (tick-stream.ts tickIdleFor). Absent in practice. */
    tickIdleMs?: number;
    direct(action: DirectAction): Promise<unknown>;
    close(): Promise<void>;
    ended: Promise<{ reason: string }>;
    // The LiteClient itself, for packets the action layer has no action for (quest-mm.ts: OPHELD5 on a puzzle
    // component). Absent on sessions that are not in-process.
    client?: unknown;
    // Local readiness contract; does not change the vendored SDK's state schema.
    bankObservation?(): BankObservation | null;
    // The bank as the status row last observed it (status.ts): this session's last open bank, else the one that an
    // earlier session of the account on this server saw. Null when no bank was ever observed. Absent on test doubles.
    bankView?(): { id: number; count: number }[] | null;
    // Named bank view from the same status snapshot (avoids racing asyncWriter disk flushes in heldItems).
    bankNamedView?(): { id: number; name: string; count: number }[] | null;
    // This session's own lifecycle attempt (session-lifecycle.ts). Absent on test doubles.
    lifecycle?: SessionAttempt;
    // Each command the client answered: the tick it was sent on, the action and its result (session-stand.ts). Absent
    // on test doubles.
    onCommand?(cb: (sentAt: number, action: unknown, result: unknown) => void): () => void;
    // Per-tick run record (tick-record.ts). Absent on test doubles.
    record?(recorder: TickRecorder | null): void;
}
