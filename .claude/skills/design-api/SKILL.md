---
name: design-api
description: "Design HTTP APIs, libraries, SDKs, webhooks, and plugin interfaces that are hard to misuse and safe to evolve. Use when other code or developers will call what you build. Do NOT use for internal helper functions or user-facing web screens."
metadata:
  keywords: "api, http, rest, sdk, library, webhook, openapi, pagination, idempotency, etag, error format, versioning, contract"
---

# Design an API

An interface is a promise you cannot cheaply withdraw. Callers will depend on every observable behavior.

## Start from the call site

Write the exact caller code for the three most common tasks *before* implementing—put them in the README. If a common task requires learning more than one concept, simplify it.

Then write the misuse cases: swapped arguments, missing `await`, unclosed handle, duplicate call. Adjust signatures and types so mistakes fail loudly or cannot compile.

## Shape

- Short common case, possible advanced case; safe defaults for everyone.
- One term per concept everywhere (`limit`, not `max` on half the endpoints).
- Use named options beyond two parameters (`resize(img, { crop: true })`, never `resize(img, true, false)`).
- Return extensible objects rather than bare tuples or lists so fields can be added non-breakingly.
- Expose the smallest surface possible and keep internal dependencies out of public signatures.

## Errors

Give every error: stable machine `code`, human message, offending field/value, and next step. Report all invalid fields together. Keep secrets, stack traces, and internal table names out.

`expired_token: token expired at 14:02 UTC. Request a new token from /auth/token.`

## HTTP and webhooks

- Use accurate HTTP methods and status codes (never `200 OK` wrapping an error).
- One error format across the API (`application/problem+json`, RFC 9457).
- Cursor pagination from day one (offsets skip/duplicate rows during concurrent writes).
- Idempotency keys on every mutating create/charge endpoint; `ETag` + `If-Match` (or version field) to stop lost updates.
- Propagate request deadlines/timeouts downstream; document rate, size, and time limits with `Retry-After`.
- Check object-level authorization on every request—never route-level alone.
- **Webhooks:** sign payloads (HMAC with timestamp), verify in constant time, reject stale timestamps (replay protection), and process event IDs idempotently.

## Evolution

- Maintain one schema source of truth (OpenAPI / JSON Schema / typed contract) generating or validating docs and clients.
- Add fields freely; rename or remove only via deprecation window or new major version naming the replacement.
- Keep a compatibility test running the previous version's examples against the new version.

## Done when

A fresh agent given only the README and types completes all three common tasks without a retry. Every wrong guess it makes is a design flaw or missing doc sentence.
