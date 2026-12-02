// Direct Fleet dispatch bridging pure Brain worker routes onto the 9 unified WorkerModule engines.
// Worker family modules are loaded lazily on first use so importing dispatch helpers does not pay
// startup cost for unused worker families while preserving full static import-closure tracking.
import {
    resolveAccountWorkerPlan,
    resolvePlannedStepWorkerRoute,
    type ResolvedWorkerPlan,
    type WorkerExecutionMode,
    type WorkerRouteStep,
    type WorkerRoutingContext,
} from '../../brain/src/index';
import { formatStep, type Step } from '../../core/src/chain-step';
import type { AccountPlan, PlannedStep } from '../../brain/src/contracts';
import {
    isWorkerTile,
    type PreflightResult,
    type RunOutcome,
    type SessionCore,
    type WorkerAccountView,
    type WorkerFamily,
    type WorkerModule,
    type WorkerWorldView,
} from '../../workers/src/contracts';
import { SUPPORTED_AGILITY_COURSES } from '../../workers/src/agility/courses';
import { normalizeAgilityConfig } from '../../workers/src/agility/types';
import { ARTISAN_METHOD_MAP, VALID_ARTISAN_SKILLS, type ArtisanSkill } from '../../workers/src/bank-artisan/types';
import { COMBAT_MODE_SET } from '../../workers/src/combat/types';
import { GATHER_METHOD_MAP, normalizeGatherConfig, VALID_GATHER_SKILLS, type GatherSkill } from '../../workers/src/gather/types';
import { findLogisticsRole, resolveLogisticsStep } from '../../workers/src/logistics/types';
import { MARKET_MODE_IDS } from '../../workers/src/market/types';
import { PVP_MODES, resolvePvpStep } from '../../workers/src/pvp/route-spec';
import { QUESTER_MODES, resolveQuesterStep, type QuesterModeSpec } from '../../workers/src/quest/modes';
import { normalizeRunecraftConfig, RUNECRAFT_MODES, type RunecraftMode } from '../../workers/src/runecraft/types';
// The workers registry owns the family -> WorkerModule map and its lazy loaders (one source for ids and modules).
import { resolveWorkerModule as resolveRegisteredWorkerModule, UNIFIED_WORKER_IDS } from '../../workers/src/registry';

const WORKER_FAMILY_IDS: Readonly<Record<WorkerFamily, string>> = UNIFIED_WORKER_IDS;

const FAMILY_MODULE_LOADERS: Readonly<Record<WorkerFamily, () => WorkerModule<any, any, any, any>>> = Object.fromEntries(
    (Object.keys(UNIFIED_WORKER_IDS) as WorkerFamily[]).map(family => [family, () => resolveRegisteredWorkerModule(family)]),
) as Record<WorkerFamily, () => WorkerModule<any, any, any, any>>;

const lazyUnifiedModules = {} as Record<WorkerFamily, WorkerModule<any, any, any, any>>;
for (const family of Object.keys(FAMILY_MODULE_LOADERS) as WorkerFamily[]) {
    const loader = FAMILY_MODULE_LOADERS[family];
    Object.defineProperty(lazyUnifiedModules, family, {
        enumerable: true,
        configurable: false,
        get: loader,
    });
}

export const UNIFIED_WORKER_MODULES: Readonly<Record<WorkerFamily, WorkerModule<any, any, any, any>>> = lazyUnifiedModules;

export interface DispatchedStepInvocation {
    readonly account: string;
    readonly family: WorkerFamily;
    readonly workerId: string;
    readonly stepKind: PlannedStep['stepKind'];
    readonly executionMode: WorkerExecutionMode;
    readonly step: Step;
    readonly argv: readonly string[];
    readonly chainStepText: string;
    readonly warnings: readonly string[];
}

export interface DispatchedAccountPlan {
    readonly account: string;
    readonly demandId?: string;
    readonly route: ResolvedWorkerPlan;
    readonly steps: readonly DispatchedStepInvocation[];
    readonly combinedStep: Step | null;
    readonly argv: readonly string[];
    readonly warnings: readonly string[];
    readonly preflight?: PreflightResult;
}

const VALID_SCRIPT_PATH = /^scripts\/[\w./-]+\.ts$/;

let agilityCourseSetCache: ReadonlySet<string> | undefined;
let runecraftModeSetCache: ReadonlySet<string> | undefined;
let marketModeSetCache: ReadonlySet<string> | undefined;
let validGatherSkillSetCache: ReadonlySet<string> | undefined;
let validArtisanSkillSetCache: ReadonlySet<string> | undefined;
let questerModeMapCache: ReadonlyMap<string, QuesterModeSpec> | undefined;
let pvpModeSetCache: ReadonlySet<string> | undefined;

const getAgilityCourseSet = (): ReadonlySet<string> => (agilityCourseSetCache ??= new Set(SUPPORTED_AGILITY_COURSES));
const getRunecraftModeSet = (): ReadonlySet<string> => (runecraftModeSetCache ??= new Set(RUNECRAFT_MODES));
const getMarketModeSet = (): ReadonlySet<string> => (marketModeSetCache ??= new Set(MARKET_MODE_IDS));
const getValidGatherSkillSet = (): ReadonlySet<string> => (validGatherSkillSetCache ??= new Set(VALID_GATHER_SKILLS));
const getValidArtisanSkillSet = (): ReadonlySet<string> => (validArtisanSkillSetCache ??= new Set(VALID_ARTISAN_SKILLS));
const getQuesterModeMap = (): ReadonlyMap<string, QuesterModeSpec> => {
    if (!questerModeMapCache) {
        const m = new Map<string, QuesterModeSpec>();
        for (const spec of QUESTER_MODES) m.set(spec.mode, spec);
        questerModeMapCache = m;
    }
    return questerModeMapCache;
};
const getPvpModeSet = (): ReadonlySet<string> => {
    if (!pvpModeSetCache) {
        pvpModeSetCache = new Set(PVP_MODES.map((m) => m.mode));
    }
    return pvpModeSetCache;
};

export function resolveWorkerModule(family: WorkerFamily): WorkerModule<any, any, any, any> {
    const loader = FAMILY_MODULE_LOADERS[family];
    const mod = loader ? loader() : undefined;
    if (!mod || mod.family !== family) {
        throw new Error(`Missing unified WorkerModule for family "${family}"`);
    }
    return mod;
}

function workerIdForFamily(family: WorkerFamily): string {
    const id = WORKER_FAMILY_IDS[family];
    if (!id) throw new Error(`Missing unified WorkerModule for family "${family}"`);
    return id;
}

function standaloneFromConfig(route: WorkerRouteStep): string | undefined {
    const candidate = typeof route.config.standaloneScript === 'string'
        ? route.config.standaloneScript
        : undefined;
    return candidate && VALID_SCRIPT_PATH.test(candidate) ? candidate : undefined;
}

function dispatchSingleRoute(route: WorkerRouteStep): { step: Step; warnings: string[] } {
    workerIdForFamily(route.family);
    const warnings = [...route.warnings];
    const baseEnv = { ...route.env };

    if (route.executionMode === 'session_recovery') {
        return {
            step: {
                script: 'scripts/cloud-recover.ts',
                args: [`--account=${route.account}`],
                env: baseEnv,
            },
            warnings,
        };
    }

    const standalone = standaloneFromConfig(route);
    if (standalone) {
        return {
            step: {
                script: standalone,
                args: [...route.args],
                env: baseEnv,
            },
            warnings,
        };
    }

    switch (route.family) {
        case 'gather': {
            const skill = String(route.config.skill ?? route.args[0] ?? 'mining').toLowerCase();
            const method = String(route.config.method ?? route.args[1] ?? 'ore').toLowerCase();
            if (getValidGatherSkillSet().has(skill)) {
                const norm = normalizeGatherConfig({
                    skill: skill as GatherSkill,
                    method,
                    args: route.args.slice(2),
                    env: baseEnv,
                });
                const knownMethods = GATHER_METHOD_MAP[norm.skill] as readonly string[];
                if (!knownMethods.includes(norm.method) && !route.config.table) {
                    warnings.push(`gather method "${norm.skill}:${norm.method}" is not in GATHER_METHOD_MAP`);
                }
            } else {
                warnings.push(`gather skill "${skill}" is not in VALID_GATHER_SKILLS`);
            }
            return {
                step: { script: 'scripts/aio-skiller.ts', args: [...route.args], env: baseEnv },
                warnings,
            };
        }

        case 'bank-artisan': {
            const skill = String(route.config.skill ?? route.args[0] ?? 'cooking').toLowerCase();
            const method = typeof route.config.method === 'string'
                ? route.config.method.toLowerCase()
                : route.args[1]?.toLowerCase();
            if (getValidArtisanSkillSet().has(skill)) {
                const validMethods = ARTISAN_METHOD_MAP[skill as ArtisanSkill] as readonly string[];
                if (method && !validMethods.includes(method) && !(skill === 'prayer' && method === 'flick') && !route.config.table) {
                    warnings.push(`bank-artisan method "${skill}:${method}" is not in ARTISAN_METHOD_MAP`);
                }
            } else {
                warnings.push(`bank-artisan skill "${skill}" is not in VALID_ARTISAN_SKILLS`);
            }
            return {
                step: { script: 'scripts/aio-skiller.ts', args: [...route.args], env: baseEnv },
                warnings,
            };
        }

        case 'combat': {
            if (typeof route.config.boss === 'string') {
                const boss = route.config.boss.toLowerCase();
                if (!COMBAT_MODE_SET.has(boss)) {
                    warnings.push(`boss encounter "${boss}" is not in COMBAT_MODE_SET`);
                }
                return {
                    step: { script: 'scripts/aio-boss.ts', args: [...route.args], env: baseEnv },
                    warnings,
                };
            }
            if (typeof route.config.skill === 'string' && route.config.skill.toLowerCase() === 'magic') {
                const mode = String(route.config.mode ?? 'magic-splash');
                if (!COMBAT_MODE_SET.has(mode)) {
                    warnings.push(`magic combat mode "${mode}" is not in COMBAT_MODE_SET`);
                }
                return {
                    step: { script: 'scripts/aio-skiller.ts', args: [...route.args], env: baseEnv },
                    warnings,
                };
            }
            const target = String(route.config.target ?? route.config.mode ?? route.args[0] ?? 'cow');
            if (!COMBAT_MODE_SET.has(target)) {
                warnings.push(`combat target "${target}" is not in COMBAT_MODE_SET`);
            }
            return {
                step: { script: 'scripts/aio-fighter.ts', args: [...route.args], env: baseEnv },
                warnings,
            };
        }

        case 'agility': {
            const norm = normalizeAgilityConfig({
                course: typeof route.config.course === 'string' ? route.config.course : undefined,
                method: typeof route.config.method === 'string' ? route.config.method : undefined,
                args: route.args.slice(2),
                env: baseEnv,
            });
            if (!getAgilityCourseSet().has(norm.course)) {
                warnings.push(`agility course "${norm.course}" is not in SUPPORTED_AGILITY_COURSES`);
            }
            return {
                step: { script: 'scripts/aio-skiller.ts', args: [...route.args], env: baseEnv },
                warnings,
            };
        }

        case 'runecraft': {
            const rawMode = String(route.config.method ?? route.args[1] ?? 'bank-craft');
            if (getRunecraftModeSet().has(rawMode)) {
                normalizeRunecraftConfig({
                    mode: rawMode as RunecraftMode,
                    altar: baseEnv.RUNE_ALTAR,
                    args: route.args.slice(2),
                    env: baseEnv,
                });
            } else {
                warnings.push(`runecraft mode "${rawMode}" is not in RUNECRAFT_MODES`);
            }
            return {
                step: { script: 'scripts/aio-skiller.ts', args: [...route.args], env: baseEnv },
                warnings,
            };
        }

        case 'quest': {
            const mode = typeof route.config.mode === 'string' ? route.config.mode.toLowerCase() : 'sweep';
            const modeSpec = getQuesterModeMap().get(mode);
            const slug = typeof route.config.questSlug === 'string' ? route.config.questSlug : undefined;
            if (modeSpec && (!modeSpec.orderFile || route.args.length > 1)) {
                const rest = route.args[0]?.toLowerCase() === mode ? route.args.slice(1) : route.args;
                const resolved = resolveQuesterStep(mode, rest);
                return {
                    step: {
                        script: resolved.script,
                        args: [...resolved.args],
                        env: { ...resolved.env, ...baseEnv },
                    },
                    warnings,
                };
            }
            if (!modeSpec && !slug) {
                warnings.push(`quest mode "${mode}" is not in QUESTER_MODES`);
            }
            return {
                step: { script: 'scripts/aio-quester.ts', args: [...route.args], env: baseEnv },
                warnings,
            };
        }

        case 'market': {
            const mode = String(route.config.mode ?? route.args[0] ?? 'ge-buy');
            if (!getMarketModeSet().has(mode)) {
                warnings.push(`market mode "${mode}" is not in MARKET_MODE_IDS`);
            }
            return {
                step: { script: 'scripts/aio-market.ts', args: [...route.args], env: baseEnv },
                warnings,
            };
        }

        case 'logistics': {
            const role = String(route.config.role ?? route.args[0] ?? 'walk-to');
            if (findLogisticsRole(role)) {
                const rest = route.args[0]?.toLowerCase() === role ? route.args.slice(1) : route.args;
                if (role !== 'loadout-import' || rest.length === 2) {
                    const resolved = resolveLogisticsStep(role, rest);
                    return {
                        step: {
                            script: resolved.script,
                            args: [...resolved.args],
                            env: { ...resolved.env, ...baseEnv },
                        },
                        warnings,
                    };
                }
                return {
                    step: { script: 'scripts/aio-logistics.ts', args: [...route.args], env: baseEnv },
                    warnings,
                };
            }
            warnings.push(`logistics role "${role}" is not in LOGISTICS_ROLES`);
            return {
                step: { script: 'scripts/aio-logistics.ts', args: [...route.args], env: baseEnv },
                warnings,
            };
        }

        case 'pvp': {
            const mode = String(route.config.mode ?? route.args[0] ?? 'pilot').toLowerCase();
            if (getPvpModeSet().has(mode)) {
                const rest = route.args[0]?.toLowerCase() === mode ? route.args.slice(1) : route.args;
                const resolved = resolvePvpStep(mode, rest);
                return {
                    step: {
                        script: resolved.script,
                        args: [...resolved.args],
                        env: { ...resolved.env, ...baseEnv },
                    },
                    warnings,
                };
            }
            warnings.push(`pvp mode "${mode}" is not in PVP_MODES`);
            return {
                step: { script: 'scripts/aio-pvp.ts', args: [...route.args], env: baseEnv },
                warnings,
            };
        }
    }
}

export function dispatchWorkerStep(route: WorkerRouteStep): DispatchedStepInvocation {
    const workerId = workerIdForFamily(route.family);
    const { step, warnings } = dispatchSingleRoute(route);
    return {
        account: route.account,
        family: route.family,
        workerId,
        stepKind: route.stepKind,
        executionMode: route.executionMode,
        step,
        argv: [step.script, route.account, ...step.args],
        chainStepText: formatStep(step),
        warnings,
    };
}

export function dispatchPlannedStep(
    account: string,
    planned: PlannedStep,
    ctx?: WorkerRoutingContext,
): DispatchedStepInvocation {
    const route = resolvePlannedStepWorkerRoute(account, planned, ctx);
    return dispatchWorkerStep(route);
}

export const MIN_CHAIN_TARGET_TICKS = 1_000;
export const MAX_CHAIN_ROUNDS = 5;

export function chainRoundsForSteps(
    execSteps: readonly Pick<DispatchedStepInvocation, 'stepKind' | 'family' | 'executionMode'>[],
    plannedSteps: readonly (PlannedStep | { readonly estimatedTicks?: number })[] = [],
): number {
    if (execSteps.length === 0) return 1;
    const allRepeatableWork = execSteps.every(
        (s) => s.stepKind === 'work' && s.executionMode === 'worker' && s.family !== 'market' && s.family !== 'quest',
    );
    if (!allRepeatableWork) return 1;
    const totalTicks = plannedSteps.reduce(
        (sum, s) => sum + ('estimatedTicks' in s && typeof s.estimatedTicks === 'number' && Number.isFinite(s.estimatedTicks) && s.estimatedTicks > 0 ? s.estimatedTicks : 0),
        0,
    );
    if (totalTicks <= 0 || totalTicks >= MIN_CHAIN_TARGET_TICKS) return 1;
    return Math.max(1, Math.min(MAX_CHAIN_ROUNDS, Math.ceil(MIN_CHAIN_TARGET_TICKS / totalTicks)));
}

export interface DispatchPlanContext extends WorkerRoutingContext {
    readonly account?: WorkerAccountView;
    readonly world?: WorkerWorldView;
}

export function resolveWorkerModuleConfig(
    route: WorkerRouteStep,
    step: Step,
): unknown | null {
    if (route.executionMode !== 'worker') return null;
    if (standaloneFromConfig(route)) return null;
    const env = { ...step.env };
    switch (route.family) {
        case 'gather': {
            const skill = String(route.config.skill ?? route.args[0] ?? '').toLowerCase();
            const method = String(route.config.method ?? route.args[1] ?? '').toLowerCase();
            if (!getValidGatherSkillSet().has(skill) || !method) return null;
            return { skill: skill as GatherSkill, method, args: step.args.slice(2), env };
        }
        case 'bank-artisan': {
            const skill = String(route.config.skill ?? route.args[0] ?? '').toLowerCase();
            const method = String(route.config.method ?? route.args[1] ?? '').toLowerCase();
            if (!getValidArtisanSkillSet().has(skill) || !method) return null;
            return { skill: skill as ArtisanSkill, method, args: step.args.slice(2), env };
        }
        case 'agility': {
            const course = typeof route.config.course === 'string' ? route.config.course : undefined;
            const method = typeof route.config.method === 'string' ? route.config.method : undefined;
            const targetLevel = Number.isFinite(Number(env.TARGET_LEVEL)) ? Number(env.TARGET_LEVEL) : undefined;
            return {
                ...(course ? { course } : {}),
                ...(method ? { method } : {}),
                ...(targetLevel !== undefined ? { targetLevel } : {}),
                args: step.args.slice(2),
                env,
            };
        }
        case 'runecraft': {
            const rawMode = String(route.config.method ?? route.args[1] ?? 'bank-craft');
            if (!getRunecraftModeSet().has(rawMode)) return null;
            const targetLevel = Number.isFinite(Number(env.TARGET_LEVEL)) ? Number(env.TARGET_LEVEL) : undefined;
            return {
                mode: rawMode as RunecraftMode,
                ...(env.RUNE_ALTAR ? { altar: env.RUNE_ALTAR } : {}),
                ...(targetLevel !== undefined ? { targetLevel } : {}),
                args: step.args.slice(2),
                env,
            };
        }
        case 'combat': {
            const mode = (typeof route.config.boss === 'string'
                ? route.config.boss.toLowerCase()
                : typeof route.config.skill === 'string' && route.config.skill.toLowerCase() === 'magic'
                    ? String(route.config.mode ?? 'magic-splash')
                    : String(route.config.target ?? route.config.mode ?? route.args[0] ?? 'cow')).toLowerCase();
            if (!COMBAT_MODE_SET.has(mode)) return null;
            let args = step.args;
            const first = args[0]?.toLowerCase();
            const second = args[1]?.toLowerCase();
            const magicMethod = typeof route.config.method === 'string' ? route.config.method.toLowerCase() : '';
            if (first === 'magic' && (second === mode || (second !== undefined && `magic-${second}` === mode) || (magicMethod !== '' && second === magicMethod))) {
                args = args.slice(2);
            } else if (first === 'druid' && second === mode) {
                args = args.slice(2);
            } else if (first === mode) {
                args = args.slice(1);
            }
            return { mode, account: route.account, args, env };
        }
        case 'logistics': {
            const role = String(route.config.role ?? route.args[0] ?? '');
            const spec = findLogisticsRole(role);
            if (!spec) return null;
            const args = step.args[0] && findLogisticsRole(step.args[0])?.role === spec.role
                ? step.args.slice(1)
                : step.args;
            const itemId = typeof route.config.itemId === 'number' && Number.isSafeInteger(route.config.itemId) && route.config.itemId >= 0
                ? route.config.itemId
                : undefined;
            const rawCount = route.config.count ?? route.config.quantity;
            const count = typeof rawCount === 'number' && Number.isSafeInteger(rawCount) && rawCount >= 0
                ? rawCount
                : undefined;
            const setupFile = typeof route.config.setupFile === 'string' && route.config.setupFile
                ? route.config.setupFile
                : undefined;
            const capTicks = typeof route.config.capTicks === 'number' && Number.isSafeInteger(route.config.capTicks) && route.config.capTicks > 0
                ? route.config.capTicks
                : undefined;
            return {
                operation: spec.operation,
                role: spec.role,
                account: route.account,
                args,
                env,
                ...(isWorkerTile(route.config.tile) ? { target: route.config.tile } : {}),
                ...(itemId !== undefined ? { itemId } : {}),
                ...(count !== undefined ? { count } : {}),
                ...(setupFile ? { setupFile } : {}),
                ...(capTicks !== undefined ? { capTicks } : {}),
            };
        }
        case 'pvp': {
            const mode = String(route.config.mode ?? route.args[0] ?? '').toLowerCase();
            if (!getPvpModeSet().has(mode)) return null;
            const first = step.args[0]?.toLowerCase();
            const args = first === mode || (mode === 'escort-ore' && first === '__escort-ore')
                ? step.args.slice(1)
                : step.args;
            const target = typeof route.config.target === 'string' && route.config.target.trim()
                ? route.config.target.trim()
                : undefined;
            return {
                mode,
                ...(target ? { target } : {}),
                args,
                env,
            };
        }
        default:
            return null;
    }
}

export function preflightWorkerModuleStep(
    acct: WorkerAccountView,
    route: WorkerRouteStep,
    step: Step,
    world: WorkerWorldView,
): PreflightResult {
    const cfg = resolveWorkerModuleConfig(route, step);
    if (!cfg) return { ok: true, blockers: [] };
    try {
        const mod = resolveWorkerModule(route.family);
        return mod.preflight(acct, cfg, world);
    } catch {
        return { ok: true, blockers: [] };
    }
}

export function preflightAccountDispatch(
    acct: WorkerAccountView,
    dispatched: DispatchedAccountPlan,
    world: WorkerWorldView,
): PreflightResult {
    const firstStep = dispatched.steps[0];
    const firstRoute = dispatched.route.steps[0];
    if (!firstStep || !firstRoute) return { ok: true, blockers: [] };
    return preflightWorkerModuleStep(acct, firstRoute, firstStep.step, world);
}

export async function runWorkerModuleStep<Sess = any>(
    route: WorkerRouteStep,
    session: Sess,
    opts?: { readonly account?: WorkerAccountView; readonly world?: WorkerWorldView },
): Promise<RunOutcome> {
    const dispatched = dispatchWorkerStep(route);
    const cfg = resolveWorkerModuleConfig(route, dispatched.step);
    const activityId = route.activityId ?? route.routeKey;
    if (!cfg) {
        return {
            kind: 'worker_defect',
            activityId,
            account: route.account,
            ticksElapsed: 0,
            faultSignature: 'missing_module_config',
            detail: `step "${route.routeKey}" requires subprocess script ${dispatched.step.script}`,
        };
    }
    const mod = resolveWorkerModule(route.family);
    if (opts?.account && opts?.world) {
        const pre = mod.preflight(opts.account, cfg, opts.world);
        if (!pre.ok) {
            if (pre.missingItems && pre.missingItems.length > 0) {
                return {
                    kind: 'missing_supply',
                    activityId,
                    account: route.account,
                    ticksElapsed: 0,
                    missing: pre.missingItems.map((m) => ({
                        itemId: m.itemId,
                        required: m.count,
                        available: 0,
                        ...(m.itemName ? { itemName: m.itemName } : {}),
                    })),
                    summary: pre.blockers.map((b) => b.message).join('; '),
                };
            }
            if (pre.blockers.some((b) => b.kind === 'unreachable_tile')) {
                return {
                    kind: 'location_stranded',
                    activityId,
                    account: route.account,
                    ticksElapsed: 0,
                    detail: pre.blockers.map((b) => b.message).join('; '),
                };
            }
            return {
                kind: 'worker_defect',
                activityId,
                account: route.account,
                ticksElapsed: 0,
                faultSignature: `preflight_${pre.blockers[0]?.kind ?? 'blocked'}`,
                detail: pre.blockers.map((b) => b.message).join('; ') || 'worker preflight failed',
            };
        }
    }
    return await mod.run(session, cfg);
}

export function dispatchAccountPlan(
    plan: AccountPlan,
    ctx?: DispatchPlanContext,
): DispatchedAccountPlan {
    const route = resolveAccountWorkerPlan(plan, ctx);
    const steps = route.steps.map((s) => dispatchWorkerStep(s));
    const warnings = steps.flatMap((s) => s.warnings);
    if (steps.length === 0) {
        return {
            account: plan.account,
            ...(plan.demandId ? { demandId: plan.demandId } : {}),
            route,
            steps: [],
            combinedStep: null,
            argv: [],
            warnings,
        };
    }
    const firstRoute = route.steps[0];
    const firstStep = steps[0];
    const preflight = ctx?.account && ctx?.world && firstRoute && firstStep
        ? preflightWorkerModuleStep(ctx.account, firstRoute, firstStep.step, ctx.world)
        : undefined;
    if (steps.length === 1) {
        const single = steps[0]!;
        return {
            account: plan.account,
            ...(plan.demandId ? { demandId: plan.demandId } : {}),
            route,
            steps,
            combinedStep: single.step,
            argv: single.argv,
            warnings,
            ...(preflight !== undefined ? { preflight } : {}),
        };
    }
    const rounds = chainRoundsForSteps(steps, plan.steps);
    const combinedStep: Step = {
        script: 'scripts/chain.ts',
        args: steps.map((s) => s.chainStepText),
        env: { ROUNDS: String(rounds) },
    };
    return {
        account: plan.account,
        ...(plan.demandId ? { demandId: plan.demandId } : {}),
        route,
        steps,
        combinedStep,
        argv: [combinedStep.script, plan.account, ...combinedStep.args],
        warnings,
        ...(preflight !== undefined ? { preflight } : {}),
    };
}
