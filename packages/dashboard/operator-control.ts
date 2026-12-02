// Operator requests write validated Brain OperatorCommands to .practice/live/operator-commands/
// and manage owned account/side stop files and swarm.json via the unified executor in publish-commands.ts.
import { existsSync, readFileSync, readdirSync, mkdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { GOAL_KINDS } from '../brain/src/contracts';
import type { ActivityCatalog } from '../brain/src/catalog';
import { controllerStates } from '../core/src/controllers';
import { atomicJson } from '../core/src/plan-lock';
import { findStopFile, listStopEntries, liveRoot, operatorCommandsDir, practiceRoot } from '../core/src/practice-paths';
import {
 ACCOUNT_ACTIONS,
 ACTIONS,
 applyCommand,
 HOLD_PREFIX,
 ID_RE,
 OVERRIDE_ROLES,
 validateCommand,
 type Action,
} from './publish-commands';
import { isLocalHostname } from './collection';
import { MAIN_ACCOUNT } from './publish-relay';

const require = createRequire(import.meta.url);
function loadActivityCatalog(root: string): ActivityCatalog {
 return (require('../brain/src/catalog') as typeof import('../brain/src/catalog')).defaultActivityCatalog(root);
}

const TERMINAL_AUDIT_STATUSES = new Set(['refused', 'failed', 'rejected', 'not-applied']);
const COMMAND_AUDIT_ACTIONS = new Set([
 'override-account', 'clear-defect', 'set-campaign-state', 'set-mission-state',
 'pause', 'resume', 'side-pause', 'side-resume',
 'swarm-pause', 'swarm-resume', 'account-pause', 'account-release', 'account-resume', 'clear-dead',
]);
const catalogViewCache = new WeakMap<ActivityCatalog, {
 id: string;
 goal: string;
 workerId: string;
 family: string;
 kind: string;
 skill?: string;
 questSlug?: string;
 spotId?: string;
 trust: string;
}[]>();

export function createOperatorControl(options: { root: string; readOnly?: boolean; nonce?: string; alive?: (pid: number) => boolean }) {
 const { root } = options, nonce = options.nonce ?? randomUUID();
 const liveDir = liveRoot(root), commandsDir = operatorCommandsDir(root), audit = join(practiceRoot(root), 'dashboard-controls');
 const alive = options.alive ?? ((pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } });
 const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
 const botsDir = join(root, 'vendor/rs-sdk/bots');
 let cachedOwned: { mtimeMs: number; size: number; ino: number; names: string[] } | null = null;
 const owned = (): string[] => {
  let st;
  try { st = statSync(botsDir); } catch { cachedOwned = null; return []; }
  const nowWall = Date.now();
  if (
   cachedOwned
   && nowWall - st.mtimeMs > 1000
   && cachedOwned.mtimeMs === st.mtimeMs
   && cachedOwned.size === st.size
   && cachedOwned.ino === st.ino
  ) {
   return cachedOwned.names;
  }
  const names: string[] = [];
  for (const entry of readdirSync(botsDir, { withFileTypes: true })) {
   if (entry.isDirectory() && /^[A-Za-z0-9]{1,12}$/.test(entry.name)) names.push(entry.name);
  }
  cachedOwned = { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, names };
  return names;
 };
 const auditJsonCache = new Map<string, { mtimeMs: number; size: number; doc: any }>();
 const readAuditJson = (file: string, nowWall: number): any | null => {
  try {
   const st = statSync(file);
   const hit = auditJsonCache.get(file);
   if (hit && nowWall - st.mtimeMs > 1000 && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
    auditJsonCache.delete(file);
    auditJsonCache.set(file, hit);
    return hit.doc;
   }
   const doc = JSON.parse(readFileSync(file, 'utf8'));
   if (auditJsonCache.size >= 1000) {
    const oldest = auditJsonCache.keys().next().value;
    if (oldest !== undefined) auditJsonCache.delete(oldest);
   }
   auditJsonCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, doc });
   return doc;
  } catch {
   return null;
  }
 };
 const resolveOwned = (rawAccount: unknown): string => {
  if (typeof rawAccount !== 'string' || !/^[A-Za-z0-9]{1,12}$/.test(rawAccount)) throw Error('Choose an owned account');
  if (rawAccount.toLowerCase() === MAIN_ACCOUNT.toLowerCase()) throw Error('The main account is not controlled from the dashboard');
  const match = owned().find(n => n.toLowerCase() === rawAccount.toLowerCase());
  if (!match) throw Error('Choose an owned account');
  return match;
 };
 const accountHolds = () => {
  const ownedByLower = new Map(owned().map(name => [name.toLowerCase(), name]));
  const holds = new Map<string, { name: string; owner: 'dashboard' | 'other' }>();
  for (const entry of listStopEntries(root)) {
   if (entry.location === 'sim' || !/^[A-Za-z0-9]{1,12}$/.test(entry.flag)) continue;
   const lower = entry.flag.toLowerCase(), name = ownedByLower.get(lower);
   if (!name) continue;
   const owner: 'dashboard' | 'other' = entry.text.startsWith(HOLD_PREFIX) ? 'dashboard' : 'other';
   const prior = holds.get(lower);
   holds.set(lower, { name, owner: prior?.owner === 'other' || owner === 'other' ? 'other' : 'dashboard' });
  }
  return [...holds.values()].sort((a, b) => a.name.localeCompare(b.name));
 };

 function catalog() {
  const cat = loadActivityCatalog(root);
  let cached = catalogViewCache.get(cat);
  if (!cached) {
   cached = cat.list().map(a => ({
    id: a.id,
    goal: a.label,
    workerId: a.workerId,
    family: a.family,
    kind: a.kind,
    ...(a.skill ? { skill: a.skill } : {}),
    ...(a.questSlug ? { questSlug: a.questSlug } : {}),
    ...(a.spotId ? { spotId: a.spotId } : {}),
    trust: a.trust,
   }));
   catalogViewCache.set(cat, cached);
  }
  return cached;
 }

 function metadata() {
  let brainRunning = false;
  try {
   const owner = read(join(liveDir, 'swarm-owner.json'));
   brainRunning = Number.isSafeInteger(owner.pid) && owner.pid > 0 && alive(owner.pid);
  } catch { /* owner file absent or unreadable */ }
  const controllers = controllerStates(root, { alive }).map(c => ({ name: c.name, label: c.label, state: c.state, seenAt: c.seenAt }));
  const stopped = Boolean(findStopFile('swarm', root));
  let requests: { id: unknown; action: unknown; at: number; taskId: unknown; status: unknown; note?: string }[] = [];
  if (existsSync(audit)) {
   const nowWall = Date.now();
   const parsed: any[] = [];
   for (const n of readdirSync(audit)) {
    if (!/^[a-f0-9-]+\.json$/.test(n)) continue;
    const r = readAuditJson(join(audit, n), nowWall);
    if (r) parsed.push(r);
   }
   parsed.sort((a, b) => b.at - a.at);
   const top = parsed.slice(0, 30);
   requests = top.map(r => {
    const terminalFailure = TERMINAL_AUDIT_STATUSES.has(r.status);
    const isCommandAction = COMMAND_AUDIT_ACTIONS.has(r.action);
    let status = r.status;
    let rawNote = typeof r.note === 'string' ? r.note : '';
    if (isCommandAction && !terminalFailure && typeof r.id === 'string' && ID_RE.test(r.id)) {
     const appliedPath = join(commandsDir, 'applied', `${r.id}.json`);
     const rejectedPath = join(commandsDir, 'rejected', `${r.id}.json`);
     const pendingPath = join(commandsDir, `${r.id}.json`);
     let resolved = false;
     try {
      const appliedDoc = read(appliedPath);
      status = appliedDoc?.applied === false ? 'not-applied' : 'accepted';
      resolved = true;
     } catch {
      if (existsSync(appliedPath)) {
       status = 'accepted';
       resolved = true;
      }
     }
     if (!resolved) {
      try {
       const rejectedDoc = read(rejectedPath);
       status = 'rejected';
       resolved = true;
       const rejNote = typeof rejectedDoc?.error === 'string' && rejectedDoc.error.trim()
        ? rejectedDoc.error
        : Array.isArray(rejectedDoc?.errors) && rejectedDoc.errors.length
         ? rejectedDoc.errors.map(String).join('; ')
         : '';
       if (rejNote) rawNote = rejNote;
      } catch {
       if (existsSync(rejectedPath)) {
        status = 'rejected';
        resolved = true;
       }
      }
     }
     if (!resolved && existsSync(pendingPath)) {
      status = 'submitted';
     }
    }
    const note = rawNote.replace(/\s+/g, ' ').trim().slice(0, 200);
    return { id: r.id, action: r.action, at: r.at, taskId: r.taskId ?? null, status, ...(note ? { note } : {}) };
   });
  }
  return {
   nonce,
   readOnly: !!options.readOnly,
   brainRunning,
   controllers,
   goals: [...GOAL_KINDS],
   roles: [...OVERRIDE_ROLES],
   paused: stopped,
   fleetPaused: stopped,
   capabilities: catalog(),
   accountHolds: accountHolds(),
   requests,
  };
 }

 return async (req: Request, remote: string) => {
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)) return Response.json({ error: 'Local operator access only' }, { status: 403 });
  if (!isLocalHostname(new URL(req.url).hostname)) return Response.json({ error: 'Use the local dashboard address' }, { status: 403 });
  if (req.method === 'GET') return Response.json(metadata(), { headers: { 'cache-control': 'no-store' } });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (options.readOnly) return Response.json({ error: 'This dashboard is read-only; commands are disabled' }, { status: 403 });
  const url = new URL(req.url);
  if (req.headers.get('origin') !== url.origin || req.headers.get('x-atlas-control') !== nonce) {
   return Response.json({ error: 'Reload the local dashboard before sending a command' }, { status: 403 });
  }
  if (!req.headers.get('content-type')?.startsWith('application/json')) return Response.json({ error: 'JSON command required' }, { status: 415 });
  try {
   const bytes = await req.text();
   if (bytes.length > 32768) throw Error('Command exceeds 32 KiB');
   const input = JSON.parse(bytes), id = input?.id;
   if (typeof id !== 'string' || !ID_RE.test(id)) throw Error('Command identity required');
   const action = input.action;
   if (!(ACTIONS as readonly string[]).includes(action)) throw Error('Unknown operator command');
   mkdirSync(audit, { recursive: true });
   const receipt = join(audit, id + '.json');
   if (existsSync(receipt)) {
    const prior = read(receipt);
    if (prior.input !== bytes) throw Error('Command identity was already used for different input');
    return Response.json(prior);
   }
   const now = Date.now();
   const account = ACCOUNT_ACTIONS.has(action as Action) || input.account != null ? resolveOwned(input.account) : undefined;
   const cmd = validateCommand({ ...input, at: now, ...(account !== undefined ? { account } : {}) });
   const out = await applyCommand(cmd, { root, now });
   if (out.status === 'refused') throw Error(out.note ?? 'Refused');
   const result = { id, action, at: now, status: out.status, ...(out.note ? { note: out.note } : {}), input: bytes };
   atomicJson(receipt, result);
   return Response.json(result);
  } catch (error) {
   return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
 };
}
