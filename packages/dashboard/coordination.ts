import type { FleetState, PlannedStep } from '../brain/src/contracts';

export const DEFAULT_BRAIN_CYCLE_MS = 15_000;
export const DEFAULT_COORDINATION_FRESH_MS = 45_000;
export function coordinationFreshnessMs(env: NodeJS.ProcessEnv = process.env): number {
 const raw = Number(env.BRAIN_CYCLE_MS);
 const cycleMs = Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_BRAIN_CYCLE_MS;
 return Math.max(DEFAULT_COORDINATION_FRESH_MS, Math.round(cycleMs * 3));
}

function describeStep(step: PlannedStep): string {
 switch (step.stepKind) {
  case 'work':
   return step.activityId;
  case 'acquire':
   return `${step.source} ${step.itemName ?? step.itemId} ×${step.quantity}`;
  case 'gear_upgrade':
   return `upgrade ${step.slot} ${step.itemName ?? step.itemId}`;
  case 'unlock':
   return `unlock ${step.questSlug ?? step.skill ?? step.activityId}`;
  case 'recover':
   return `recover ${step.recoveryKind}: ${step.reason}`;
 }
}

// Read-only projection of Brain's FleetState (.practice/live/fleet-state.json).
export function coordinationView(state: unknown, at: number, now: number, paused = false) {
 const s = state as Partial<FleetState> | null;
 if (
  !s ||
  s.schemaVersion !== 1 ||
  !s.accounts ||
  typeof s.accounts !== 'object' ||
  Array.isArray(s.accounts) ||
  !s.activeChains ||
  typeof s.activeChains !== 'object' ||
  Array.isArray(s.activeChains)
 ) {
  return {
   available: false,
   at: null,
   fresh: false,
   ...(paused ? { paused: true } : {}),
   tasks: [] as any[],
   agents: [] as any[],
   counts: {} as Record<string, number>,
   activeChains: 0,
   goals: 0,
   defects: 0,
   campaigns: [] as any[],
   missions: [] as any[],
   idleReasons: {} as Record<string, string>,
   infraOpen: false,
   infraFaults: 0,
   chains: [] as { account: string; goal: string; step: string; steps?: string[]; demandId?: string; scorePerHour: number; running: boolean }[],
   lifecycles: { dead: [] as string[], byAccount: {} as Record<string, string>, counts: {} as Record<string, number> },
   systemHolds: [] as { account: string; kind: string; key: string; reason: string; expiresAt: number | null }[],
   noRoutes: { count: 0, samples: [] as { account: string; activityId: string; from: string; to: string }[] },
   pendingTransfers: { count: 0, items: [] as { id: string; from: string; to: string; state: string; reason: string; items: { itemId: number; itemName?: string; count: number }[] }[] },
   heldAccounts: [] as { account: string; reason: string }[],
  };
 }

 const stampedAt = Number.isFinite(at) ? at : Number.isFinite(s.emittedAt) ? (s.emittedAt as number) : NaN;
 const fresh = Number.isFinite(stampedAt) && now >= stampedAt && now - stampedAt < coordinationFreshnessMs();
 const goalsList = Array.isArray(s.goals) ? s.goals : [];
 const goalById = new Map(goalsList.map(g => [g.id, g]));
 const defectsList = Array.isArray(s.quarantinedDefects) ? s.quarantinedDefects : [];
 const chains: { account: string; goal: string; step: string; steps: string[]; demandId?: string; scorePerHour: number; running: boolean }[] = [];
 const tasks: any[] = [];

 for (const [account, plan] of Object.entries(s.activeChains)) {
  if (!plan || !Array.isArray(plan.steps) || plan.steps.length === 0) continue;
  const firstStep = plan.steps[0]!;
  const workStep = plan.steps.find(st => st.stepKind === 'work');
  const demandId = plan.demandId ?? workStep?.demandId;
  const goalRec = demandId ? goalById.get(demandId) : undefined;
  const goalLabel = goalRec?.goalKind ?? demandId ?? 'fleet';
  const steps = plan.steps.map(describeStep);
  const step = steps[0]!;
  const acct = s.accounts[account] ?? s.accounts[account.toLowerCase()];
  const running = Boolean(acct?.activeJob);
  const startedAt = acct?.activeJob?.startedAt;
  const capability = workStep?.activityId ?? (firstStep.stepKind === 'unlock' ? firstStep.activityId : undefined);
  const scorePerHour = typeof plan.scorePerHour === 'number' && Number.isFinite(plan.scorePerHour) ? plan.scorePerHour : 0;

  chains.push({
   account,
   goal: goalLabel,
   step,
   steps,
   ...(demandId ? { demandId } : {}),
   scorePerHour,
   running,
  });

  tasks.push({
   id: `chain:${account}:${demandId ?? workStep?.activityId ?? firstStep.stepKind}`,
   goal: goalLabel,
   kind: firstStep.stepKind,
   status: running ? 'running' : 'pending',
   why: step,
   steps,
   dependsOn: [] as string[],
   attempts: 0,
   ...(capability ? { capability } : {}),
   agent: 'brain',
   account,
   ...(startedAt != null ? { startedAt } : {}),
   detail: scorePerHour > 0 ? `${step} (${Math.round(scorePerHour)}/h)` : step,
  });
 }

 for (const d of defectsList) {
  if (!d || d.quarantined === false) continue;
  tasks.push({
   id: String(d.id),
   goal: 'defect',
   kind: d.outcomeKind,
   status: 'failed',
   why: d.faultSignature,
   dependsOn: [] as string[],
   attempts: typeof d.count === 'number' ? d.count : 1,
   capability: d.activityId,
   agent: 'brain',
   account: d.account,
   ...(d.observedAt != null ? { startedAt: d.observedAt } : {}),
   ...(d.quarantinedAt != null ? { finishedAt: d.quarantinedAt } : {}),
   ...(typeof d.detail === 'string' && d.detail ? { detail: d.detail } : {}),
  });
 }

 chains.sort((a, b) => Number(b.running) - Number(a.running) || a.account.localeCompare(b.account));
 const counts = Object.fromEntries(['running', 'pending', 'succeeded', 'failed'].map(status => [status, tasks.filter(t => t.status === status).length]));
 const agents = [{
  name: 'brain',
  tasks: tasks.filter(t => t.status === 'running').map(t => t.id),
  planning: !paused && !s.infraCircuitBreaker?.open,
  fresh,
  paused,
 }];

 const lifecycleByAccount: Record<string, string> = {};
 const lifecycleCounts: Record<string, number> = {};
 const deadAccounts: string[] = [];
 const systemHolds: { account: string; kind: string; key: string; reason: string; expiresAt: number | null }[] = [];
 let noRouteCount = 0;
 const noRouteSamples: { account: string; activityId: string; from: string; to: string }[] = [];
 for (const [acctKey, acct] of Object.entries(s.accounts)) {
  if (!acct || typeof acct !== 'object') continue;
  const name = typeof (acct as any).name === 'string' && (acct as any).name ? (acct as any).name : acctKey;
  if (typeof (acct as any).lifecycle === 'string' && (acct as any).lifecycle) {
   const lc = (acct as any).lifecycle;
   lifecycleByAccount[name] = lc;
   lifecycleCounts[lc] = (lifecycleCounts[lc] ?? 0) + 1;
   if (lc === 'dead') deadAccounts.push(name);
  }
  if (Array.isArray((acct as any).systemHolds)) {
   for (const h of (acct as any).systemHolds) {
    if (!h || typeof h !== 'object') continue;
    if (systemHolds.length < 24) {
     systemHolds.push({
      account: name,
      kind: String(h.kind ?? ''),
      key: String(h.key ?? ''),
      reason: String(h.reason ?? ''),
      expiresAt: typeof h.expiresAt === 'number' && Number.isFinite(h.expiresAt) ? h.expiresAt : null,
     });
    }
   }
  }
  if (Array.isArray((acct as any).noRoutes)) {
   for (const r of (acct as any).noRoutes) {
    if (!r || typeof r !== 'object') continue;
    noRouteCount++;
    if (noRouteSamples.length < 16) {
     noRouteSamples.push({
      account: name,
      activityId: String(r.activityId ?? ''),
      from: String(r.from ?? ''),
      to: String(r.to ?? ''),
     });
    }
   }
  }
 }
 const rawTransfers = Array.isArray(s.pendingTransfers) ? s.pendingTransfers : [];
 const pendingTransfers = {
  count: rawTransfers.length,
  items: rawTransfers.slice(0, 12).map((t: any) => ({
   id: String(t?.id ?? ''),
   from: String(t?.from ?? ''),
   to: String(t?.to ?? ''),
   state: String(t?.state ?? ''),
   reason: String(t?.reason ?? ''),
   items: Array.isArray(t?.items) ? t.items.slice(0, 4).map((it: any) => ({
    itemId: Number(it?.itemId ?? 0),
    ...(typeof it?.itemName === 'string' ? { itemName: it.itemName } : {}),
    count: Number(it?.count ?? 0),
   })) : [],
  })),
 };
 const heldAccounts = s.heldAccounts && typeof s.heldAccounts === 'object' && !Array.isArray(s.heldAccounts)
  ? Object.entries(s.heldAccounts).map(([account, reason]) => ({ account, reason: String(reason ?? '') }))
  : [];

 return {
  available: true,
  at: Number.isFinite(stampedAt) ? stampedAt : null,
  fresh,
  paused,
  agents,
  tasks,
  counts,
  activeChains: chains.length,
  goals: goalsList.filter(g => g?.active).length,
  defects: defectsList.filter(d => d?.quarantined).length,
  campaigns: Array.isArray(s.campaigns) ? s.campaigns.map((c: any) => ({
   id: c.id,
   account: c.account,
   board: c.board,
   state: c.state,
   protectedClock: Boolean(c.protectedClock),
   stagingHolder: c.stagingHolder ?? null,
   suppliesCount: Array.isArray(c.requiredSupplies) ? c.requiredSupplies.length : 0,
   rehearsalVerified: c.rehearsalProof ? Boolean(c.rehearsalProof.verified) : null,
   marginMet: c.hiscoreMargin ? Boolean(c.hiscoreMargin.meetsMargin) : null,
   marginTicks: typeof c.hiscoreMargin?.marginTicks === 'number' ? c.hiscoreMargin.marginTicks : null,
  })) : [],
  missions: Array.isArray(s.missions) ? s.missions.map(m => ({ id: m.id, state: m.state, participants: [...(m.participants ?? [])] })) : [],
  idleReasons: s.idleReasons && typeof s.idleReasons === 'object' ? { ...s.idleReasons } : {},
  infraOpen: Boolean(s.infraCircuitBreaker?.open),
  infraFaults: typeof s.infraCircuitBreaker?.consecutiveFaults === 'number' && Number.isFinite(s.infraCircuitBreaker.consecutiveFaults) ? s.infraCircuitBreaker.consecutiveFaults : 0,
  lifecycles: { dead: deadAccounts, byAccount: lifecycleByAccount, counts: lifecycleCounts },
  systemHolds,
  noRoutes: { count: noRouteCount, samples: noRouteSamples },
  pendingTransfers,
  heldAccounts,
  chains,
 };
}
