import { expect, test } from 'bun:test';
import {
  CASTLE_WARS_CHEST_ID,
  classifyBankChest,
  DUEL_CHEST_CLOSED_ID,
  DUEL_CHEST_OPEN_ID,
  ensureBankOpen,
  openBankOrChest,
  SHANTAY_CHEST_ID,
  type ChestBankSession,
} from '../src/bank-trip';

test('a prayer or movement interruption on approach retries the booth within three ticks', async () => {
  const f = fakeSession({ chest: false });
  try {
    const st = f.s.sdk.getState();
    st.player = { worldX: 3093, worldZ: 3246, level: 0 };
    st.nearbyLocs = [{ id: 2213, name: 'Bank booth', x: 3092, z: 3244, level: 0, distance: 2,
      optionsWithIndex: [{ text: 'Use-quickly', opIndex: 2 }] }];
    const clicks: number[] = [];
    f.s.sdk.sendInteractLoc = async () => {
      clicks.push(f.s.tick());
      if (clicks.length === 2) st.bank.isOpen = true;
      return { success: true };
    };
    expect((await openBankOrChest(f.s)).success).toBe(true);
    expect(clicks).toEqual([0, 3]);
    expect(f.sent).toEqual([]);
  } finally { f.stop(); }
});

// A fake session: each sent op runs on the next tick, as the server does.
function fakeSession(opts: { sdkOpens?: boolean; chest?: boolean; mesbox?: boolean }) {
  let tick = 0;
  const subs = new Set<() => void>();
  const state: any = { tick: 0, bank: { isOpen: false }, interface: { isOpen: false }, dialog: { isOpen: false, options: [] } };
  const pending: (() => void)[] = [];
  const sent: string[] = [];
  const s: ChestBankSession & { advance(): void } = {
    tick: () => tick,
    onTick(cb) { subs.add(cb); return () => subs.delete(cb); },
    sdk: {
      getState: () => state,
      getNearbyLocs: () => opts.chest === false ? [] : [{ name: 'Shantay chest', x: 3308, z: 3120, id: 2693, distance: 1, optionsWithIndex: [{ text: 'Open', opIndex: 1 }, { text: 'Examine', opIndex: 6 }] }],
      async sendInteractLoc(x, z, id, op) {
        sent.push(`loc ${x},${z} ${id} op${op}`);
        pending.push(() => { if (opts.mesbox === false) state.bank.isOpen = true; else state.dialog = { isOpen: true, options: [{ index: 0, text: 'Click here to continue' }] }; });
        return { success: true };
      },
      async sendClickDialog(i) {
        sent.push(`dialog ${i}`);
        pending.push(() => { state.dialog = { isOpen: false, options: [] }; state.bank.isOpen = true; });
      },
    },
    bot: {
      async openBank() {
        sent.push('openBank');
        if (opts.sdkOpens) { state.bank.isOpen = true; return { success: true }; }
        return { success: false, message: 'No banker NPC or bank booth found nearby' };
      },
    },
    advance() { tick++; state.tick = tick; pending.splice(0).forEach((f) => f()); [...subs].forEach((f) => f()); },
  };
  const timer = setInterval(() => s.advance(), 1);
  return { s, sent, stop: () => clearInterval(timer) };
}

test('openBankOrChest uses the SDK bank when it opens', async () => {
  const f = fakeSession({ sdkOpens: true });
  try {
    expect((await openBankOrChest(f.s)).success).toBe(true);
    expect(f.sent).toEqual(['openBank']);
  } finally { f.stop(); }
});

test('openBankOrChest opens the Shantay chest and continues its mesbox', async () => {
  const f = fakeSession({});
  try {
    const r = await openBankOrChest(f.s);
    expect(r).toEqual({ success: true, message: 'Shantay chest opened' });
    expect(f.sent).toEqual(['openBank', 'loc 3308,3120 2693 op1', 'dialog 0']);
  } finally { f.stop(); }
});

test('openBankOrChest returns the SDK failure when no Shantay chest is near', async () => {
  const f = fakeSession({ chest: false });
  try {
    const r = await openBankOrChest(f.s);
    expect(r.success).toBe(false);
    expect(r.message).toBe('No banker NPC or bank booth found nearby');
  } finally { f.stop(); }
});

test('classifyBankChest covers all Rev 289 bank chests and ignores generic closed chests', () => {
  expect(classifyBankChest({ id: DUEL_CHEST_CLOSED_ID, name: 'Closed chest', optionsWithIndex: [{ text: 'Open', opIndex: 1 }] }))
    .toEqual({ kind: 'two-state', opIndex: 1 });
  expect(classifyBankChest({ id: DUEL_CHEST_OPEN_ID, name: 'Open chest', optionsWithIndex: [{ text: 'Bank', opIndex: 2 }, { text: 'Shut', opIndex: 3 }] }))
    .toEqual({ kind: 'direct', opIndex: 2 });
  expect(classifyBankChest({ id: CASTLE_WARS_CHEST_ID, name: 'Bank chest', optionsWithIndex: [{ text: 'Use', opIndex: 1 }] }))
    .toEqual({ kind: 'direct', opIndex: 1 });
  expect(classifyBankChest({ id: SHANTAY_CHEST_ID, name: 'Shantay chest', optionsWithIndex: [{ text: 'Open', opIndex: 1 }] }))
    .toEqual({ kind: 'mesbox', opIndex: 1 });
  // Generic loot/quest closed chests must never be treated as bank chests.
  expect(classifyBankChest({ id: 375, name: 'Closed chest', optionsWithIndex: [{ text: 'Open', opIndex: 1 }] })).toBeUndefined();
});

test('openBankOrChest opens closed Duel Arena 2-state chest (3193 op1 -> 3194 op2)', async () => {
  let tick = 0;
  const subs = new Set<() => void>();
  let locs: any[] = [{ id: DUEL_CHEST_CLOSED_ID, name: 'Closed chest', x: 3381, z: 3268, distance: 3, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] }];
  const state: any = { tick: 0, bank: { isOpen: false }, interface: { isOpen: false }, dialog: { isOpen: false, options: [] } };
  const pending: (() => void)[] = [];
  const sent: string[] = [];
  const s: ChestBankSession = {
    tick: () => tick,
    onTick(cb) { subs.add(cb); return () => subs.delete(cb); },
    sdk: {
      getState: () => state,
      getNearbyLocs: () => locs,
      async sendInteractLoc(x, z, id, op) {
        sent.push(`loc ${x},${z} ${id} op${op}`);
        if (id === DUEL_CHEST_CLOSED_ID && op === 1) {
          pending.push(() => {
            locs = [{ id: DUEL_CHEST_OPEN_ID, name: 'Open chest', x: 3381, z: 3268, distance: 1, optionsWithIndex: [{ text: 'Bank', opIndex: 2 }, { text: 'Shut', opIndex: 3 }] }];
          });
        } else if (id === DUEL_CHEST_OPEN_ID && op === 2) {
          pending.push(() => { state.bank.isOpen = true; });
        }
        return { success: true };
      },
      async sendClickDialog() {},
    },
    bot: { async openBank() { sent.push('openBank'); return { success: false, message: 'No banker NPC or bank booth found nearby' }; } },
  };
  const timer = setInterval(() => { tick++; state.tick = tick; pending.splice(0).forEach((fn) => fn()); [...subs].forEach((fn) => fn()); }, 1);
  try {
    const r = await openBankOrChest(s);
    expect(r).toEqual({ success: true, message: 'Bank chest opened' });
    expect(sent).toEqual(['openBank', 'loc 3381,3268 3193 op1', 'loc 3381,3268 3194 op2']);
  } finally { clearInterval(timer); }
});

test('openBankOrChest opens already-open Duel Arena chest (3194 op2) and Castle Wars chest (4483 op1)', async () => {
  for (const chest of [
    { id: DUEL_CHEST_OPEN_ID, name: 'Open chest', x: 3381, z: 3268, distance: 2, optionsWithIndex: [{ text: 'Bank', opIndex: 2 }, { text: 'Shut', opIndex: 3 }], wantOp: 2 },
    { id: CASTLE_WARS_CHEST_ID, name: 'Bank chest', x: 2443, z: 3083, distance: 2, optionsWithIndex: [{ text: 'Use', opIndex: 1 }], wantOp: 1 },
  ]) {
    let tick = 0;
    const subs = new Set<() => void>();
    const state: any = { tick: 0, bank: { isOpen: false }, interface: { isOpen: false }, dialog: { isOpen: false, options: [] } };
    const pending: (() => void)[] = [];
    const sent: string[] = [];
    const s: ChestBankSession = {
      tick: () => tick,
      onTick(cb) { subs.add(cb); return () => subs.delete(cb); },
      sdk: {
        getState: () => state,
        getNearbyLocs: () => [chest],
        async sendInteractLoc(x, z, id, op) {
          sent.push(`loc ${x},${z} ${id} op${op}`);
          pending.push(() => { state.bank.isOpen = true; });
          return { success: true };
        },
        async sendClickDialog() {},
      },
      bot: { async openBank() { sent.push('openBank'); return { success: false, message: 'No banker NPC or bank booth found nearby' }; } },
    };
    const timer = setInterval(() => { tick++; state.tick = tick; pending.splice(0).forEach((fn) => fn()); [...subs].forEach((fn) => fn()); }, 1);
    try {
      const r = await openBankOrChest(s);
      expect(r).toEqual({ success: true, message: 'Bank chest opened' });
      expect(sent).toEqual(['openBank', `loc ${chest.x},${chest.z} ${chest.id} op${chest.wantOp}`]);
    } finally { clearInterval(timer); }
  }
});

test('ensureBankOpen falls back to Duel Arena 2-state bank chest when openBank fails', async () => {
  let tick = 0;
  const subs = new Set<() => void>();
  const state: any = {
    tick: 0,
    bank: { isOpen: false },
    interface: { isOpen: false },
    dialog: { isOpen: false, options: [] },
    nearbyLocs: [{ id: DUEL_CHEST_CLOSED_ID, name: 'Closed chest', x: 3381, z: 3268, distance: 2, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] }],
  };
  const pending: (() => void)[] = [];
  const sent: string[] = [];
  const s = {
    tick: () => tick,
    onTick(cb: () => void) { subs.add(cb); return () => subs.delete(cb); },
    sdk: {
      getState: () => state,
      async sendInteractLoc(x: number, z: number, id: number, op: number) {
        sent.push(`loc ${x},${z} ${id} op${op}`);
        if (id === DUEL_CHEST_CLOSED_ID && op === 1) {
          pending.push(() => {
            state.nearbyLocs = [{ id: DUEL_CHEST_OPEN_ID, name: 'Open chest', x: 3381, z: 3268, distance: 1, optionsWithIndex: [{ text: 'Bank', opIndex: 2 }] }];
          });
        } else if (id === DUEL_CHEST_OPEN_ID && op === 2) {
          pending.push(() => { state.bank.isOpen = true; });
        }
        return { success: true };
      },
    },
    bot: { async openBank() { sent.push('openBank'); return { success: false, message: 'No banker NPC or bank booth found nearby' }; } },
  };
  const timer = setInterval(() => { tick++; state.tick = tick; pending.splice(0).forEach((fn) => fn()); [...subs].forEach((fn) => fn()); }, 1);
  try {
    const r = await ensureBankOpen(s);
    expect(r).toEqual({ ok: true, opened: true });
    expect(sent).toEqual(['openBank', 'loc 3381,3268 3193 op1', 'loc 3381,3268 3194 op2']);
  } finally { clearInterval(timer); }
});
