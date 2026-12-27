// Commands the local console and hosted control page send to this PC. Each one is validated, authorized,
// applied once under atomic lock/rollback semantics, and goes through stop files (.practice/stop-<account>,
// .practice/stop-swarm), swarm.json under .practice/live's plan-write lock, or Brain operator commands
// (.practice/live/operator-commands/). The main account and protectedClock campaigns are never targets.
import { existsSync, readFileSync, writeFileSync, unlinkSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { withPlanWrite, atomicJson } from '../core/src/plan-lock';
import { renameRetry } from '../core/src/status';
import { findStopFile, fleetStateFile, listStopEntries, liveRoot, operatorCommandsDir, practiceRoot, stopFilePaths } from '../core/src/practice-paths';
import { mySide } from '../core/src/fleet';
import { readActivityView } from '../brain/src/activity-view';
import {
 ACCOUNT_ROLES,
 isCampaignState,
 isMissionState,
 isProtectedAccountName,
 validateOperatorCommand,
 type AccountRole,
 type CampaignState,
 type MissionState,
 type OperatorCommand,
} from '../brain/src/contracts';
import { MAIN_ACCOUNT } from './publish-relay';

export const NAME_RE = /^[A-Za-z0-9]{1,12}$/;
export const OVERRIDE_ROLES = ACCOUNT_ROLES.filter((role): role is Exclude<AccountRole, 'main'> => role !== 'main');

export const ACTIONS = [
 'account-pause', 'account-resume', 'account-release', 'clear-dead',
 'swarm-pause', 'swarm-resume', 'side-pause', 'side-resume', 'pause', 'resume',
 'override-account', 'clear-defect', 'set-campaign-state', 'set-mission-state',
 'job-disable', 'job-enable', 'request',
] as const;
export type Action = typeof ACTIONS[number];
const ACTION_SET = new Set<string>(ACTIONS);
export const ACCOUNT_ACTIONS = new Set<Action>(['account-pause', 'account-resume', 'account-release', 'clear-dead', 'override-account', 'job-disable', 'job-enable']);
export type Command = {
 id: string;
 action: Action;
 account?: string;
 at: number;
 note?: string;
 reason?: string;
 text?: string;
 clearDead?: boolean;
 activityId?: string | null;
 role?: string;
 durationMin?: number;
 defectId?: string;
 faultSignature?: string;
 campaignId?: string;
 state?: string;
 missionId?: string;
};
// Who committed the command: the GitHub login the API reports for the commit, or 'local' for the loopback console.
export type Identity = { via: 'github-commit' | 'local'; login: string | null };
export type Gate = { owner: string; now: number; owned: readonly string[]; main?: string; applied: (id: string) => boolean; maxAgeMs?: number };
export const ID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export const MAX_AGE_MS = 15 * 60_000;
export const HOLD_PREFIX = 'dashboard-stop:';
export const REQUEST_FILE = 'research/owner-requests.md';
export const REQUEST_MAX = 500;

export function validateCommand(raw: unknown): Command {
 const c = raw as any;
 if (!c || typeof c !== 'object') throw Error('command must be an object');
 if (typeof c.id !== 'string' || !ID_RE.test(c.id)) throw Error('command id must be a UUID');
 if (!ACTION_SET.has(c.action)) throw Error(`unknown action ${String(c.action).slice(0, 40)}`);
 if (typeof c.at !== 'number' || !Number.isFinite(c.at)) throw Error('command at must be a time in ms');
 if (ACCOUNT_ACTIONS.has(c.action)) {
  if (typeof c.account !== 'string' || !NAME_RE.test(c.account)) throw Error(`${c.action} needs an account name`);
 } else if (c.account != null) {
  throw Error(`${c.action} takes no account`);
 }
 if (c.note != null && (typeof c.note !== 'string' || c.note.length > 200)) throw Error('note must be a short string');
 if (c.reason != null && (typeof c.reason !== 'string' || c.reason.length > 200)) throw Error('reason must be a short string');
 if (c.action === 'request') {
  if (typeof c.text !== 'string' || !c.text.trim() || c.text.length > REQUEST_MAX) throw Error(`request needs text of up to ${REQUEST_MAX} characters`);
 } else if (c.text != null) {
  throw Error(`${c.action} takes no text`);
 }
 const extra: Partial<Command> = {};
 if (c.reason !== undefined && c.reason.trim()) extra.reason = c.reason.trim();
 if (c.action === 'account-resume' || c.action === 'account-release' || c.action === 'clear-dead') {
  if (c.clearDead !== undefined && typeof c.clearDead !== 'boolean') throw Error(`${c.action} clearDead must be boolean`);
  if (c.action === 'clear-dead' || c.clearDead === true) extra.clearDead = true;
 }
 if (c.action === 'override-account') {
  if (c.activityId !== undefined && c.activityId !== null && (typeof c.activityId !== 'string' || !c.activityId.trim())) throw Error('override-account activityId must be non-empty or null');
  if (c.activityId !== undefined) extra.activityId = c.activityId;
  if (c.role !== undefined && c.role !== null && c.role !== '') {
   if (typeof c.role !== 'string' || !(OVERRIDE_ROLES as readonly string[]).includes(c.role)) throw Error('override-account role invalid');
   extra.role = c.role;
  } else if (c.role === null || typeof c.role === 'number') {
   if (c.role !== null) throw Error('override-account role invalid');
  }
  if (c.durationMin !== undefined && (typeof c.durationMin !== 'number' || !Number.isFinite(c.durationMin) || c.durationMin <= 0 || c.durationMin > 1440)) {
   throw Error('override-account durationMin must be 1..1440');
  }
  if (c.durationMin !== undefined) extra.durationMin = c.durationMin;
 }
 if (c.action === 'clear-defect') {
  if (typeof c.activityId !== 'string' || !c.activityId.trim()) throw Error('clear-defect needs activityId');
  extra.activityId = c.activityId.trim();
  if (c.defectId !== undefined) {
   if (typeof c.defectId !== 'string' || !c.defectId.trim()) throw Error('clear-defect defectId invalid');
   extra.defectId = c.defectId.trim();
  }
  if (c.faultSignature !== undefined) {
   if (typeof c.faultSignature !== 'string' || !c.faultSignature.trim()) throw Error('clear-defect faultSignature invalid');
   extra.faultSignature = c.faultSignature.trim();
  }
 }
 if (c.action === 'set-campaign-state') {
  if (typeof c.campaignId !== 'string' || !c.campaignId.trim()) throw Error('set-campaign-state needs campaignId');
  if (!isCampaignState(c.state)) throw Error('set-campaign-state state invalid');
  extra.campaignId = c.campaignId.trim();
  extra.state = c.state;
 }
 if (c.action === 'set-mission-state') {
  if (typeof c.missionId !== 'string' || !c.missionId.trim()) throw Error('set-mission-state needs missionId');
  if (!isMissionState(c.state)) throw Error('set-mission-state state invalid');
  extra.missionId = c.missionId.trim();
  extra.state = c.state;
 }
 return {
  id: c.id,
  action: c.action,
  at: c.at,
  ...(c.account ? { account: c.account } : {}),
  ...(c.note ? { note: c.note } : {}),
  ...(c.action === 'request' ? { text: c.text.trim() } : {}),
  ...extra,
 };
}

export function authorizeCommand(cmd: Command, identity: Identity, gate: Gate): { ok: true } | { ok: false; reason: string } {
 const main = (gate.main ?? MAIN_ACCOUNT).toLowerCase();
 if (identity.via === 'github-commit' && (identity.login == null || identity.login.toLowerCase() !== gate.owner.toLowerCase())) {
  return { ok: false, reason: `committer ${identity.login ?? 'unknown'} is not the owner` };
 }
 if (gate.applied(cmd.id)) return { ok: false, reason: 'already applied' };
 const age = gate.now - cmd.at;
 if (age > (gate.maxAgeMs ?? MAX_AGE_MS)) return { ok: false, reason: `command is ${Math.round(age / 60_000)} min old` };
 if (age < -60_000) return { ok: false, reason: 'command time is in the future' };
 if (cmd.account) {
  if (cmd.account.toLowerCase() === main) return { ok: false, reason: 'the main account is not controlled from the dashboard' };
  if (!gate.owned.some(n => n.toLowerCase() === cmd.account!.toLowerCase())) return { ok: false, reason: `${cmd.account} is not an account of this side` };
 }
 if (cmd.action === 'set-campaign-state' && cmd.campaignId && isCampaignIdProtected(cmd.campaignId, main)) {
  return { ok: false, reason: 'protected campaign cannot be modified from the dashboard' };
 }
 return { ok: true };
}

function writeTextAtomic(file: string, content: string): void {
 const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
 writeFileSync(tmp, content);
 try {
  renameRetry(tmp, file);
 } catch (error) {
  try { unlinkSync(tmp); } catch { /* retain original error */ }
  throw error;
 }
}

// The owner's request ledger (research/owner-requests.md): one numbered row appended atomically to its first table.
export type RequestSender = 'the hosted dashboard' | 'the dashboard on this PC, which any program of this PC can use';
export function appendOwnerRequestSync(root: string, text: string, sender: RequestSender = 'the hosted dashboard'): { id: number } {
 const file = join(root, REQUEST_FILE), lines = readFileSync(file, 'utf8').split(/\r?\n/);
 const row = (l: string) => /^\|\s*\d+\s*\|/.test(l);
 let max = 0, last = -1, header = -1;
 for (let i = 0; i < lines.length; i++) {
  const l = lines[i]!;
  if (header < 0 && /^\|\s*#\s*\|/.test(l)) header = i;
  if (header >= 0 && row(l)) { max = Math.max(max, Number(l.match(/^\|\s*(\d+)/)![1])); last = i; }
  if (header >= 0 && last >= 0 && !l.startsWith('|') && l.trim()) break;
 }
 if (header < 0) throw Error('owner request ledger has no table');
 const id = max + 1, clean = text.replace(/\s+/g, ' ').replace(/\|/g, '/').trim();
 lines.splice((last >= 0 ? last : header + 1) + 1, 0, `| ${id} | "${clean}" | NOT STARTED | Sent from ${sender} | Triage: name the goal, the useful output and its consumer |`);
 writeTextAtomic(file, lines.join('\n'));
 return { id };
}

export async function appendOwnerRequest(
 root: string,
 text: string,
 planWrite: <T>(action: () => T | Promise<T>) => Promise<T> = a => withPlanWrite(a, liveRoot(root)),
 sender?: RequestSender,
): Promise<{ id: number }> {
 return planWrite(() => appendOwnerRequestSync(root, text, sender));
}

function canonicalJson(value: unknown): string {
 if (Array.isArray(value)) {
  let out = '[';
  for (let i = 0; i < value.length; i++) {
   if (i > 0) out += ',';
   out += canonicalJson(value[i]);
  }
  return out + ']';
 }
 if (value && typeof value === 'object') {
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  let out = '{', first = true;
  for (let i = 0; i < keys.length; i++) {
   const k = keys[i]!, v = obj[k];
   if (v === undefined) continue;
   if (!first) out += ',';
   first = false;
   out += `${JSON.stringify(k)}:${canonicalJson(v)}`;
  }
  return out + '}';
 }
 return JSON.stringify(value);
}
function stripReceiptMeta(value: unknown): unknown {
 if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
 const { appliedAt: _appliedAt, applied: _applied, ...rest } = value as Record<string, unknown>;
 return rest;
}
export function enqueueBrainCommand(root: string, cmd: OperatorCommand): string | null {
 const errs = validateOperatorCommand(cmd);
 if (errs.length) return errs.join('; ');
 const dir = operatorCommandsDir(root);
 const pendingFile = join(dir, `${cmd.id}.json`), appliedFile = join(dir, 'applied', `${cmd.id}.json`), rejectedFile = join(dir, 'rejected', `${cmd.id}.json`);
 const cmdKey = canonicalJson(cmd);
 for (const candidate of [pendingFile, appliedFile]) {
  if (!existsSync(candidate)) continue;
  try {
   if (canonicalJson(stripReceiptMeta(JSON.parse(readFileSync(candidate, 'utf8')))) !== cmdKey) {
    return 'command identity conflicts with existing operator command';
   }
  } catch {
   return 'command identity conflicts with existing operator command';
  }
 }
 if (!existsSync(pendingFile) && !existsSync(appliedFile) && !existsSync(rejectedFile)) {
  mkdirSync(dir, { recursive: true });
  atomicJson(pendingFile, cmd);
 }
 return null;
}

export function existingStopFiles(root: string, flag: string): string[] {
 const seen = new Set<string>(), out: string[] = [];
 const push = (p: string) => {
  const key = process.platform === 'win32' ? p.toLowerCase() : p;
  if (!seen.has(key) && existsSync(p)) { seen.add(key); out.push(p); }
 };
 for (const p of stopFilePaths(flag, root)) push(p);
 for (const e of listStopEntries(root)) if (e.location !== 'sim' && e.flag.toLowerCase() === flag.toLowerCase()) push(e.path);
 return out;
}

function readFleetState(root: string): any | null {
 const file = fleetStateFile(root);
 if (!existsSync(file)) return null;
 try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

export function isCampaignIdProtected(campaignId: string, main = MAIN_ACCOUNT): boolean {
 const low = campaignId.trim().toLowerCase();
 if (low === `campaign:${main.toLowerCase()}` || low.startsWith(`campaign:${main.toLowerCase()}:`)) return true;
 if (low.startsWith('campaign:')) {
  const acct = campaignId.trim().slice('campaign:'.length).split(':')[0] ?? '';
  if (acct && isProtectedAccountName(acct)) return true;
 }
 return false;
}

export function isProtectedCampaign(root: string, campaignId: string, main = MAIN_ACCOUNT): boolean {
 if (isCampaignIdProtected(campaignId, main)) return true;
 const state = readFleetState(root);
 if (!Array.isArray(state?.campaigns)) return false;
 const match = state.campaigns.find((c: any) => String(c?.id ?? '') === campaignId);
 if (!match) return false;
 return match.protectedClock === true || (typeof match.account === 'string' && (match.account.toLowerCase() === main.toLowerCase() || isProtectedAccountName(match.account)));
}

function isAccountDeadInFleetState(root: string, account: string): boolean {
 const state = readFleetState(root);
 const accts = state?.accounts;
 if (!accts || typeof accts !== 'object' || Array.isArray(accts)) return false;
 const lower = account.toLowerCase();
 for (const [k, v] of Object.entries(accts as Record<string, any>)) {
  if (k.toLowerCase() === lower || String(v?.name ?? '').toLowerCase() === lower) {
   return v?.lifecycle === 'dead';
  }
 }
 return false;
}

export type ApplyContext = { root: string; now?: number; sender?: RequestSender; planWrite?: <T>(action: () => T | Promise<T>) => Promise<T> };
export type Outcome = { status: string; note: string | null };
// A reviewed outcome, never a thrown error, so the receipt tells the owner what happened.
export async function applyCommand(cmd: Command, ctx: ApplyContext): Promise<Outcome> {
 const prac = practiceRoot(ctx.root), now = ctx.now ?? Date.now(), iso = new Date(now).toISOString();
 const planWrite = ctx.planWrite ?? (a => withPlanWrite(a, liveRoot(ctx.root)));
 const read = (f: string) => existsSync(f) ? readFileSync(f, 'utf8') : null;
 const reason = cmd.reason ?? cmd.note;
 switch (cmd.action) {
  case 'account-pause': {
   if (findStopFile(cmd.account!, ctx.root)) return { status: 'already-held', note: 'a stop file already holds this account' };
   const f = join(prac, 'stop-' + cmd.account);
   mkdirSync(prac, { recursive: true });
   try {
    writeFileSync(f, HOLD_PREFIX + cmd.id, { flag: 'wx' });
   } catch (e: any) {
    if (e?.code === 'EEXIST') return { status: 'already-held', note: 'a stop file already holds this account' };
    throw e;
   }
   const err = enqueueBrainCommand(ctx.root, { schemaVersion: 1, id: cmd.id, issuedAt: now, issuedBy: 'dashboard', kind: 'pause_account', account: cmd.account!, reason: reason ?? HOLD_PREFIX + cmd.id });
   if (err) {
    try { unlinkSync(f); } catch { /* rollback best effort */ }
    return { status: 'refused', note: err };
   }
   return { status: 'stop-requested', note: 'the bot finishes its step and logs out' };
  }
  case 'account-resume':
  case 'account-release':
  case 'clear-dead': {
   const files = existingStopFiles(ctx.root, cmd.account!);
   if (files.some(f => !(read(f) ?? '').startsWith(HOLD_PREFIX))) {
    return { status: 'refused', note: 'this hold belongs elsewhere; inspect it before changing it' };
   }
   const clearDead = cmd.action === 'clear-dead' || cmd.clearDead === true;
   const deadInBrain = !files.length && clearDead && isAccountDeadInFleetState(ctx.root, cmd.account!);
   if (!files.length && !deadInBrain) {
    return clearDead
     ? { status: 'refused', note: 'no dashboard hold and account is not marked dead in FleetState' }
     : { status: 'not-held', note: 'no stop file' };
   }
   const err = enqueueBrainCommand(ctx.root, {
    schemaVersion: 1,
    id: cmd.id,
    issuedAt: now,
    issuedBy: 'dashboard',
    kind: 'resume_account',
    account: cmd.account!,
    ...(clearDead ? { clearDead: true } : {}),
    ...(reason ? { reason } : {}),
   });
   if (err) return { status: 'refused', note: err };
   for (const f of files) unlinkSync(f);
   return files.length
    ? { status: 'hold-released', note: 'the swarm starts the job again on its next tick' }
    : { status: 'dead-cleared', note: 'account death cleared; Brain re-evaluates on next tick' };
  }
  case 'swarm-pause':
  case 'side-pause':
  case 'pause': {
   const existing = findStopFile('swarm', ctx.root);
   if (existing) return { status: 'already-stopped', note: (read(existing) ?? '').slice(0, 80) };
   const f = join(prac, 'stop-swarm');
   mkdirSync(prac, { recursive: true });
   try {
    writeFileSync(f, `${HOLD_PREFIX}${cmd.id} ${iso}`, { flag: 'wx' });
   } catch (e: any) {
    if (e?.code === 'EEXIST') return { status: 'already-stopped', note: (read(f) ?? '').slice(0, 80) };
    throw e;
   }
   const err = enqueueBrainCommand(ctx.root, { schemaVersion: 1, id: cmd.id, issuedAt: now, issuedBy: 'dashboard', kind: 'pause_side', side: mySide(), ...(reason ? { reason } : {}) });
   if (err) {
    try { unlinkSync(f); } catch { /* rollback best effort */ }
    return { status: 'refused', note: err };
   }
   return { status: 'stop-requested', note: 'every bot logs out at its next step; the controller exits when all are down' };
  }
  case 'swarm-resume':
  case 'side-resume':
  case 'resume': {
   const files = existingStopFiles(ctx.root, 'swarm');
   if (!files.length) return { status: 'not-stopped', note: null };
   if (files.some(f => !(read(f) ?? '').startsWith(HOLD_PREFIX))) return { status: 'refused', note: 'the fleet stop was set by hand or by a controller; clear it there' };
   const err = enqueueBrainCommand(ctx.root, { schemaVersion: 1, id: cmd.id, issuedAt: now, issuedBy: 'dashboard', kind: 'resume_side', side: mySide(), ...(reason ? { reason } : {}) });
   if (err) return { status: 'refused', note: err };
   for (const f of files) unlinkSync(f);
   return { status: 'stop-cleared', note: 'the fleet starts again within 5 minutes; to start it now, run on the PC: schtasks /Run /TN rs-sdk-coordinator-watchdog' };
  }
  case 'request': {
   const { id } = await appendOwnerRequest(ctx.root, cmd.text ?? '', planWrite, ctx.sender);
   return { status: 'request-recorded', note: `row ${id} in ${REQUEST_FILE}` };
  }
  case 'override-account': {
   if (cmd.activityId != null) {
    const known = readActivityView(ctx.root);
    if (!known.length) return { status: 'refused', note: 'the swarm controller has written no activities yet' };
    if (!known.some(a => a.id === cmd.activityId)) return { status: 'refused', note: `unknown activity "${cmd.activityId}"` };
   }
   const mins = cmd.durationMin ?? 30;
   const err = enqueueBrainCommand(ctx.root, {
    schemaVersion: 1,
    id: cmd.id,
    issuedAt: now,
    issuedBy: 'dashboard',
    kind: 'override_account',
    account: cmd.account!,
    ...(cmd.activityId !== undefined ? { activityId: cmd.activityId } : {}),
    ...(cmd.role ? { role: cmd.role as Exclude<AccountRole, 'main'> } : {}),
    expiresAt: now + mins * 60_000,
    ...(reason ? { reason } : {}),
   });
   if (err) return { status: 'refused', note: err };
   return { status: 'override-submitted', note: `${cmd.account}${cmd.activityId ? ' -> ' + cmd.activityId : ''}` };
  }
  case 'clear-defect': {
   const err = enqueueBrainCommand(ctx.root, {
    schemaVersion: 1,
    id: cmd.id,
    issuedAt: now,
    issuedBy: 'dashboard',
    kind: 'clear_defect',
    activityId: cmd.activityId!,
    ...(cmd.defectId ? { defectId: cmd.defectId } : {}),
    ...(cmd.faultSignature ? { faultSignature: cmd.faultSignature } : {}),
    ...(reason ? { reason } : {}),
   });
   if (err) return { status: 'refused', note: err };
   return { status: 'defect-clear-submitted', note: cmd.activityId! };
  }
  case 'set-campaign-state': {
   if (isProtectedCampaign(ctx.root, cmd.campaignId!)) {
    return { status: 'refused', note: 'Protected campaign cannot be modified from the dashboard' };
   }
   const err = enqueueBrainCommand(ctx.root, {
    schemaVersion: 1,
    id: cmd.id,
    issuedAt: now,
    issuedBy: 'dashboard',
    kind: 'set_campaign_state',
    campaignId: cmd.campaignId!,
    state: cmd.state as CampaignState,
    ...(reason ? { reason } : {}),
   });
   if (err) return { status: 'refused', note: err };
   return { status: 'campaign-state-submitted', note: `${cmd.campaignId} -> ${cmd.state}` };
  }
  case 'set-mission-state': {
   const err = enqueueBrainCommand(ctx.root, {
    schemaVersion: 1,
    id: cmd.id,
    issuedAt: now,
    issuedBy: 'dashboard',
    kind: 'set_mission_state',
    missionId: cmd.missionId!,
    state: cmd.state as MissionState,
    ...(reason ? { reason } : {}),
   });
   if (err) return { status: 'refused', note: err };
   return { status: 'mission-state-submitted', note: `${cmd.missionId} -> ${cmd.state}` };
  }
  case 'job-disable':
  case 'job-enable': {
   const enable = cmd.action === 'job-enable';
   return planWrite(() => {
    const file = join(ctx.root, 'swarm.json'), text = readFileSync(file, 'utf8'), plan = JSON.parse(text);
    const jobs = (plan.jobs ?? []).filter((j: any) => typeof j?.account === 'string' && j.account.toLowerCase() === cmd.account!.toLowerCase() && j.script);
    if (!jobs.length) return { status: 'no-job', note: 'swarm.json has no job for this account' };
    if (jobs.every((j: any) => (j.enabled === true) === enable)) return { status: 'unchanged', note: `already ${enable ? 'enabled' : 'disabled'}` };
    for (const j of jobs) j.enabled = enable;
    atomicJson(file, plan);
    return { status: enable ? 'job-enabled' : 'job-disabled', note: `${jobs.length} job(s) in swarm.json` };
   });
  }
 }
}

// The ledger the local console also writes: one receipt per command id, so a replay returns the first outcome.
export function receiptPath(root: string, id: string) { return join(root, '.practice', 'dashboard-controls', id + '.json'); }
const receiptReadCache = new Map<string, { mtimeMs: number; size: number; doc: any }>();
export function readReceipts(root: string): any[] {
 const dir = join(root, '.practice', 'dashboard-controls');
 let names: string[];
 try { names = readdirSync(dir); } catch { return []; }
 const nowWall = Date.now(), out: any[] = [];
 for (let i = 0; i < names.length; i++) {
  const n = names[i]!;
  if (!/^[a-f0-9-]+\.json$/.test(n)) continue;
  const file = join(dir, n);
  try {
   const st = statSync(file);
   const hit = receiptReadCache.get(file);
   if (hit && nowWall - st.mtimeMs > 1000 && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
    receiptReadCache.delete(file);
    receiptReadCache.set(file, hit);
    out.push(hit.doc);
    continue;
   }
   const doc = JSON.parse(readFileSync(file, 'utf8'));
   if (receiptReadCache.size >= 1000) {
    const oldest = receiptReadCache.keys().next().value;
    if (oldest !== undefined) receiptReadCache.delete(oldest);
   }
   receiptReadCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, doc });
   out.push(doc);
  } catch {}
 }
 return out;
}
export function writeReceipt(root: string, receipt: { id: string } & Record<string, unknown>) {
 mkdirSync(join(root, '.practice', 'dashboard-controls'), { recursive: true });
 atomicJson(receiptPath(root, receipt.id), receipt);
}
