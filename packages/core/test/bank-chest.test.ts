import { expect, test } from 'bun:test';
import { openBankOrChest, type ChestBankSession } from '../src/bank-trip';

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
