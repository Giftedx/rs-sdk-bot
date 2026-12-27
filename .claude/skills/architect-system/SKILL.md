---
name: architect-system
description: "Map existing code, design deep module boundaries, enforce data invariants, and refactor safely with characterization tests. Use for brownfield changes, shared schemas or contracts, data models, concurrency, migrations, or structural refactors. Do NOT use for trivial single-file edits or greenfield product discovery (use shape-product)."
metadata:
  keywords: "architecture, refactor, brownfield, existing codebase, data model, schema migration, shared contract, deep module, concurrency, race condition, state machine, invariants, legacy code"
---

# Architect the system

Code is easy to change next month. Stored data, public contracts, and tangled boundaries are not. Map first, then make the smallest structural change that holds.

## 1. Map before you cut

For an existing codebase, trace one real flow from entry point to storage and back before designing anything. Copy its naming, helpers, and error conventions unless they cause the fault.

Search for analogous shipped helpers first (`rg -i <noun>`), then classify each requested gap:

- **`MISSING FEATURE`** — nothing exists yet; build it.
- **`MISSING GUARD`** — it works already, but nothing enforces or tests it; add the guard.
- **`ALREADY SATISFIED`** — an existing path already meets the goal; reuse it and drop redundant work.

When changing a shared type, schema, API payload, or event:

1. Search and list every producer, consumer, serializer, migration, and test.
2. Check compatibility paths for stored records or older clients.
3. Update all affected sites together in one deliberate change.

## 2. Deep modules, narrow seams

- Hide complexity behind a small interface. A wrapper or layer that only passes arguments through should be deleted.
- Keep decisions in pure functions (values in, values out). Push the clock, disk, network, database, and randomness to the edges so the core is fast and deterministic to test.
- Keep one direct implementation until the third real caller forces an abstraction.
- Split oversized files along real ownership boundaries, not arbitrary line counts.

## 3. Make invalid states unrepresentable

- Use one explicit `status` field or tagged union instead of scattered booleans that can disagree (`isLoading`, `hasError`, `isDone`).
- Store facts and derive the rest. A cached total stored beside its items will drift.
- Give each fact one owner. Everything else reads it or caches it with an explicit invalidation rule.
- Name types and modules in the words users say. If users say "invoice" and the code says `entity`, rename it when safe.
- Store instants in UTC. Store future local events with their IANA time zone name. Store money as integer minor units or decimals with its currency.
- Enforce invariants with types, schemas, and database constraints—not comments or caller discipline.

## 4. Concurrency, async, and migrations

- **Stale async replies:** cancel outdated requests (`AbortController`) or attach a monotonic sequence number and ignore out-of-order responses.
- **Double submits & retries:** derive the idempotency key from the caller's intent (never random or timestamp per attempt), claim it atomically with a unique constraint (not `SELECT` then `INSERT`), and persist intent with three explicit states (`success`, `failure`, `unknown`) before calling out.
- **Lost writes:** detect concurrent edits with a version column, revision token, or `ETag`/`If-Match`. Never let the last writer silently overwrite.
- **Schema migrations:** use expand-then-contract. Add new columns/tables while keeping the old reader working, backfill, switch reads, verify, and drop the old shape in a later release.

Watch for five structural regressions: complexity moved without being reduced, a file grown past its clear boundary, feature logic pushed into a shared utility, a near-copy of an existing helper, and a silent fallback hiding an unclear invariant.

## 5. Safe refactoring

When reorganizing working behavior:

1. Write characterization tests around current observable behavior and run them green.
2. Introduce the new seam behind the existing interface (strangler-fig), keeping the suite green at each step.
3. Delete the old path, dead flags, and unused helpers in the same final change.

## 6. Deterministic first

Solve rules, validation, parsing, scheduling, and state transitions with plain code, types, and database constraints before reaching for heuristics, config DSLs, or extra dependencies. Each dependency is code you now own; add one for hard problems (cryptography, dates/time zones, heavy parsing), not ten-line helpers.

## Done when

The boundaries hide real complexity, invalid states cannot be stored or returned, every producer and consumer of changed contracts is updated together, no dead path remains, and checks pass.
