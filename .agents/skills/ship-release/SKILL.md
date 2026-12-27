---
name: ship-release
description: "Prepare, verify, publish, and confirm a reversible release in the real target environment. Use when shipping software to users via deploy, package publish, app build, or public repo release. Do NOT use for local prototypes or work-in-progress PRs."
metadata:
  keywords: "release, deploy, publish, rollback, changelog, readme, smoke test, launch, production, version"
---

# Ship the release

## 1. Verify the exact candidate

- Run `mp.py check --full` and `mp.py bar --run` on a clean checkout of the exact release commit.
- Build from scratch in a clean folder using only the documented steps. Install/run the artifact without your local dev config (including from a downloaded archive if users fetch one).
- Perform the main task and one failure/recovery path on that built artifact.
- Test upgrading from the previous release with realistic old data.

## 2. Rehearse the way back

Write exact rollback commands and test them once in a safe environment. If stored data changes format, ensure the previous version can still read it or verify a backup restore works. Define which metric or error triggers rollback and who makes the call.

## 3. Finish first-contact edges

- **README:** two-sentence summary (what + who), screenshot or real sample output, shortest path from empty folder to working result. Follow it verbatim from scratch. Separate tested features, untested features, and plans. Check screenshots for private data and write useful alt text.
- **Release notes:** what users can do now, breaking changes/actions needed, known limits. Leave commit logs to Git.
- **Edges:** license, version number, page title/meta description, preview image, favicon, 404 page, and contact/issue link.
- Remove debug logs, test accounts, sample secrets, stray files, and dead links.

## 4. Check the bar and get approval

Report `mp.py bar` truthfully—flag any remaining `UNPROVEN`, `STALE`, `NEEDS REVIEW`, or `NEEDS USER` items as open unverified gaps instead of claiming complete sign-off. Present the candidate, open risks, and rollback plan. Wait for explicit approval before publishing unless the user already authorized this release.

## 5. Publish and verify live

Roll out gradually if supported. Then use the **live** product yourself: fresh profile, public URL/package, phone width, main task, verify the live version matches the release commit, and watch errors during the agreed window.

"Deployed" means the command exited 0. "Released" means you watched it work live.

## 6. Close the loop

Compare live reality to `PRODUCT.md`. Turn every user-reported fault into a regression test and tighten the check that missed it.

## Done when

You used the live build successfully, rollback is verified, and the user has exact status: what is live, what remains unverified, and how to undo it.
