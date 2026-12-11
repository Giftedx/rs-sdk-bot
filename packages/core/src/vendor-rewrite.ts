// Runtime rewrites of vendor files (inprocess/headless-slim.ts, and the bunfig preloads collision-lazy.ts and
// bunzip-cache.ts) serve the vendor file unchanged when their pattern is not in it, so the process still loads. The
// memory budget of live admission counts on those rewrites, so a live login refuses while any rewrite missed; a
// practice or bench login logs a warning and continues. The misses live on globalThis because the preloads and the
// session code can hold separate instances of this module.
export type VendorRewriteMiss = { file: string; rewrite: string; detail: string };

const KEY = Symbol.for('rs-sdk-bot.vendor-rewrite-misses');
type Store = { misses: Map<string, VendorRewriteMiss>; warned: number };
const store = (): Store => ((globalThis as Record<symbol, Store | undefined>)[KEY] ??= { misses: new Map(), warned: 0 });

export function recordVendorRewriteMiss(miss: VendorRewriteMiss): void {
    store().misses.set(miss.file.replace(/\\/g, '/'), { ...miss, file: miss.file.replace(/\\/g, '/') });
}

export const vendorRewriteMisses = (): VendorRewriteMiss[] => [...store().misses.values()];

export function clearVendorRewriteMisses(): void {
    const s = store();
    s.misses.clear();
    s.warned = 0;
}

// Throws for a live login while any rewrite missed. A practice login gets one warning per new set of misses.
export function assertVendorRewritesApplied(live: boolean, warn: (text: string) => void = console.warn): void {
    const s = store(), misses = vendorRewriteMisses();
    if (!misses.length) return;
    const text = misses.map(m => `${m.file} (${m.rewrite}: ${m.detail})`).join('; ');
    if (live) throw Error(`live login refused: a vendor rewrite missed in ${text}. Update the rewrite to match the vendor source.`);
    if (s.warned === misses.length) return;
    s.warned = misses.length;
    warn(`VENDOR_REWRITE_MISS practice login continues with the vendor file: ${text}`);
}
