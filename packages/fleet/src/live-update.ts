// Fast-forwards master to origin/master and tells affected fleet daemons to reload cleanly.
// Usage: bun packages/fleet/src/live-update.ts [--dry] [--head=<commit>]   Env: LIVE_UPDATE=0 turns it off. .practice/stop-live-update pauses it.
// The fleet agent asks GitHub for the head of master every 30 s (master-watch.ts), gives a new one as --head, and
// runs this at once. A pass by hand asks GitHub itself, and waits while a different pass updates the checkout.
// Deploys under a live Ironman run need no pause and no hand timing. Each runner pins the release it loaded
// (scripts/ironman-live-run/live-runner.ts pinLoadedRelease, packages/core/src/release-pin.ts), so a pull in the middle of
// a plan row stops no step: the row goes on with the pinned code and logs PLAN_ROW_RELEASE_PINNED. At a stage edge the
// run logs out and ends, and the swarm starts it again with --resume on the new release. That is the next edge when the
// merge changed a file of the next row or when the run is logged out there. Else a carried session goes on for at most
// four stages (`[live-runner] RELEASE_KEPT`, scripts/ironman-live-run/session-plan.ts keepsPinnedRelease). To load a merge
// at the next edge in each case, hold the run with .practice/ironman-live-run/stop-<account>.held and remove the file when
// the run has ended. The swarm does not drain-stop an Ironman run (swarm.ts drainStopAccounts). So
// the coordinator merges, lets this pull, and reads the new release in each run's `[live-runner] RELEASE_PIN` line and
// in the release= field of its stage `START` line. A merge that changes
// a data file of the release (JSON, wasm or lock files under the worker source roots or knowledge/, but not
// scripts/ironman-live-run/ready-rows.json and not the PINNED_JSON of packages/core/src/release-pin.ts) or a vendor file
// still holds a running row at its next step
// (PLAN_ROW_RELEASE_MOVED with its drift list): pull such a merge while no run is in the middle of a row.
import { resolve } from 'node:path';
import { runLiveUpdateCli } from './live-update/reload';

export type { Dirty, LiveRun, RebasedFiles, UpdateInput } from './live-update/inspect';
export { GIT_TIMEOUT_MS, gitIn } from './git';
export {
    REBASED_FILE,
    addedPreloads,
    importClosure,
    mergeText,
    mergedDeliveryCopies,
    parseStatus,
    preloadOnlyChange,
    readCheckout,
    readRebased,
    rebasableDeliveryEdits,
    scriptsOnlyChange,
    typesOnlyChange,
} from './live-update/inspect';

export {
    SDK,
    SDK_PATCH,
    patchChangedFiles,
    patchCollisions,
    patchSections,
    resetVendor,
    vendorExact,
    vendorReleaseFiles,
    vendorState,
} from './live-update/vendor';

export type { LiveRunsOptions, UpdatePlan } from './live-update/plan';
export {
    LIVE_ROW_MS,
    LIVE_SERVER,
    TRADE_ENTRY,
    TRADE_HOLD_MS,
    coordinatorHolds,
    liveRuns,
    planUpdate,
    qualificationSource,
    releaseClosure,
} from './live-update/plan';

export type { PendingUpdate } from './live-update/pending';
export { PENDING_MAX_AGE_MS, clearPendingUpdate, drainedFiles, pendingUpdateFile, pendingUpdateReader, readPendingUpdate, writePendingUpdate } from './live-update/pending';

export { applyUpdate } from './live-update/adopt';
export { DAEMONS, reloadsFor } from './live-update/reload';

if (import.meta.main) {
    process.exit(await runLiveUpdateCli(resolve(import.meta.dir, '../../..')));
}
