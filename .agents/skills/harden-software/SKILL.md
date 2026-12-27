---
name: harden-software
description: "Attack and protect software against data loss, security vulnerabilities, bad input, accessibility gaps, and outages. Use for storage, user input, auth, uploads, production readiness, or before release. Do NOT use for architectural redesigns (use architect-system) or AI prompt boundaries alone (use design-ai-feature)."
metadata:
  keywords: "security, hardening, data loss, backup, injection, xss, csrf, ssrf, auth, csp, path traversal, validation, accessibility, production readiness"
---

# Harden the software

Users forgive a missing feature; they never forgive lost work or leaked data. Attack your own product with real commands and turn every successful attack into a permanent test.

## 1. Data durability

Test each failure directly and inspect what remains:

- Kill the process mid-write; cut the network mid-save.
- Submit twice; edit the same record in two tabs/processes and save both.
- Hit storage/disk quota limits; load a file from the previous schema version.
- Delete accidentally—verify recovery works.

Required protections: atomic temp-file + rename writes, single transaction per action, idempotency keys/unique constraints, conflict detection (never silent last-writer-wins), undo over reflex confirmation dialogs, and backups verified by restoring them.

## 2. Security boundaries

Map every boundary from less trusted to more trusted (browser→server, user→user, upload→parser, URL→fetcher, model→tool). Test at each:

- **Authorization:** verify *this* user may access *this* specific object on every request (try user A requesting user B's ID).
- **Injection:** parameterized SQL; argument arrays (no shell); framework escaping (no raw HTML from untrusted strings); resolve paths and symlinks to verify they stay inside their root directory.
- **Destructive derived paths:** before deleting, moving, or overwriting a derived path, require all three: (1) symlink-resolved target is inside an allowlisted root, (2) strictly below that root (never the root itself), and (3) ownership is verified first. Refuse and stop on failure—never fall back to a broader path.
- **Sibling symmetry:** when one path of an inverse pair (`add`/`remove`, `apply`/`revert`, `encode`/`decode`) or sibling handler has a guard or try/catch, `rg` its twin and verify equal protection.
- **SSRF:** allow only known hosts/schemes and block private/loopback IP ranges *after* redirects.
- **Browser headers:** ship Content-Security-Policy (CSP), `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and strict CORS on web apps.
- **Secrets:** zero secrets in git history, client bundles, logs, or URLs. Rotate any leaked secret—deleting a commit is not enough.
- **Sessions & passwords:** use proven framework auth; `HttpOnly`, `Secure`, `SameSite` cookies; Argon2id/scrypt/bcrypt; rate-limit login and reset.
- **Limits & deps:** cap input size, depth, count, and runtime; commit lockfiles, run ecosystem audit tools, and verify package names before installing.
- **Time & money:** test DST transitions, leap days (29 Feb), negative/NaN amounts, and integer/decimal currency math.

For AI/model input and tool trust boundaries, read `design-ai-feature`.

## 3. Hostile input & accessibility

Feed every entry point: empty, whitespace, 10 MB, limit+1, `0`, `-1`, `NaN`, `O'Brien`, `<script>`, RTL text, combining accents, family emoji, wrong file with valid extension, and `../` path segments. Accept cleanly or return an actionable error—never crash, hang, or corrupt.

Verify access on the running app:

- Complete the primary task using keyboard only (visible focus in both themes, dialogs trap/restore focus).
- Run `mp.py look --a11y --reduced-motion` and inspect names, roles, states, and live announcements.
- Check 200%/400% zoom and grayscale/no-color readability.

## 4. Production survival

Trace each request with one correlation ID (no private payloads in logs). Separate **liveness** (is the process alive?) from **readiness** (can it serve?) so a lost dependency fails readiness only instead of triggering restart cascades. Run `mp.py guard` to catch leaked secrets, suppressions, and weakened gates. Stop each dependency once and confirm users see honest degradation.

## Done when

Applicable attacks have been executed, every successful attack has a fix plus regression test, and untested areas are listed explicitly.
