---
name: tune-performance
description: "Profile and measurably improve speed, responsiveness, frame pacing, memory, or bundle size. Use when something feels slow, misses a latency/size budget, or before adding a cache. Do NOT use for functional bugs (use debug-failure) or speculative micro-optimizations without a profile."
metadata:
  keywords: "performance, slow, latency, lcp, inp, cls, profiling, benchmark, memory, bundle size, optimization, caching, frame rate"
---

# Tune the performance

Speed is felt on every interaction, and intuition about bottlenecks is usually wrong. Measure, change one thing, measure again.

## 1. Pick the right target

Measure the moment users wait for on realistic data, production builds, and realistic hardware (throttled CPU/network for web).

| Human threshold | Limit |
|---|---|
| Direct key, tap, or drag response | < 100 ms |
| Flow of thought uninterrupted | < 1 s |
| Attention wanders | > 10 s |
| Smooth motion (60 Hz) | < 16.7 ms/frame |

On the web, aim well below Core Web Vitals "good" thresholds (`LCP <= 2.5 s`, `INP <= 200 ms`, `CLS <= 0.1`). Check initial `LCP` and `CLS` in `mp.py look`, and put repeatable benchmark commands into `.masterpiece/bar.json` as `run` criteria.

## 2. Measure honestly

- Run at least 10 samples; report median and **p95** (averages hide painful tail latency).
- Run baseline against itself first to measure noise floor—gains smaller than noise are not gains.
- Alternate old and new runs on the same machine and input (e.g., `hyperfine` for CLIs).

## 3. Profile before editing

Locate where time actually goes and state it: `"62% of the 1.4 s load is JSON parsing on the main thread."` If a step is only 15% of total time, even removing it completely caps your gain at 15%.

## 4. Cut work in order

1. **Skip it:** unused queries, hidden DOM rendering, dead fields, unnecessary libraries.
2. **Do it once:** fix N+1 queries, hoist invariant work out of loops.
3. **Defer or offload:** after first paint, background worker/job, build-time precompute.
4. **Use less:** database index, better data structure, compressed images, streaming over buffering whole files.
5. **Do it faster:** micro-optimize only the hot spot proven by the profile.
6. **Cache last:** caches create a second truth. Define exact invalidation rules before adding one.

## 5. Common wins

- **Web load:** size hero images explicitly, `fetchpriority="high"`, inline critical CSS, subset WOFF2 fonts, eliminate request waterfalls, code-split routes.
- **Web input:** break up long main-thread tasks, stop re-rendering whole trees per keystroke, batch layout reads/writes, virtualize or use `content-visibility` on huge lists.
- **Server:** read `EXPLAIN ANALYZE` before adding an index (run `ANALYZE` first if row estimates are off by 10×+; order composite indexes equality → range/sort). Fix N+1 queries, run independent requests in parallel, reuse connections, and trim oversized payloads.
- **CLI:** lazy-import heavy modules only inside commands that need them (keep `--help` under 200 ms).

Revert any optimization whose matched benchmark gain is zero or within noise. Check that a local speedup does not make a downstream step slower or change the output.

## 6. Improve perceived speed

Acknowledge input immediately, stream partial results, keep layout stable, prefetch likely next actions on intent, and show truthful progress counts.

## Done when

Target is met on realistic hardware, before/after median and p95 numbers are shown with identical output, and the measurement command lives in `bar.json` or `checks.json`.
