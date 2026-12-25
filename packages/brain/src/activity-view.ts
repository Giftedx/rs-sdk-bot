// The activities of the catalog as the dashboard lists them and checks an override against them. The swarm controller
// writes the file when it builds the catalog at its start. The dashboard server and the publisher read the file in
// place of catalog.ts: that module imports the quest workers, so each change of game code would restart both.
import { join } from 'node:path';
import { writeAtomicFile } from '../../core/src/atomic-file';
import { liveRoot } from '../../core/src/practice-paths';
import type { ActivityCatalog } from './catalog';
import { readJsonStatCached } from './json-cache';

export interface ActivityView { id: string; goal: string; workerId: string; family: string; kind: string; skill?: string; questSlug?: string; spotId?: string; trust: string }

const viewFile = (root: string) => join(liveRoot(root), 'activity-view.json');

export function writeActivityView(root: string, catalog: ActivityCatalog): void {
    const view: ActivityView[] = catalog.list().map(a => ({
        id: a.id, goal: a.label, workerId: a.workerId, family: a.family, kind: a.kind,
        ...(a.skill ? { skill: a.skill } : {}), ...(a.questSlug ? { questSlug: a.questSlug } : {}), ...(a.spotId ? { spotId: a.spotId } : {}),
        trust: a.trust,
    }));
    writeAtomicFile(viewFile(root), JSON.stringify(view), { ensureDir: true });
}

/** Empty until a controller has started on this PC. */
export const readActivityView = (root: string): readonly ActivityView[] => readJsonStatCached<ActivityView[]>(viewFile(root)) ?? [];
