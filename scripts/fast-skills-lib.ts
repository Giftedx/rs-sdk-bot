// Shared fresh-clock specialist utilities, unnoted supply manifests, tutorial skip, and burst-trade helpers.
import type { Session } from '../packages/core/src/inprocess';
import { ClientProt } from '../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { accountOf, finish, getWorld, openBot } from '../packages/core/src/bot';
import { levelForXp, xpForLevel } from '../packages/planner/src/curve';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { goTo, sessionWalker, walkPath } from '../packages/core/src/walk';
import { onStarterIsland } from '../packages/workers/src/logistics/walk-helpers';
import {
    assertCatalogItems,
    clearBlockingModal,
    countItem,
    dropItemsFast,
    GAMES_NECKLACE_IDS,
    GLORY_IDS,
    loadSpecialistItemCatalog as loadItemCatalog,
    LUMBRIDGE_COURTYARD,
    navigateWorld,
    nearTile,
    playerPos,
    restockAtBank,
    rubJewelryTeleport,
    type SupplyEntry,
    TRADE_CONFIRM_ACCEPT,
    TRADE_MAIN_ACCEPT,
    TRADE_OFFER_INV,
} from '../packages/workers/src/shared/specialist-common';

export const ITEM_IDS = {
 chisel: 1755,
 uncut_opal: 1625,
 uncut_jade: 1627,
 uncut_red_topaz: 1629,
 uncut_sapphire: 1623,
 uncut_emerald: 1621,
 uncut_ruby: 1619,
 uncut_diamond: 1617,
 uncut_dragonstone: 1631,
 opal: 1609,
 jade: 1611,
 red_topaz: 1613,
 sapphire: 1607,
 emerald: 1605,
 ruby: 1603,
 diamond: 1601,
 dragonstone: 1615,
 necklace_of_minigames_8: 3853,
 raw_beef: 2132,
 raw_rat_meat: 2134,
 raw_bear_meat: 2136,
 raw_chicken: 2138,
 guamvial: 91,
 marrentillvial: 93,
 tarrominvial: 95,
 harralandervial: 97,
 ranarrvial: 99,
 iritvial: 101,
 avantoevial: 103,
 kwuarmvial: 105,
 cadantinevial: 107,
 dwarfweedvial: 109,
 torstolvial: 111,
 lantadymevial: 2483,
 toadflaxvial: 3002,
 snapdragonvial: 3004,
 eye_of_newt: 221,
 red_spiders_eggs: 223,
 limpwurt_root: 225,
 snape_grass: 231,
 unicorn_horn_dust: 235,
 white_berries: 239,
 dragon_scale_dust: 241,
 wine_of_zamorak: 245,
 jangerberries: 247,
 chocolate_dust: 1975,
 toads_legs: 2152,
 mortmyremushroom: 2970,
 cactus_potato: 3138,
 zamorak_brew_3: 189,
 dragon_bones: 536,
 hammer: 2347,
 bronze_bar: 2349,
 iron_bar: 2351,
 steel_bar: 2353,
 mithril_bar: 2359,
 adamantite_bar: 2361,
 blankrune: 1436,
 air_talisman: 1438,
 body_talisman: 1446,
 bodyrune: 559,
 airrune: 556,
 waterrune: 555,
 earthrune: 557,
 firerune: 554,
 mindrune: 558,
 cosmicrune: 564,
 lawrune: 563,
 bloodrune: 565,
 staff_of_fire: 1387,
 knife: 946,
 amulet_of_glory_4: 1712,
 amulet_of_magic: 1727,
 boots_wizard: 2579,
 sapphire_ring: 1637,
 emerald_ring: 1639,
 ruby_ring: 1641,
 diamond_ring: 1643,
 dragonstone_ring: 1645,
 ring_of_recoil: 2550,
 ring_of_dueling_8: 2552,
 ring_of_forging: 2568,
 ring_of_life: 2570,
 ring_of_wealth: 2572,
 prayer_potion_4: 2434,
 magic_potion_4: 3040,
 wizards_mind_bomb: 1907,
 super_energy_4: 3016,
 shark: 385,
} as const;

export {
    assertCatalogItems,
    GAMES_NECKLACE_IDS,
    GLORY_IDS,
    loadItemCatalog,
    LUMBRIDGE_COURTYARD,
    type SupplyEntry,
    TRADE_CONFIRM_ACCEPT,
    TRADE_MAIN_ACCEPT,
    TRADE_OFFER_INV,
};

export interface SpecialistArgs {
 account: string;
 cap: number;
 target: number;
 helpers: string[];
 env: Record<string, string | undefined>;
}

export function parseSpecialistArgs(
 argv: readonly string[] = process.argv.slice(2),
 env: Record<string, string | undefined> = process.env,
 defaults: { cap: number; target?: number; defaultHelpers?: number } = { cap: 2000 },
): SpecialistArgs {
 const settings = { ...env };
 const positional: string[] = [];
 for (const token of argv) {
  const m = token.match(/^([A-Z][A-Z0-9_]*)=([\s\S]*)$/);
  if (m) settings[m[1]!] = m[2]!;
  else positional.push(token);
 }
 const account = positional[0] ?? '';
 if (!account) throw Error('specialist account required');
 const cap = Number(settings.CAP ?? positional[1] ?? defaults.cap);
 const target = Number(settings.TARGET ?? settings.TARGET_LEVEL ?? defaults.target ?? 99);
 if (!Number.isSafeInteger(cap) || cap < 1) throw Error(`invalid CAP: ${settings.CAP ?? positional[1]}`);
 if (!Number.isSafeInteger(target) || target < 1 || target > 99) throw Error(`invalid TARGET: ${settings.TARGET}`);
 const helperRaw = settings.HELPERS ?? settings.COMPANIONS ?? '';
 const parsedHelpers = helperRaw
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);
 const suffixes = 'bcdefghijklmnopqrstuvwxyz0123456789';
 const helpers = parsedHelpers.length
  ? parsedHelpers
  : Array.from({ length: defaults.defaultHelpers ?? 0 }, (_, i) => `${account}${suffixes[i]!}`);
 return { account, cap, target, helpers, env: settings };
}

export { countItem, nearTile, playerPos };

export function skillLevel(s: Session, skill: string): number {
 return s.sdk.getSkill(skill)?.baseLevel ?? levelForXp(s.sdk.getSkillXp(skill) ?? 0);
}

export function skillXp(s: Session, skill: string): number {
 return s.sdk.getSkillXp(skill) ?? 0;
}

// Opens companion helpers before the specialist so helper packets decode first in each game tick and
// the specialist's fresh clock begins only when all companions are already logged into the world.
// Companion guards (onStop/onSessionEnd) are suppressed so helper idle clocks never terminate long runs,
// and finish() alone performs settlement + logout so watchUnexpectedEnd never aborts LEDGER reporting.
export async function withSpecialistFleet<T>(
 specName: string,
 helperNames: readonly string[],
 fn: (spec: Session, helpers: Session[]) => Promise<{ ok: boolean; detail: string; value?: T }>,
 log: (line: string) => void = console.log,
): Promise<never> {
 await getWorld();
 const helpers: Session[] = [];
 let spec: Session | null = null;
 let ok = false;
 let detail = 'uninitialized';
 try {
  for (const name of helperNames) {
   helpers.push(
    await openBot(name, {
     log,
     onStop: async () => {},
     onSessionEnd: async () => {},
    }),
   );
  }
  spec = await openBot(specName, { log });
  const res = await fn(spec, helpers);
  ok = res.ok;
  detail = res.detail;
 } catch (error) {
  ok = false;
  detail = error instanceof Error ? error.message : String(error);
  log(`SPECIALIST_ERROR ${detail}`);
 } finally {
  const sessions = spec ? [...helpers, spec] : helpers;
  await finish(sessions, ok, detail);
 }
 throw Error('unreachable finish');
}

export function logPhase(s: Session, startTick: number, label: string, log: (line: string) => void = console.log): void {
 const p = playerPos(s);
 log(`PHASE ${label} tick=${s.tick() - startTick} pos=${p ? `${p.worldX},${p.worldZ},${p.level}` : '?'}`);
}

const PLAYER_KIT_MODAL = 3559;
const SKIP_TUTORIAL_YES_COMPONENT = 2461; // multi2:com_1 ("Yes please.", runescape_guide.rs2:13)
const SKIP_TUTORIAL_PROMPT_RE = /skip the tutorial/i;
const SKIP_TUTORIAL_YES_RE = /yes please/i;
const CONTINUE_DIALOG_RE = /click here to continue/i;
const SKIP_TUTORIAL_BURST_SETTLE_TICKS = 4;

type TutorialBurstClient = {
 chatModalId?: number;
 resumedPauseButton?: boolean;
 dialogInputOpen?: boolean;
 getDialogText?: () => string[];
 writeOpcode?: (opcode: number) => void;
 out?: { p2?: (value: number) => void };
 flush?: () => void;
};

function isOffTutorialIsland(p: { worldX: number; worldZ: number } | null | undefined): boolean {
 return !!p && !onStarterIsland(p);
}

export function currentDialogText(client: TutorialBurstClient | undefined, st: any): string {
 if (typeof client?.getDialogText === 'function') {
  const lines = client.getDialogText();
  if (Array.isArray(lines)) return lines.join(' ');
 }
 if (typeof st?.dialog?.text === 'string' && st.dialog.text) return st.dialog.text;
 const recent: readonly any[] = st?.recentDialogs ?? [];
 const modalId = typeof client?.chatModalId === 'number' ? client.chatModalId : undefined;
 let newest: any = null;
 for (const entry of recent) {
  if (!entry) continue;
  if (modalId !== undefined && typeof entry.interfaceId === 'number' && entry.interfaceId !== modalId) continue;
  if (!newest || (typeof entry.tick === 'number' && typeof newest.tick === 'number' && entry.tick > newest.tick)) {
   newest = entry;
  }
 }
 return Array.isArray(newest?.text) ? newest.text.join(' ') : '';
}

function tryBurstSkipTutorialDialog(
 client: TutorialBurstClient | undefined,
 st: any,
 d: { options?: readonly { text?: string; buttonType?: number }[] },
 alreadySent: boolean,
): boolean {
 if (alreadySent) return false;
 if (!client || typeof client.writeOpcode !== 'function' || typeof client.out?.p2 !== 'function') return false;
 if (typeof client.chatModalId !== 'number' || client.chatModalId === -1 || client.resumedPauseButton || client.dialogInputOpen) return false;
 const opts = d.options ?? [];
 if (!opts.every(o => CONTINUE_DIALOG_RE.test(o.text ?? '') && o.buttonType !== 1)) return false;
 if (!SKIP_TUTORIAL_PROMPT_RE.test(currentDialogText(client, st))) return false;
 client.writeOpcode(ClientProt.RESUME_PAUSEBUTTON);
 client.out.p2(client.chatModalId);
 client.writeOpcode(ClientProt.IF_BUTTON);
 client.out.p2(SKIP_TUTORIAL_YES_COMPONENT);
 client.resumedPauseButton = true;
 client.flush?.();
 return true;
}

// Pipelines character design acceptance with RuneScape Guide talk on tick 1 (tutorial.rs2:133-141 queues
// tutorial_designed_character at delay 0, which World.ts:897 runs before processInteraction at World.ts:913),
// then bursts RESUME_PAUSEBUTTON + IF_BUTTON(2461) on tick 2 when the skip prompt matches.
export async function skipTutorialFast(s: Session, deadlineTick: number): Promise<void> {
 const ready = await waitUntil(s, () => !!playerPos(s), { timeoutTicks: 20 });
 if (!ready) throw Error('tutorial start player state unobserved');
 let skipBurstSent = false;
 let skipBurstTick: number | null = null;
 while (s.tick() < deadlineTick) {
  const st = s.sdk.getState();
  const p = st?.player;
  if (!p) break;
  if (isOffTutorialIsland(p)) return;
  if (st.modalOpen && st.modalInterface === PLAYER_KIT_MODAL) {
   await s.direct({ type: 'acceptCharacterDesign', reason: 'SDK' });
   const guide = s.sdk.findNearbyNpc(/^runescape guide$/i);
   if (guide) {
    await s.direct({ type: 'interactNpc', npcIndex: guide.index, optionIndex: 1, reason: 'SDK' });
   }
   await waitTicks(s, 1);
   continue;
  }
  const d = st.dialog;
  if (d?.isOpen) {
   const client = (s as { client?: TutorialBurstClient }).client;
   if (d.isWaiting) {
    if (skipBurstTick !== null && s.tick() - skipBurstTick >= SKIP_TUTORIAL_BURST_SETTLE_TICKS) {
     if (client && typeof client.resumedPauseButton === 'boolean') client.resumedPauseButton = false;
     skipBurstTick = null;
    } else {
     await waitTicks(s, 1);
     continue;
    }
   }
   const yes = d.options.find((o: any) => SKIP_TUTORIAL_YES_RE.test(o.text));
   if (yes) {
    await s.direct({ type: 'clickDialogOption', optionIndex: yes.index, reason: 'SDK' });
   } else if (tryBurstSkipTutorialDialog(client, st, d, skipBurstSent)) {
    skipBurstSent = true;
    skipBurstTick = s.tick();
   } else {
    const cont = d.options[0]?.index ?? 0;
    await s.direct({ type: 'clickDialogOption', optionIndex: cont, reason: 'SDK' });
   }
   await waitTicks(s, 1);
   continue;
  }
  const guide = s.sdk.findNearbyNpc(/^runescape guide$/i);
  if (guide) {
   await s.direct({ type: 'interactNpc', npcIndex: guide.index, optionIndex: 1, reason: 'SDK' });
  }
  await waitTicks(s, 1);
 }
 if (isOffTutorialIsland(playerPos(s))) return;
 throw Error('tutorial skip exceeded cap');
}

export { clearBlockingModal, dropItemsFast };

export function findLocBy(s: Session, pred: (loc: ReturnType<Session['sdk']['getNearbyLocs']>[number]) => boolean) {
 return s.sdk.getNearbyLocs().filter(pred).sort((a, b) => a.distance - b.distance)[0] ?? null;
}

export function findNpcBy(s: Session, pred: (npc: ReturnType<Session['sdk']['getNearbyNpcs']>[number]) => boolean) {
 return s.sdk.getNearbyNpcs().filter(pred).sort((a, b) => a.distance - b.distance)[0] ?? null;
}

export async function waitNearPlayer(
 mover: Session,
 target: Session,
 deadlineTick: number,
 canStand?: (pos: NonNullable<ReturnType<typeof playerPos>>) => boolean,
): Promise<void> {
 while (mover.tick() < deadlineTick) {
  const mp = playerPos(mover);
  const tp = playerPos(target);
  if (
   mp &&
   tp &&
   mp.level === tp.level &&
   Math.max(Math.abs(mp.worldX - tp.worldX), Math.abs(mp.worldZ - tp.worldZ)) <= 1 &&
   (!canStand || canStand(mp))
  ) {
   return;
  }
  if (tp) {
   const close = mp && mp.level === tp.level && Math.max(Math.abs(mp.worldX - tp.worldX), Math.abs(mp.worldZ - tp.worldZ)) <= 1;
   const wx = close && canStand ? tp.worldX + 1 : tp.worldX;
   await mover.direct({ type: 'walkTo', x: wx, z: tp.worldZ, running: true, reason: 'SDK' });
  }
  await waitTicks(mover, 1);
 }
 throw Error(`helper ${mover.name} failed to reach ${target.name}`);
}

const CRAFT_DELAY_TICKS = 4;

/** Waits until a trade request counts again after an altar click at `clickTick`. The server crafts one tick after the
 * click and refuses input for 4 ticks. A level window stays open: the next trade request closes it. */
export async function waitCraftDelay(s: Session, clickTick: number): Promise<void> {
 const left = clickTick + 1 + CRAFT_DELAY_TICKS - s.tick();
 if (left > 0) await waitTicks(s, left);
}

export type ClaimGate = { wait(): Promise<void>; release(): void };

export function createClaimGate(): ClaimGate {
 let wake: (() => void) | null = null;
 return {
  wait: () => new Promise<void>(r => { wake = r; }),
  release: () => {
   const fn = wake;
   wake = null;
   fn?.();
  },
 };
}

export interface BurstTradeSpec {
  giveIds?: readonly number[];
  giveCounts?: ReadonlyMap<number, number> | Readonly<Record<number, number>>;
  returnIds?: readonly number[];
  preDropSlots?: readonly number[];
  deadlineTick: number;
  canStand?: (pos: NonNullable<ReturnType<typeof playerPos>>) => boolean;
  allowHelperOnSingleModal?: boolean;
  confirmOverlapOnHelper?: boolean;
  onConfirmSend?: () => Promise<unknown>;
 }

// Executes a 3-to-4-tick trade: closes dialogs + sends requests together, then pipelines offer/accept/confirm within USER_EVENT.limit=5.
export async function burstTradeHost(spec: Session, helper: Session, opts: BurstTradeSpec): Promise<void> {
 const begin = spec.tick();
 const trace: string[] = [];
 await burstTradeInner(spec, helper, opts, trace);
 const elapsed = spec.tick() - begin;
 console.log(`TRADE_TICKS helper=${helper.name} at=${begin} ticks=${elapsed}`);
 if (elapsed > 4) console.log(`TRADE_SLOW helper=${helper.name} at=${begin} ticks=${elapsed} trace=${trace.join(' ; ')}`);
}

export async function burstTradeInner(spec: Session, helper: Session, opts: BurstTradeSpec, trace: string[] = []): Promise<void> {
 await waitNearPlayer(helper, spec, opts.deadlineTick, opts.canStand);
 const helperName = helper.name.toLowerCase();
 const specName = spec.name.toLowerCase();
 const getMsgs = () => spec.sdk.getState()?.gameMessages ?? [];
 const getHMsgs = () => helper.sdk.getState()?.gameMessages ?? [];
 const startObsId = getMsgs().reduce((mx, m) => Math.max(mx, m.observationId ?? 0), 0);
 const startHObsId = getHMsgs().reduce((mx, m) => Math.max(mx, m.observationId ?? 0), 0);
 const startTick = spec.tick();
 const initialHelperGive = new Map((opts.giveIds ?? []).map(id => [id, countItem(helper.sdk.getInventory(), id)]));
 const tradeAccepted = () =>
  getMsgs().some(
   m =>
    /Accepted trade\./i.test(m.text) &&
    (m.observationId !== undefined ? m.observationId > startObsId : m.tick > startTick),
  ) ||
  getHMsgs().some(
   m =>
    /Accepted trade\./i.test(m.text) &&
    (m.observationId !== undefined ? m.observationId > startHObsId : m.tick > startTick),
  );
 const tradeDeclined = () =>
  getMsgs().some(
   m =>
    /(?:declined trade|enough inventory space)/i.test(m.text) &&
    (m.observationId !== undefined ? m.observationId > startObsId : m.tick > startTick),
  );
 const transferredGive = () =>
  !!opts.giveIds?.length && opts.giveIds.some(id => countItem(helper.sdk.getInventory(), id) < (initialHelperGive.get(id) ?? 0));
 let sawConfirm = false;
 let didPreDrop = false;
 let lastOpenReqTick = -10;
 let lastSpecObsId = startObsId;
 let lastHelperObsId = startHObsId;
 let pendingHelperReply = false;
 let pendingSpecReply = false;
 let caughtUp = false;

 while (spec.tick() < opts.deadlineTick) {
  const st = spec.sdk.getTradeState();
  const ht = helper.sdk.getTradeState();

  // The server opens and closes a trade for both players in one tick. If only one client shows it, the other client has
  // not read that tick yet: let it catch up once, or each later step acts on a state that is one tick old.
  if (st.isOpen === ht.isOpen) caughtUp = false;
  else if (!caughtUp) {
   caughtUp = true;
   const behind = sawConfirm === st.isOpen ? spec : helper;
   await waitTicks(behind, 1);
   continue;
  }

  if (!st.isOpen && !ht.isOpen) {
   if (tradeAccepted()) return;
   if (sawConfirm) {
    if (!tradeDeclined() && (!opts.giveIds?.length || transferredGive())) return;
    sawConfirm = false;
    pendingHelperReply = false;
    pendingSpecReply = false;
   }
   let gotBusy = false;
   for (const m of getMsgs()) {
    const id = m.observationId ?? 0;
    if (m.observationId !== undefined ? id <= lastSpecObsId : m.tick <= startTick) continue;
    if (m.observationId !== undefined) lastSpecObsId = Math.max(lastSpecObsId, id);
    if (/(?::tradereq:|wishes to trade with you)/i.test(m.text)) pendingSpecReply = true;
    else if (/is busy at the moment/i.test(m.text)) gotBusy = true;
   }
   for (const m of getHMsgs()) {
    const id = m.observationId ?? 0;
    if (m.observationId !== undefined ? id <= lastHelperObsId : m.tick <= startTick) continue;
    if (m.observationId !== undefined) lastHelperObsId = Math.max(lastHelperObsId, id);
    if (/(?::tradereq:|wishes to trade with you)/i.test(m.text)) pendingHelperReply = true;
    else if (/is busy at the moment/i.test(m.text)) gotBusy = true;
   }
   if (gotBusy) lastOpenReqTick = -10;

   const specDlg = !!spec.sdk.getState()?.dialog?.isOpen;
   const helpDlg = !!helper.sdk.getState()?.dialog?.isOpen;
   const hTarget = spec.sdk.getNearbyPlayers().find(p => p.name.toLowerCase() === helperName);
   const sTarget = helper.sdk.getNearbyPlayers().find(p => p.name.toLowerCase() === specName);
   trace.push(`t${spec.tick()}:closed(sd=${+specDlg},hd=${+helpDlg},pr=${+pendingSpecReply}/${+pendingHelperReply},busy=${+gotBusy},st=${+!!sTarget},ht=${+!!hTarget})`);
   // Wait for spec's queued level-up dialogs before helper initiates trade so engineQueue cannot overwrite trademain.
   const openActs: Promise<unknown>[] = [];
   if (!didPreDrop && opts.preDropSlots?.length) {
    didPreDrop = true;
    for (const slot of opts.preDropSlots.slice(0, 4)) {
     openActs.push(spec.direct({ type: 'dropItem', slot, reason: 'SDK' }));
    }
   }
   const oneSidedReply = !specDlg && !helpDlg && ((pendingHelperReply && !pendingSpecReply && !!sTarget) || (pendingSpecReply && !pendingHelperReply && !!hTarget));
   const canRequest = (!specDlg || opts.allowHelperOnSingleModal) && !helpDlg && spec.tick() - lastOpenReqTick >= 3;
   if (helpDlg) {
    lastOpenReqTick = -10;
    openActs.push(helper.direct({ type: 'closeModal', reason: 'SDK' }));
   }
   // When sending OPPLAYER4 this tick, OpPlayerHandler already calls clearPendingAction() -> closeModal(); avoid CloseModal's requestModalClose race.
   if (specDlg && !oneSidedReply && !(canRequest && sTarget && hTarget)) {
    lastOpenReqTick = -10;
    openActs.push(spec.direct({ type: 'closeModal', reason: 'SDK' }));
   }
   if (oneSidedReply) {
    // Only the partner whose earlier OPPLAYER4 bounced needs to reply immediately without a 3-tick wait.
    lastOpenReqTick = spec.tick();
    if (pendingHelperReply && sTarget) {
     pendingHelperReply = false;
     openActs.push(helper.direct({ type: 'interactPlayer', playerIndex: sTarget.index, optionIndex: 4, reason: 'SDK' }));
    } else if (pendingSpecReply && hTarget) {
     pendingSpecReply = false;
     openActs.push(spec.direct({ type: 'interactPlayer', playerIndex: hTarget.index, optionIndex: 4, reason: 'SDK' }));
    }
   } else if (canRequest && sTarget && hTarget) {
    // Send both OPPLAYER4 requests together once per 3-tick window so delayed packets cannot re-fire and close a newly opened trademain.
    pendingHelperReply = false;
    pendingSpecReply = false;
    lastOpenReqTick = spec.tick();
    openActs.push(helper.direct({ type: 'interactPlayer', playerIndex: sTarget.index, optionIndex: 4, reason: 'SDK' }));
    openActs.push(spec.direct({ type: 'interactPlayer', playerIndex: hTarget.index, optionIndex: 4, reason: 'SDK' }));
   }
   if (openActs.length) await Promise.all(openActs);
   await Promise.all([waitTicks(spec, 1), waitTicks(helper, 1)]);
   continue;
  }
  pendingHelperReply = false;
  pendingSpecReply = false;

  lastOpenReqTick = -10;

  if (!st.isOpen && ht.isOpen && spec.sdk.getState()?.dialog?.isOpen) {
   await spec.direct({ type: 'closeModal', reason: 'SDK' });
  }

  if (st.screen === 'confirm' || ht.screen === 'confirm') {
   trace.push(`t${spec.tick()}:conf(s=${st.isOpen ? `${st.screen}:${+st.myAccepted}` : 'no'},h=${ht.isOpen ? `${ht.screen}:${+ht.myAccepted}` : 'no'})`);
   sawConfirm = true;
   const helperConfirmingNow = ht.isOpen && ht.screen === 'confirm' && !ht.myAccepted;
   const specNeedsConfirm = st.isOpen && st.screen === 'confirm' && !st.myAccepted;
   if (!specNeedsConfirm && st.myAccepted && helperConfirmingNow && opts.onConfirmSend) {
    // The accept and the confirm of the spec both counted in one tick, so the server reads the helper first. The
    // helper confirms in this tick, and the spec's click after it finds the goods in the pack. If the order changes
    // in this tick, the click closes the trade and the loop asks again.
    await helper.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' });
    await opts.onConfirmSend();
   } else {
    const confirmActs: Promise<unknown>[] = [];
    if (helperConfirmingNow) {
     confirmActs.push(helper.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' }));
    }
    if (specNeedsConfirm) {
     confirmActs.push(spec.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' }));
    }
    if (opts.onConfirmSend && (ht.myAccepted || !ht.isOpen) && specNeedsConfirm) {
     confirmActs.push(opts.onConfirmSend());
    }
    if (confirmActs.length) await Promise.all(confirmActs);
   }
   await Promise.all([waitTicks(spec, 1), waitTicks(helper, 1)]);
   continue;
  }

  const hWantSet = opts.giveIds ? new Set(opts.giveIds) : null;
  const hWantCounts = toWantCountMap(opts.giveCounts);
  const hOfferOps = offerOpsForIds(helper.sdk.getInventory(), hWantSet, hWantCounts, ht.myOffer);
  const sReturnSet = opts.returnIds?.length ? new Set(opts.returnIds) : null;
  const sOfferOps = sReturnSet ? offerOpsForIds(spec.sdk.getInventory(), sReturnSet, null, st.myOffer) : [];
  trace.push(`t${spec.tick()}:main(s=${st.isOpen ? `${st.screen}:${+st.myAccepted}:${st.myOffer.length}` : 'no'},h=${ht.isOpen ? `${ht.screen}:${+ht.myAccepted}:${ht.myOffer.length}` : 'no'},ho=${hOfferOps.length},so=${sOfferOps.length})`);

  const hMainActs: Promise<unknown>[] = [];
  const sMainActs: Promise<unknown>[] = [];
  const sMaxOffers = 4;
  const sOffers = sOfferOps.slice(0, sMaxOffers);
  const specOfferComplete = sOfferOps.length <= sOffers.length;
  const hMaxOffers = 4;
  const hOffers = hOfferOps.slice(0, hMaxOffers);
  const helperOfferComplete = hOfferOps.length <= hOffers.length;
  for (const offer of hOffers) {
   hMainActs.push(helper.direct({ type: 'clickComponentWithOption', componentId: TRADE_OFFER_INV, optionIndex: offer.op, slot: offer.slot, reason: 'SDK' }));
  }
  const multiTickOffer = ht.myOffer.length > 0 || st.myOffer.length > 0;
  const hCanAccept = helperOfferComplete && specOfferComplete && (!multiTickOffer || hOffers.length === 0);
  if (hCanAccept && !ht.myAccepted && hOffers.length <= 4) {
   hMainActs.push(helper.direct({ type: 'clickComponent', componentId: TRADE_MAIN_ACCEPT, reason: 'SDK' }));
  }
  // An accept after the partner's accept opens the confirm screen at once, so the confirm can go in the same tick.
  const helperConfirmInMain = hCanAccept && (ht.myAccepted || st.myAccepted || (!multiTickOffer && hOffers.length <= 3 && sOffers.length <= 3));
  if (helperConfirmInMain) {
   hMainActs.push(helper.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' }));
  }

  for (const offer of sOffers) {
   sMainActs.push(spec.direct({ type: 'clickComponentWithOption', componentId: TRADE_OFFER_INV, optionIndex: offer.op, slot: offer.slot, reason: 'SDK' }));
  }
  const specCanAccept = specOfferComplete && helperOfferComplete && (!multiTickOffer || (hOffers.length === 0 && sOffers.length === 0));
  if (specCanAccept && !st.myAccepted && sOffers.length <= 4) {
   sMainActs.push(spec.direct({ type: 'clickComponent', componentId: TRADE_MAIN_ACCEPT, reason: 'SDK' }));
  }
  const specConfirmInMain = specCanAccept && (st.myAccepted || ht.myAccepted || (!multiTickOffer && sOffers.length <= 3 && hOffers.length <= 3));
  if (specConfirmInMain) {
   sMainActs.push(spec.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' }));
   if (opts.onConfirmSend && (!ht.isOpen || (!!opts.confirmOverlapOnHelper && helperConfirmInMain)) && sMainActs.length < 5) {
    sMainActs.push(opts.onConfirmSend());
   }
  }
  if (hMainActs.length || sMainActs.length) {
   await Promise.all([...hMainActs, ...sMainActs]);
  }

  await Promise.all([waitTicks(spec, 1), waitTicks(helper, 1)]);
 }

 throw Error(`burstTradeHost with ${helper.name} exceeded cap`);
}

function toWantCountMap(giveCounts?: ReadonlyMap<number, number> | Readonly<Record<number, number>>): Map<number, number> | null {
 if (!giveCounts) return null;
 if (giveCounts instanceof Map) return new Map(giveCounts);
 const map = new Map<number, number>();
 for (const [k, v] of Object.entries(giveCounts as Readonly<Record<string, number>>)) {
  const id = Number(k);
  if (Number.isSafeInteger(id) && typeof v === 'number' && v > 0) map.set(id, v);
 }
 return map;
}

function offerOpsForIds(
 inv: readonly { id: number; count: number; slot: number }[],
 wantIds: ReadonlySet<number> | null,
 wantCounts: ReadonlyMap<number, number> | null,
 alreadyOffered: readonly { id: number; count: number }[],
): { slot: number; op: number }[] {
 const offeredCounts = new Map<number, number>();
 for (const o of alreadyOffered) offeredCounts.set(o.id, (offeredCounts.get(o.id) ?? 0) + o.count);
 const totalInv = new Map<number, number>();
 const firstSlot = new Map<number, number>();
 for (const item of inv) {
  if (wantIds && !wantIds.has(item.id)) continue;
  totalInv.set(item.id, (totalInv.get(item.id) ?? 0) + item.count);
  if (!firstSlot.has(item.id)) firstSlot.set(item.id, item.slot);
 }
 const ops: { slot: number; op: number }[] = [];
 for (const [id, have] of totalInv) {
  const target = wantCounts?.get(id) ?? have;
  const needed = Math.min(target, have);
  let rem = needed - (offeredCounts.get(id) ?? 0);
  if (rem <= 0) continue;
  if (target >= have) {
   ops.push({ slot: firstSlot.get(id)!, op: 4 });
   continue;
  }
  const slot = firstSlot.get(id)!;
  const op = rem >= 10 ? 3 : rem >= 5 ? 2 : 1;
  ops.push({ slot, op });
 }
 return ops;
}

export async function runTo(s: Session, x: number, z: number, tol = 2, maxTicks = 200): Promise<void> {
 const walker = await sessionWalker(s);
 const res = await walkPath(walker, [{ x, z, tol }], { maxTicks });
 if (!res.ok && !nearTile(s, x, z, tol)) {
  const goRes = await goTo(s, await getWorld(), { x, z, level: 0 }, accountOf(s), {
   maxRetriesPerLeg: 1,
   legTimeoutTicks: maxTicks,
  });
  if (!goRes.ok && !nearTile(s, x, z, tol)) {
   throw Error(`walk failed to ${x},${z}: ${goRes.detail ?? res.detail}`);
  }
 }
}

export { navigateWorld, restockAtBank, rubJewelryTeleport };

export function goalXp(): number {
 return xpForLevel(99);
}

export function parseExternalSuppliers(env: Record<string, string | undefined> = process.env): string[] {
 return (env.PRACTICE_SUPPLIER ?? env.SUPPLIER ?? '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);
}

export async function withSingleSpecialist<T>(
 specName: string,
 fn: (spec: Session) => Promise<{ ok: boolean; detail: string; value?: T }>,
 log: (line: string) => void = console.log,
): Promise<never> {
 await getWorld();
 let spec: Session | null = null;
 let ok = false;
 let detail = 'uninitialized';
 try {
  spec = await openBot(specName, { log });
  const res = await fn(spec);
  ok = res.ok;
  detail = res.detail;
 } catch (error) {
  ok = false;
  detail = error instanceof Error ? error.message : String(error);
  log(`SPECIALIST_ERROR ${detail}`);
 } finally {
  await finish(spec ? [spec] : [], ok, detail);
 }
 throw Error('unreachable finish');
}

export interface ExternalPlayerCandidate {
 name: string;
 distance: number;
 index: number;
 x: number;
 z: number;
 worldX?: number;
 worldZ?: number;
}

export interface FastExternalReceiveOpts {
 acceptOffer: (offer: readonly { id: number; count: number }[]) => boolean;
 deadlineTick: number;
 returnIds?: readonly number[];
 dropUnwanted?: ReadonlySet<number>;
 minFreeSlots?: number;
 /** Send the first accept with the last own offer, before the partner's offer is complete. The confirm still needs all of it. */
 acceptWithLastOffer?: boolean;
 allowSingleModal?: boolean;
 maxDistance?: number;
 cooldownTicks?: number;
 cooldowns?: Map<string, number>;
 lastTradedTick?: Map<string, number>;
 openTimeoutTicks?: number;
 offerTimeoutTicks?: number;
 canStand?: (p: ExternalPlayerCandidate) => boolean;
}

export function pickEligibleExternalSupplier<T extends ExternalPlayerCandidate>(
 nearby: readonly T[],
 supplierNames: readonly string[],
 cooldowns: ReadonlyMap<string, number>,
 tick: number,
 opts?: {
  maxDistance?: number;
  lastTradedTick?: ReadonlyMap<string, number>;
  canStand?: (p: T) => boolean;
 },
): T | undefined {
 const order = new Map<string, number>();
 for (let i = 0; i < supplierNames.length; i++) {
  const lower = supplierNames[i]!.toLowerCase();
  if (!order.has(lower)) order.set(lower, i);
 }
 let best: T | undefined;
 let bestLast = Infinity;
 for (const p of nearby) {
  const lower = p.name.toLowerCase();
  if (!order.has(lower)) continue;
  if ((cooldowns.get(lower) ?? -Infinity) > tick) continue;
  if (opts?.maxDistance !== undefined && p.distance > opts.maxDistance) continue;
  if (opts?.canStand && !opts.canStand(p)) continue;
  const last = opts?.lastTradedTick?.get(lower) ?? -Infinity;
  if (
   !best ||
   last < bestLast ||
   (last === bestLast && p.distance < best.distance) ||
   (last === bestLast && p.distance === best.distance && (order.get(lower) ?? 0) < (order.get(best.name.toLowerCase()) ?? 0))
  ) {
   best = p;
   bestLast = last;
  }
 }
 return best;
}

export async function fastTradeExternalReceive(
 spec: Session,
 supplierNames: readonly string[],
 opts: FastExternalReceiveOpts,
): Promise<string> {
 const nameSet = new Set(supplierNames.map(n => n.toLowerCase()));
 const returnSet = opts.returnIds?.length ? new Set(opts.returnIds) : null;
 const cooldowns = opts.cooldowns ?? new Map<string, number>();
 const openTimeoutTicks = opts.openTimeoutTicks ?? 7;
 const offerTimeoutTicks = opts.offerTimeoutTicks ?? 6;
 const getMsgs = () => spec.sdk.getState()?.gameMessages ?? [];
 let tradeObsBaseline = getMsgs().reduce((mx, m) => Math.max(mx, m.observationId ?? 0), 0);
 let tradeStartTick = spec.tick();
 const hasTradeMsg = (re: RegExp) =>
  getMsgs().some(
   m => re.test(m.text) && (m.observationId !== undefined ? m.observationId > tradeObsBaseline : m.tick > tradeStartTick),
  );

 let attemptPartner: string | undefined;
 let attemptStartTick = -1;
 let lastOpenReqTick = -10;
 let openedTick: number | undefined;
 let sawConfirm = false;
 let closedAfterConfirmTicks = 0;
 let openPartner: string | undefined;

 while (spec.tick() < opts.deadlineTick) {
  const st = spec.sdk.getTradeState();

  if (!st.isOpen) {
   if (sawConfirm) {
    if (hasTradeMsg(/Accepted trade\./i)) {
     const partner = openPartner ?? attemptPartner ?? '';
     if (partner && (opts.cooldownTicks ?? 0) > 0) {
      cooldowns.set(partner, spec.tick() + opts.cooldownTicks!);
     }
     if (partner) opts.lastTradedTick?.set(partner, spec.tick());
     return partner;
    }
    if (hasTradeMsg(/(?:declined trade|enough inventory space)/i)) {
     const partner = openPartner ?? attemptPartner;
     if (partner) {
      cooldowns.set(partner, spec.tick() + 8);
      opts.lastTradedTick?.set(partner, spec.tick());
     }
     sawConfirm = false;
     closedAfterConfirmTicks = 0;
     attemptPartner = undefined;
     openPartner = undefined;
     openedTick = undefined;
     tradeObsBaseline = getMsgs().reduce((mx, m) => Math.max(mx, m.observationId ?? 0), 0);
     tradeStartTick = spec.tick();
    } else {
     closedAfterConfirmTicks++;
     // Allow 1-2 tick offer->confirm or message flush blip before resetting.
     if (closedAfterConfirmTicks >= 3) {
      if (openPartner ?? attemptPartner) cooldowns.set((openPartner ?? attemptPartner)!, spec.tick() + 8);
      sawConfirm = false;
      closedAfterConfirmTicks = 0;
      attemptPartner = undefined;
      openPartner = undefined;
      openedTick = undefined;
     }
     await waitTicks(spec, 1);
     continue;
    }
   }

   openedTick = undefined;
   openPartner = undefined;
   const nearby = spec.sdk.getNearbyPlayers();
   let target = attemptPartner
    ? nearby.find(p => p.name.toLowerCase() === attemptPartner && (cooldowns.get(attemptPartner!) ?? -Infinity) <= spec.tick())
    : undefined;
   if (attemptPartner && (!target || spec.tick() - attemptStartTick >= openTimeoutTicks)) {
    cooldowns.set(attemptPartner, spec.tick() + 8);
    opts.lastTradedTick?.set(attemptPartner, spec.tick());
    attemptPartner = undefined;
    target = undefined;
   }
   if (!target) {
    target = pickEligibleExternalSupplier(nearby, supplierNames, cooldowns, spec.tick(), {
     maxDistance: opts.maxDistance,
     lastTradedTick: opts.lastTradedTick,
     canStand: opts.canStand,
    });
    if (target) {
     attemptPartner = target.name.toLowerCase();
     attemptStartTick = spec.tick();
     lastOpenReqTick = -10;
     tradeObsBaseline = getMsgs().reduce((mx, m) => Math.max(mx, m.observationId ?? 0), 0);
     tradeStartTick = spec.tick();
    }
   }

   const dropSlots = (() => {
    if (!opts.dropUnwanted) return [];
    const curInv = spec.sdk.getInventory();
    const limit = opts.minFreeSlots !== undefined ? Math.max(0, curInv.length - (28 - opts.minFreeSlots)) : curInv.length;
    return limit <= 0 ? [] : curInv.filter(i => !opts.dropUnwanted!.has(i.id)).map(i => i.slot).slice(0, limit);
   })();
   if (dropSlots.length > 4) {
    await Promise.all(dropSlots.slice(0, 5).map(slot => spec.direct({ type: 'dropItem', slot, reason: 'SDK' })));
    await waitTicks(spec, 1);
    continue;
   }
   const specDlg = !!spec.sdk.getState()?.dialog?.isOpen;
   const reqActs: Promise<unknown>[] = dropSlots.map(slot => spec.direct({ type: 'dropItem', slot, reason: 'SDK' }));
   if (target && spec.tick() - lastOpenReqTick >= 3) {
    lastOpenReqTick = spec.tick();
    if (specDlg && !opts.allowSingleModal && reqActs.length <= 3) reqActs.push(spec.direct({ type: 'closeModal', reason: 'SDK' }));
    reqActs.push(spec.direct({ type: 'interactPlayer', playerIndex: target.index, optionIndex: 4, reason: 'SDK' }));
   } else if (specDlg && reqActs.length <= 4) {
    reqActs.push(spec.direct({ type: 'closeModal', reason: 'SDK' }));
   }
   if (reqActs.length) await Promise.all(reqActs);

   await waitTicks(spec, 1);
   continue;
  }

  lastOpenReqTick = -10;
  closedAfterConfirmTicks = 0;
  if (openedTick === undefined) openedTick = spec.tick();
  const partnerLower = st.partner?.toLowerCase() ?? attemptPartner;
  if (partnerLower) openPartner = partnerLower;

  if (partnerLower && !nameSet.has(partnerLower)) {
   await spec.direct({ type: 'closeModal', reason: 'SDK' });
   attemptPartner = undefined;
   openPartner = undefined;
   openedTick = undefined;
   sawConfirm = false;
   await waitTicks(spec, 1);
   continue;
  }

  if (st.screen === 'confirm') {
   sawConfirm = true;
   if (!st.myAccepted) {
    await spec.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' });
   }
   await waitTicks(spec, 1);
   continue;
  }

  const sOfferOps = returnSet ? offerOpsForIds(spec.sdk.getInventory(), returnSet, null, st.myOffer) : [];
  const sMaxOffers = sOfferOps.length > 4 ? 5 : 4;
  const sOffers = sOfferOps.slice(0, sMaxOffers);
  const myOfferComplete = sOfferOps.length <= sOffers.length;
  const acts: Promise<unknown>[] = [];
  for (const offer of sOffers) {
   acts.push(spec.direct({ type: 'clickComponentWithOption', componentId: TRADE_OFFER_INV, optionIndex: offer.op, slot: offer.slot, reason: 'SDK' }));
  }
  const theirsComplete = opts.acceptOffer(st.theirOffer);
  const canAccept = myOfferComplete && (theirsComplete || (!!opts.acceptWithLastOffer && sOffers.length > 0));
  if (canAccept && sOffers.length <= 4) {
   if (!st.myAccepted) {
    acts.push(spec.direct({ type: 'clickComponent', componentId: TRADE_MAIN_ACCEPT, reason: 'SDK' }));
   }
   if (theirsComplete && sOffers.length <= 3 && (st.partnerAccepted || (!!opts.acceptWithLastOffer && st.myAccepted))) {
    sawConfirm = true;
    acts.push(spec.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' }));
   }
   if (acts.length) await Promise.all(acts);
  } else {
   if (acts.length) await Promise.all(acts);
   if (myOfferComplete && spec.tick() - openedTick >= offerTimeoutTicks) {
    if (partnerLower) {
     cooldowns.set(partnerLower, spec.tick() + 8);
     opts.lastTradedTick?.set(partnerLower, spec.tick());
    }
    await spec.direct({ type: 'closeModal', reason: 'SDK' });
    attemptPartner = undefined;
    openPartner = undefined;
    openedTick = undefined;
    sawConfirm = false;
   }
  }

  await waitTicks(spec, 1);
 }
 throw Error(`fastTradeExternalReceive(${supplierNames.join(',')}) exceeded cap`);
}

/** Rub a jewellery item and choose its destination. With `immediateChoice` the choice goes in the tick of the rub. */
export async function rubChainedTeleport(
 spec: Session,
 itemIds: readonly number[],
 choiceRe: RegExp,
 componentId: number,
 arrived: () => boolean,
 deadline: number,
 immediateChoice = false,
 beforeRub?: () => Promise<void>,
): Promise<void> {
 let lastRubTick = -10;
 while (spec.tick() < deadline) {
  if (arrived()) return;
  const st = spec.sdk.getState();
  const d = spec.sdk.getDialog();
  const opt = d?.isOpen && !d.isWaiting ? d.options.find((o: any) => choiceRe.test(o.text)) : undefined;
  if (opt) {
   await spec.direct({ type: 'clickDialogOption', optionIndex: opt.index, reason: 'SDK' });
  } else {
   const item = spec.sdk.getInventory().find(i => itemIds.includes(i.id));
   const age = spec.tick() - lastRubTick;
   if (item && age >= 4) {
    lastRubTick = spec.tick();
    await beforeRub?.();
    await spec.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: 4, reason: 'SDK' });
    if (immediateChoice) {
     await spec.direct({ type: 'clickComponent', componentId, reason: 'SDK' });
    }
   } else if (!immediateChoice && age === 2) {
    // Games necklace has p_delay(1) before opening p_choice2_header; avoid re-rubbing while delay resolves.
    await spec.direct({ type: 'clickComponent', componentId, reason: 'SDK' });
   } else if (d?.isOpen || st?.interface?.isOpen) {
    await spec.direct({ type: 'closeModal', reason: 'SDK' });
   }
  }
  await waitTicks(spec, 1);
 }
 throw Error(`rubChainedTeleport(${componentId}) exceeded cap`);
}

// Re-export curve helpers so specialist scripts import from one boundary.
export { finish, openBot, getWorld, accountOf, waitTicks, waitUntil, xpForLevel, levelForXp };

