import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCoalescedAtomicWriter, renameRetry, writeAtomicFile, type CoalescedAtomicWriter } from './atomic-file';
export { renameRetry };
import { isLocalServer } from './localserver';
import { NAMES } from './names';
import { baseId } from './obj-pack';
import type { BankObservation } from './session-types';
import { questFlags, questDefinitions, type QuestFlag } from './quest-status';
import {guildActorFacts} from './guild-facts';
import {equipmentObserved} from './container-observation';
import {readLogoutProof, resolveLifecycleRoot} from './session-lifecycle';
import {observedDoorStates} from './door-policy';
import { ownStatusFile, statusDirForServer } from './practice-paths';
import { clearLoopBotPhase, createLiveLagSink, isLoopWatchdogRunning, noteLoopPhase, startLoopWatchdog, stopLoopWatchdog, watchStatusFile } from './loop-watchdog';
import { ensureLiveProcessPriority } from './process-priority';
import type { LedgerLiveSnapshot } from './ledger';
import { activePlannedWait, PLANNED_WAIT_MAX_TICKS, type PlannedWait } from './planned-wait';

// Live status for the dashboard (packages/dashboard): live bots write .practice/live/status/<name>.json
// and practice bots write .practice/sim/status/<name>.json every few ticks.
// Role: env BOT_ROLE, else the names list the account comes from. Goal: env BOT_GOAL, else the script file.
// Phase: the last "MILESTONE <name>" line the script printed. The bank is kept from the last time it was open.

// This is the current SDK observation, never a reconstruction from bank stock
// or a prior session. Missing/invalid data is unknown; an explicit [] stays [].
function equipmentStatus(raw: unknown) {
    if (!Array.isArray(raw)) return null;
    for (let k = 0; k < raw.length; k++) {
        const i = raw[k];
        if (!i || !Number.isSafeInteger(i.slot) || i.slot < 0
            || !Number.isSafeInteger(i.id) || i.id < 0 || typeof i.name !== 'string' || i.name.trim().length === 0
            || !Number.isSafeInteger(i.count) || i.count <= 0) return null;
    }
    return raw.map(i => ({ slot: i.slot, id: i.id, baseId: baseId(i.id), name: i.name, count: i.count }));
}

let roleMap: Map<string, string> | undefined;
export function roleOf(name: string, env: Readonly<Record<string, string | undefined>> = process.env): string {
    if (env.BOT_ROLE) return env.BOT_ROLE;
    if (!roleMap) {
        roleMap = new Map();
        for (const [role, list] of Object.entries(NAMES)) {
            for (const n of list as readonly string[]) roleMap.set(n.toLowerCase(), role);
        }
    }
    return roleMap.get(name.toLowerCase()) ?? 'test';
}

let patched = false;
type StatusLines = { line: string; result: string; counters: Record<string, number>; attributed: boolean; wait: PlannedWait | null; tick?: () => number };
// Each login owns its lines. Hosted actors use attributed logs; standalone actors receive console.log while active.
const perBot = new Map<string, StatusLines>();
const activeLines = new Set<StatusLines>();
const emptyLines = (attributed: boolean): StatusLines => ({ line: '', result: '', counters: {}, attributed, wait: null });

// Read only complete top-level scalar tokens. Diagnostic JSON and quoted text
// may contain key=value strings; those are not worker counters. Keep parsing
// bounded separately from the short public result and retain the first flat key.
export function resultCounters(text: string): Record<string, number> {
    const prefix=text.slice(0,16*1024),bytes=Buffer.from(prefix),complete=prefix.length===text.length&&bytes.length<=16*1024;
    const bounded=bytes.subarray(0,16*1024).toString('utf8'),out:Record<string,number>={};
    let token='',depth=0,quote='',escape=false;
    const consume=()=>{const m=token.match(/^([A-Za-z]+)=(-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?)$/);if(m){const value=Number(m[2]);if(Number.isFinite(value)&&!Object.hasOwn(out,m[1]!))out[m[1]!]=value;}token='';};
    for(const char of bounded){
        if(quote){token+=char;if(escape)escape=false;else if(char==='\\')escape=true;else if(char===quote)quote='';continue;}
        if(char==='"'||char==="'"||char==='`'){quote=char;token+=char;continue;}
        if(char==='{'||char==='[')depth++;
        else if(char==='}'||char===']')depth=Math.max(0,depth-1);
        if(/\s/.test(char)&&depth===0)consume();else token+=char;
    }
    if(complete&&depth===0&&!quote)consume();
    return out;
}
function updateLines(e: StatusLines, line: string): void {
    if (line.startsWith('MILESTONE ')) e.line = line.slice(10);
    if (line.startsWith('RESULT ')) { e.result = line.slice(7, 300); e.counters=resultCounters(line.slice(7)); }
}
export function activeStatusPhase(name: string): string | null {
    const line = perBot.get(name.toLowerCase())?.line;
    return line ? line : null;
}
export function noteStatusLine(name: string, line: string): void {
    const key = name.toLowerCase(), e = perBot.get(key) ?? emptyLines(true);
    e.attributed = true;
    // Hosted sessions (host.ts botSink) log here, not through console.log: the stall report names this line too.
    noteLoopPhase(`[${name}] ${line}`, name);
    updateLines(e, line);
    perBot.set(key, e);
}
/**
 * Declares a planned wait of at most `maxTicks` ticks (planned-wait.ts) on the account's status row and logs
 * `PLANNED_WAIT {...}`. The returned function ends it and logs `PLANNED_WAIT_END {...}` with the outcome.
 */
export function declarePlannedWait(
    s: { name: string; tick(): number },
    reason: string,
    maxTicks: number,
    log: (line: string) => void = l => console.log(l),
): (outcome: string) => void {
    const e = perBot.get(s.name.toLowerCase());
    const now = () => e?.tick?.() ?? s.tick();
    const ticks = Math.max(1, Math.min(PLANNED_WAIT_MAX_TICKS, Math.round(maxTicks)));
    const from = now();
    const wait: PlannedWait = { reason, from, until: from + ticks };
    if (e) e.wait = wait;
    log(`PLANNED_WAIT ${JSON.stringify({ reason, maxTicks: ticks, from, until: wait.until, status: Boolean(e) })}`);
    let ended = false;
    return outcome => {
        if (ended) return;
        ended = true;
        if (e && e.wait === wait) e.wait = null;
        log(`PLANNED_WAIT_END ${JSON.stringify({ reason, outcome, ticks: now() - from })}`);
    };
}
/**
 * The accounts whose run has more than one part. The RESULT line of a part is no result of the run, so the row shows none
 * until `end` is called. The specialist gate reads a result in the row as the end of the run and refuses each later login.
 */
const partRuns = new Set<string>();
export function holdPartResults(name: string): { end(): void } {
    const key = name.toLowerCase();
    partRuns.add(key);
    return { end() {
        partRuns.delete(key);
        const e = perBot.get(key);
        if (e) e.result = '';
    } };
}
/** The planned wait that the account declared and that still runs, or null. */
export function declaredWait(name: string, tick: number): PlannedWait | null {
    const e = perBot.get(name.toLowerCase());
    return activePlannedWait(e?.wait, e?.tick?.() ?? tick);
}
export function clearStatusLine(name: string): void {
    const key = name.toLowerCase(), e = perBot.get(key);
    clearLoopBotPhase(name);
    if (e && !activeLines.has(e)) perBot.delete(key);
}
function captureMilestones() {
    if (patched) return;
    patched = true;
    const orig = console.log.bind(console);
    console.log = (...args: unknown[]) => {
        const line = args.map(String).join(' ');
        noteLoopPhase(line);
        for (const e of activeLines) if (!e.attributed) updateLines(e, line);
        orig(...args);
    };
}

// Inputs per tick (owner request #8): wraps the session's direct() and the SDK's send() (the in-process shim's
// action queue) to count the actions each tick sends, and credits the XP gained on the next tick to that action set.
// Waits are not inputs, and neither is an action a client-side guard refused (the own-kill loot guard sits inside
// direct(), so its refused pickups would read as a pickup sent beside the next attack). Output: one digit per tick
// (0-9, last 300 ticks) and the most used action sets with XP/tick.
// The refusal reason of attachOwnKillLootGuard (loot/own-kill.ts).
const GUARD_REFUSED = 'own_kill_loot_guard';

export function recordInputs(s: { tick(): number; onTick(cb: () => void): () => void; sdk: { getState(): any } }) {
    const sent: string[] = [];
    const note = (type: unknown) => { if (typeof type === 'string' && type !== 'wait') sent.push(type); };
    const sess = s as any, sdk = s.sdk as any;
    let directWrapper: ((a: { type: string }) => unknown) | undefined;
    const origDirect = sess.direct;
    if (typeof origDirect === 'function') {
        const bound = origDirect.bind(sess);
        directWrapper = (a: { type: string }) => {
            note(a?.type);
            const at = s.tick();
            const r = bound(a);
            const drop = (v: unknown) => {
                if ((v as { reason?: unknown } | null)?.reason !== GUARD_REFUSED || s.tick() !== at) return;
                const i = sent.lastIndexOf(a?.type);
                if (i >= 0) sent.splice(i, 1);
            };
            if (r && typeof (r as Promise<unknown>).then === 'function') (r as Promise<unknown>).then(drop, () => {});
            else drop(r);
            return r;
        };
        sess.direct = directWrapper;
    }
    let sendWrapper: ((msg: { type: string; action?: { type: string } }) => unknown) | undefined;
    const origSend = sdk.send;
    if (typeof origSend === 'function') {
        const bound = origSend.bind(sdk);
        sendWrapper = (msg: { type: string; action?: { type: string } }) => { if (msg?.type === 'sdk_action') note(msg.action?.type); return bound(msg); };
        sdk.send = sendWrapper;
    }
    const xpNow = () => {
        const skills = s.sdk.getState()?.skills;
        if (!skills) return 0;
        let total = 0;
        for (let i = 0; i < skills.length; i++) total += skills[i]?.experience ?? 0;
        return total;
    };
    let lastXp = xpNow();
    let pendingEntry: { n: number; xp: number } | undefined;
    let noneEntry: { n: number; xp: number } | undefined;
    const stripBuf = new Uint8Array(300);
    let stripPos = 0;
    let stripLen = 0;
    const combos = new Map<string, { n: number; xp: number }>();
    const off = s.onTick(() => {
        const xp = xpNow();
        if (pendingEntry) {
            const gain = xp - lastXp;
            if (gain > 0) pendingEntry.xp += gain;
        }
        lastXp = xp;
        const sentLen = sent.length;
        stripBuf[stripPos] = 48 + (sentLen > 9 ? 9 : sentLen);
        stripPos = stripPos === 299 ? 0 : stripPos + 1;
        if (stripLen < 300) stripLen++;
        // The action set sent during the tick that just ended; its XP shows up on the next tick.
        if (sentLen === 0) {
            if (!noneEntry) {
                noneEntry = combos.get('none');
                if (!noneEntry) { noneEntry = { n: 0, xp: 0 }; combos.set('none', noneEntry); }
            }
            noneEntry.n++;
            pendingEntry = noneEntry;
            return;
        }
        let key: string;
        if (sentLen === 1) key = sent[0]!;
        else if (sentLen === 2) key = sent[0] === sent[1] ? sent[0]! : sent[0]! < sent[1]! ? `${sent[0]}+${sent[1]}` : `${sent[1]}+${sent[0]}`;
        else key = [...new Set(sent)].sort().join('+');
        let c = combos.get(key);
        if (!c) { c = { n: 0, xp: 0 }; combos.set(key, c); }
        c.n++;
        pendingEntry = c;
        sent.length = 0;
    });
    const formatStrip = (): string => {
        if (stripLen === 0) return '';
        if (stripLen < 300) return String.fromCharCode(...stripBuf.subarray(0, stripLen));
        return String.fromCharCode(...stripBuf.subarray(stripPos), ...stripBuf.subarray(0, stripPos));
    };
    return {
        summary: () => ({
            strip: formatStrip(),
            combos: [...combos].sort((a, b) => b[1].n - a[1].n).slice(0, 10).map(([k, v]) => ({ k, n: v.n, xp: v.xp })),
        }),
        stop: () => {
            off();
            if (directWrapper && sess.direct === directWrapper) sess.direct = origDirect;
            if (sendWrapper && sdk.send === sendWrapper) sdk.send = origSend;
        },
    };
}

export function startStatus(s: { name: string; client?: unknown; sdk: { getState(): any }; onTick(cb: () => void): () => void; tick(): number; bankObservation?(): BankObservation | null; progression?:{decision():any;method?():string|null;binding?():{boundMethod:string|null;source:string|null;consumer:unknown}} }, server: string, ledgerCounts?: () => Record<string, number>, timeline?: () => string, opts: { dir?: string; lifecycleRoot?: string; tickStats?: () => LedgerLiveSnapshot | null; env?: Readonly<Record<string, string | undefined>> } = {}) {
    captureMilestones();
    const key = s.name.toLowerCase(), lines = emptyLines(perBot.get(key)?.attributed ?? false);
    lines.tick = () => s.tick();
    perBot.set(key, lines);
    const statusDir = opts.dir ?? statusDirForServer(server);
    mkdirSync(statusDir, { recursive: true });
    const file = join(statusDir, `${s.name}.json`);
    let bank: { id: number; baseId: number; name: string; count: number }[] | null = null;
    let bankAt: number | null = null;
    const started = Date.now();
    let quests: QuestFlag[] | null = null;
    let questsAt: number | null = null;
    let questDefsCached: readonly { id: number; name: string }[] | undefined;
    let lastQuestClient: unknown = null;
    let lastQuestColours: (number | undefined)[] | null = null;
    let lastQuestAnyKnown = false;
    const observeQuests = () => {
        const client = (s as any).client;
        if (client?.ingame !== true || typeof client.ifType !== 'function') return;
        const defs = (questDefsCached ??= questDefinitions());
        if (lastQuestClient === client && lastQuestColours !== null && lastQuestColours.length === defs.length) {
            let same = true;
            try {
                for (let i = 0; i < defs.length; i++) {
                    if (client.ifType(defs[i]!.id)?.colour !== lastQuestColours[i]) { same = false; break; }
                }
            } catch {
                return;
            }
            if (same) {
                if (lastQuestAnyKnown && quests) questsAt = Date.now();
                return;
            }
        }
        const observed = questFlags(client, defs);
        if (!observed) return;
        const colours = lastQuestColours ?? new Array<number | undefined>(defs.length);
        try {
            for (let i = 0; i < defs.length; i++) colours[i] = client.ifType(defs[i]!.id)?.colour;
            lastQuestColours = colours;
            lastQuestClient = client;
        } catch {
            lastQuestColours = null;
            lastQuestClient = null;
        }
        const anyKnown = observed.some(q => q.state !== 'unknown');
        lastQuestAnyKnown = anyKnown;
        if (anyKnown) {
            quests = observed; questsAt = Date.now();
        }
    };
    // Keep the last observation across logins, with its original age. Load only
    // bank/journal data from this account and server, never prior activity.
    try {
        const prior = JSON.parse(readFileSync(file, 'utf8'));
        const at = Object.hasOwn(prior, 'questsAt') ? prior.questsAt : prior.at;
        const definitions = new Map(questDefinitions().map(q => [q.id, q.name]));
        if (typeof prior.name === 'string' && prior.name.toLowerCase() === s.name.toLowerCase() && prior.server === server
            && Number.isFinite(at) && at > 0 && at <= started
            && Number.isFinite(prior.at) && prior.at >= at && prior.at <= started
            && Array.isArray(prior.quests) && prior.quests.length > 0
            && prior.quests.every((q: any) => q && definitions.get(q.id) === q.name
                && ['not started','started','complete','unknown'].includes(q.state))
            && new Set(prior.quests.map((q: any) => q.id)).size === prior.quests.length
            && prior.quests.some((q: any) => q.state !== 'unknown')) {
            quests = prior.quests; questsAt = at;
        }
        const validId = (id: unknown) => Number.isSafeInteger(id) && (id as number) >= 0;
        if (typeof prior.name === 'string' && prior.name.toLowerCase() === s.name.toLowerCase() && prior.server === server
            && Number.isFinite(prior.bankAt) && prior.bankAt > 0 && prior.bankAt <= started
            && Number.isFinite(prior.at) && prior.at >= prior.bankAt && prior.at <= started
            && Array.isArray(prior.bank) && prior.bank.every((i: any) => i && validId(i.id)
                && (i.baseId === undefined || validId(i.baseId)) && typeof i.name === 'string' && i.name.trim().length > 0
                && Number.isSafeInteger(i.count) && i.count > 0)) {
            bank = prior.bank.map((i: any) => ({ id:i.id, baseId:i.baseId ?? baseId(i.id), name:i.name, count:i.count }));
            bankAt = prior.bankAt;
        }
    } catch { /* missing or invalid prior observation remains unknown */ }
    const inputs = recordInputs(s);
    let observedEquipment: string | null = null;
    let lastEquipRows: { slot: number; id: number; baseId: number; name: string; count: number }[] | null = null;
    let lastEquipValid = false;
    let confirmedLogoutAttemptId: string | null = null;
    const sameRawEquipment = (prev: readonly { slot: number; id: number; name: string; count: number }[] | null, raw: unknown): boolean => {
        if (!prev || !Array.isArray(raw) || prev.length !== raw.length) return false;
        for (let k = 0; k < prev.length; k++) {
            const a = prev[k]!, b = raw[k];
            if (!b || a.slot !== b.slot || a.id !== b.id || a.count !== b.count || a.name !== b.name) return false;
        }
        return true;
    };
    const trackInGameEquipment = (raw: unknown) => {
        const current = !!s.client && typeof s.client === 'object' && equipmentObserved(s.client);
        const inGame = (s.client as { ingame?: unknown } | undefined)?.ingame;
        if (inGame !== true) return;
        if (!current) {
            lastEquipRows = null;
            lastEquipValid = false;
            observedEquipment = null;
            return;
        }
        if (lastEquipValid && sameRawEquipment(lastEquipRows, raw)) return;
        lastEquipRows = equipmentStatus(raw);
        lastEquipValid = lastEquipRows !== null;
        observedEquipment = null;
    };
    const savedEquipmentReady = (raw: unknown) => {
        const rows = equipmentStatus(raw), current = !!s.client && typeof s.client === 'object' && equipmentObserved(s.client);
        const inGame = (s.client as {ingame?:unknown}|undefined)?.ingame;
        if (inGame === true) {
            lastEquipRows = rows;
            lastEquipValid = current && rows !== null;
            observedEquipment = lastEquipValid ? JSON.stringify(rows) : null;
            return lastEquipValid;
        }
        if (current) return rows !== null;
        if (observedEquipment === null && lastEquipValid && lastEquipRows !== null) {
            observedEquipment = JSON.stringify(lastEquipRows);
        }
        // Logout clears live container readiness. Retain only this session's actual matching saved kit.
        if (inGame !== false || observedEquipment === null || rows === null || JSON.stringify(rows) !== observedEquipment) return false;
        const attemptId = (s as { lifecycle?: { attemptId?: unknown } }).lifecycle?.attemptId;
        if (typeof attemptId !== 'string' || !attemptId) return false;
        if (confirmedLogoutAttemptId === attemptId) return true;
        const proof = readLogoutProof(s.name, server, { root: opts.lifecycleRoot ?? resolveLifecycleRoot(s.name, server) });
        if (proof.state === 'confirmed' && proof.attemptId === attemptId) {
            confirmedLogoutAttemptId = attemptId;
            return true;
        }
        return false;
    };
    let lastBankGeneration = 0;
    let lastWrittenBankGeneration = 0;
    const observeBank = () => {
        const observed = s.bankObservation?.();
        // An open modal with [] is not proof of an empty bank. Only a completed
        // bank inventory update advances this snapshot, including a real empty one.
        if (observed && observed.generation > lastBankGeneration) {
            bank = observed.items.map(i => ({ id:i.id, baseId:baseId(i.id), name:i.name, count:i.count }));
            bankAt = observed.at;
            lastBankGeneration = observed.generation;
        }
    };
    const hostedEnv = opts.env;
    const readEnv = (k: string): string | undefined => hostedEnv?.[k] ?? process.env[k];
    const localServer = isLocalServer(server);
    const hostRegistry = (globalThis as { __rsBotHost?: unknown }).__rsBotHost;
    const hostedPool = (hostRegistry instanceof Map ? hostRegistry.size > 0 : Boolean(hostRegistry))
        || process.env.RS_HOST_POOL === '1' || process.env.HOST_POOL === '1';
    const asyncWriter: CoalescedAtomicWriter | null = !localServer || hostedPool ? createCoalescedAtomicWriter(file) : null;
    const buildPayload = (): string | null => {
        // A late callback or repeated stop from an earlier login cannot replace this account's current row.
        if (perBot.get(key) !== lines) return null;
        const st = s.sdk.getState();
        observeBank();
        observeQuests();
        const p = st?.player;
        const hp = (st?.skills ?? []).find((k: any) => k.name === 'Hitpoints');
        const envNow = hostedEnv ?? process.env;
        const doc = {
            name: s.name, server, role: roleOf(s.name, envNow), goal: readEnv('BOT_GOAL') ?? process.argv[1]?.split(/[\\/]/).pop() ?? '',
            phase: lines.line, result: partRuns.has(key) ? '' : lines.result, at: Date.now(), started, tick: s.tick(), workRevision: readEnv('WORKER_RELEASE') ?? null, workEntry: readEnv('WORKER_ENTRY') || null,
            coordinatorRunId: readEnv('FLEET_RUN_ID') ?? readEnv('COORDINATOR_RUN_ID') ?? null,
            // The producer's lifecycle attempt for this exact session (session-lifecycle.ts); null when absent.
            sessionAttemptId: (s as { lifecycle?: { attemptId?: unknown } }).lifecycle?.attemptId ?? null,
            // The end reason when the connection of this session was lost with no stop and no finished work
            // (session-lifecycle.ts cutReason). A result next to it is the result of a cut session.
            sessionCut: (s as { lifecycle?: { cut?: string | null } }).lifecycle?.cut ?? null,
            pos: p ? { x: p.worldX, z: p.worldZ, level: p.level } : null,
            hp: hp ? { now: hp.level, max: hp.baseLevel } : null,
            // Run energy in percent, as the game's Run orb shows it.
            runEnergy: p ? p.runEnergy : null,
            combat: p?.combatLevel ?? null,
            // Progress uses base level; stat() route gates use the independently
            // observed current value (including drains/boosts), never a guess.
            skills: (st?.skills ?? []).map((k: any) => ({ name: k.name, level: k.baseLevel, currentLevel:k.level, xp: k.experience })),
            guildFacts: guildActorFacts(s.client, st),
            doorStates: s.client && typeof s.client === 'object' && (s.client as {ingame?:unknown}).ingame !== true ? {} : observedDoorStates(st),
            inventory: (st?.inventory ?? []).map((i: any) => ({ id:i.id,baseId:baseId(i.id),name: i.name, count: i.count,
                ...(Number.isSafeInteger(i.slot)&&i.slot>=0&&i.slot<28?{slot:i.slot}:{}) })),
            // What this account sees on the floor, its own private drops too, as [x, z, level, id, count]: the
            // dashboard's 3D view draws them, because the world feed never sends a private obj.
            ground: groundStatus(st?.groundItems, p?.level),
            equipment: equipmentStatus(st?.equipment),
            equipmentObserved: savedEquipmentReady(st?.equipment),
            // Passive journal observations only. Older running sessions remain untouched.
            quests, questsAt,
            bank, bankAt, ledger: ledgerCounts?.() ?? null,
            // Rolling tick efficiency and standing-still streak telemetry for live monitoring.
            tickStats: opts.tickStats?.() ?? null,
            // Last 300 ticks: x XP, v observed inventory change (not net output), m move, a anim, d dialog, s stun, i idle.
            timeline: timeline?.() ?? '',
            // Inputs sent per tick (last 300 ticks, one digit each) and the top action sets with the XP they gained.
            inputs: inputs.summary(),
            // Every key=value counter from the last RESULT line (shopTicks, walkTicks, stuns, eaten, ...).
            counters: lines.counters,
            // A wait the script declared (planned-wait.ts): the live stall guard does not count its idle ticks.
            plannedWait: lines.wait,
            progression:(()=>{const d=s.progression?.decision(),executing=s.progression?.method?.(),binding=s.progression?.binding?.();return d?{...binding,state:d.state,selected:d.selected,executing:executing??null,expectedTicks:d.expectedTicks,basis:d.basis,reason:d.reason,followUps:d.followUps,stateFingerprint:d.stateFingerprint}:executing?{...binding,executing}:null;})(),
            progressionCrowding:st?.nearbyPlayers?.length??0,
            progressionContext:{style:st?.combatStyle??null,prayers:st?.prayers?.activePrayers??null},
            env: { target: readEnv('TARGET') ?? null, cap: readEnv('CAP') ?? null },
        };
        return JSON.stringify(doc);
    };
    /** Writes the row. Returns it when it did not reach the disk. */
    const write = (sync = false, final = false): string | null => {
        const payload = buildPayload();
        if (payload === null) return null;
        const writtenBankGen = lastBankGeneration;
        // Live periodic heartbeats coalesce asynchronously without blocking the pool event loop on Atomics.wait.
        // Final shutdown writes flush synchronously so peers and live acceptance always see durable status rows.
        try {
            if (asyncWriter && !final) asyncWriter.schedule(payload);
            else if (asyncWriter) asyncWriter.flushSync(payload, 4);
            else writeAtomicFile(file, payload, { maxRetries: sync ? 4 : 0 });
            lastWrittenBankGeneration = writtenBankGen;
        } catch { return payload; }
        return null;
    };
    observeQuests();
    // Initial row is written synchronously so release peers observe the session immediately; fall back to async if locked.
    try {
        const initial = buildPayload();
        if (initial !== null) {
            const writtenBankGen = lastBankGeneration;
            try {
                writeAtomicFile(file, initial, { maxRetries: asyncWriter ? 0 : 1 });
                lastWrittenBankGeneration = writtenBankGen;
            } catch {
                if (asyncWriter) {
                    asyncWriter.schedule(initial);
                    lastWrittenBankGeneration = writtenBankGen;
                }
            }
        }
    } catch { /* the dashboard is optional */ }
    // A bank visit can finish between periodic writes or in the same wall-clock ms as openBank.
    // Capture and flush any unwritten bank generation before closing the modal clears bankObservation().
    const bot = (s as any).bot;
    const restoredBotMethods: Array<() => void> = [];
    for (const method of ['closeBank', 'closeInterface']) if (typeof bot?.[method] === 'function') {
        const original = bot[method], bound = original.bind(bot);
        const wrapped = (...args: unknown[]) => {
            observeBank();
            if (lastBankGeneration !== lastWrittenBankGeneration) write(true);
            return bound(...args);
        };
        bot[method] = wrapped;
        restoredBotMethods.push(() => { if (bot[method] === wrapped) bot[method] = original; });
    }
    let hpSkillIdx = -1;
    const readHpLevel = (skills: readonly any[] | undefined): number | undefined => {
        if (!skills) return undefined;
        if (hpSkillIdx >= 0 && skills[hpSkillIdx]?.name === 'Hitpoints') return skills[hpSkillIdx].level as number | undefined;
        for (let i = 0; i < skills.length; i++) {
            if (skills[i]?.name === 'Hitpoints') { hpSkillIdx = i; return skills[i].level as number | undefined; }
        }
        return undefined;
    };
    let n = 0;
    let lastWrittenPhase = lines.line;
    let lastWrittenResult = lines.result;
    let lastWrittenWait = lines.wait;
    let lastWrittenHp = readHpLevel(s.sdk.getState()?.skills);
    // A lockstep practice world runs ticks as fast as its bots answer, and no dashboard follows a bench account tick
    // by tick: bank changes, login, logout, and the wall-clock heartbeat still write immediately, while periodic tick
    // writes run every 1,000 ticks (~2 s) instead of blocking on synchronous file renames every 100 ticks (~200 ms).
    // Live sessions write every 12 ticks (or sooner on phase, result, bank, or HP drop) via the non-blocking async writer.
    const every = process.env.SIM_LOCKSTEP === '1' ? 1000 : localServer ? 5 : 12;
    const questEvery = Math.min(every, 20);
    const off = s.onTick(() => {
        observeBank();
        const st = s.sdk.getState();
        trackInGameEquipment(st?.equipment);
        if (++n % questEvery === 0 || !quests) observeQuests();
        const bankChanged = lastBankGeneration !== lastWrittenBankGeneration;
        const hpNow = localServer ? undefined : readHpLevel(st?.skills);
        const delta = bankChanged || (!localServer && (
            lines.line !== lastWrittenPhase
            || lines.result !== lastWrittenResult
            || lines.wait !== lastWrittenWait
            || (hpNow !== undefined && lastWrittenHp !== undefined && hpNow < lastWrittenHp)
        ));
        if (n % every === 0 || delta) {
            lastWrittenPhase = lines.line;
            lastWrittenResult = lines.result;
            lastWrittenWait = lines.wait;
            if (!localServer) lastWrittenHp = hpNow;
            write(bankChanged);
        }
    });
    // The row is also written on the clock, for the session's whole life: a session whose tick stream has frozen (a
    // hung quest script, a stalled client) otherwise stops refreshing `at`, and the release gate (worker-release.ts
    // assertCompatibleWorkers) then reads an unfinished row older than 30 s as an unknown peer and refuses every other
    // login on the side. The row's `tick` still shows the stall.
    const beat = setInterval(() => write(false), statusHeartbeatMs());
    (beat as { unref?(): void }).unref?.();
    // A main loop that blocks stops this heartbeat as well: the watchdog thread (loop-watchdog.ts) marks the row as
    // stalled and ends the process after LOOP_STALL_MS.
    if (!localServer) ensureLiveProcessPriority();
    if (!isLoopWatchdogRunning()) {
        startLoopWatchdog(localServer ? {} : { onLag: createLiveLagSink({ server }) });
        startedWatchdogByStatus = isLoopWatchdogRunning();
    }
    const unwatch = watchStatusFile(file);
    let endRow = ownStatusFile(file, buildPayload);
    activeLines.add(lines);
    return {
        drain: () => asyncWriter?.drain() ?? Promise.resolve(),
        observe: () => {
            observeBank();
            observeQuests();
        },
        bankView: (): { id: number; count: number }[] | null => {
            observeBank();
            return bank ? bank.map(i => ({ id: i.id, count: i.count })) : null;
        },
        bankNamedView: (): { id: number; name: string; count: number }[] | null => {
            observeBank();
            return bank ? bank.map(i => ({ id: i.id, name: i.name, count: i.count })) : null;
        },
        stop: () => {
            clearInterval(beat);
            unwatch();
            const unwritten = write(true, true);
            endRow();
            // The last row did not reach the disk: a reader writes it first, unless another session has written a newer one.
            if (unwritten !== null) endRow = ownStatusFile(file, () => {
                try { if (JSON.parse(readFileSync(file, 'utf8')).at >= JSON.parse(unwritten).at) { endRow(); return null; } } catch { /* no row on the disk */ }
                try { writeAtomicFile(file, unwritten, { maxRetries: 1 }); endRow(); } catch { /* the next reader tries again */ }
                return unwritten;
            });
            off();
            inputs.stop();
            for (const restore of restoredBotMethods) restore();
            activeLines.delete(lines);
            if (activeLines.size === 0 && startedWatchdogByStatus) {
                startedWatchdogByStatus = false;
                stopLoopWatchdog();
            }
        },
    };
}
let startedWatchdogByStatus = false;
export const GROUND_STATUS_MAX = 50;
// The SDK lists the ground items of the player's own level, nearest first.
export function groundStatus(items: unknown, level: unknown): [number, number, number, number, number][] {
    if (!Array.isArray(items) || !Number.isInteger(level)) return [];
    const out: [number, number, number, number, number][] = [];
    for (let k = 0; k < items.length; k++) {
        if (out.length >= GROUND_STATUS_MAX) break;
        const i = items[k] as any;
        if (!i) continue;
        const x = i.x, z = i.z, id = i.id, count = i.count;
        if (Number.isSafeInteger(x) && Number.isSafeInteger(z) && Number.isSafeInteger(id) && id >= 0 && Number.isSafeInteger(count) && count >= 1) {
            out.push([x, z, level as number, id, count]);
        }
    }
    return out;
}
export const statusHeartbeatMs =() => Math.max(20, Number(process.env.STATUS_HEARTBEAT_MS ?? 5_000));
