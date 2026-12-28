# Astrid Homepage Journey — Plan

The Astrid website project is implemented locally on `feat/home-journey` at `/home`. The branch starts at `banodoco/astrid-app` commit `c53bbbb7869a61ab17748fb1ad1aa4678dd47c5c`. Main and the public site are unchanged.

- [Implementation, evidence and open decisions](reports/implementation.md)
- [Design decisions from 30 concept reviews, 30 build reviews, 30 follow-ups and 66 reviews of mobile and motion](reports/design-review.md)
- [Load time, motion and network measurements](reports/performance.md)
- [Craft notes](notes/opus-craft.md)

The original project brief below records the starting assumptions. The implementation report records the changes and supersedes the proposed staffing and preview instructions. Shipping the illustrative media and merging to main both await the owner’s decision.

## Goal

Build the approved scroll journey below the Astrid homepage hero: §2 creative suite, §3 open models, §4 creative partner, and §5 finale. The two binding priorities are lively sections while visitors rest and continuous, unhurried transitions using the same live objects. Full accepted experience and craft specification: [design.md](design.md).

## Prerequisites and authority

The project originated in `banodoco/astrid-dev/plans/21-astrid-website`. The implementation request covers work on the branch. Any release requires separate approval.

Product repo: `banodoco/astrid-app`, route `/home`. Source baseline and asset/evidence provenance are recorded in [inputs.md](inputs.md). The live hero stays as-is. Placeholders only; real media remain deferred unless the owner decides otherwise.

## Order

1. On go, perform Step 0 below.
2. Run phase 0, then phases 1–4 in [tasks.md](tasks.md#phase-order).
3. Run R1/R2, resolve findings in R3, show the preview on desktop and phone, then stop for the two owner decisions recorded in [design.md](design.md#12-questions-for-the-user).
4. R4 merge only after the owner's go.

## Read next

1. [tasks.md](tasks.md): task index, cards, execution order, and run mechanics.
2. [inputs.md](inputs.md): source pins, code facts, assets, and evidence provenance.
3. [design.md](design.md): complete accepted visitor experience and craft specification.
4. `mockups/full-page-night.jpg`, `mockups/full-page-day.jpg`, then section frames as needed.

## Step 0 (only after go)

1. `git fetch origin && git switch -c feat/home-journey origin/main`.
2. Pointer re-check (read-only): validate every `path:line` against the new branch point, update moved pointers in `inputs.md`/`design.md`, and report any code fact in [inputs.md](inputs.md#starting-code-facts) that is no longer true. Coordinator decides implications before phase 0.
3. Commit this folder to `docs/plans/home-journey/` on `feat/home-journey`; create reports and seed `notes/opus-craft.md` from [design.md](design.md#10-craft-details-t0s-starting-values-from-the-opus-craft-pass).
4. Add `h0/` to `.gitignore`.

## Completion

Every task is merged into `feat/home-journey`; journey E2E and bundle budget are green; R1, R2, and R3 are complete; and the owner has seen the desktop and phone preview. Then stop for the placeholder-media and merge-to-main decisions. Nothing reaches `main` before approval.
