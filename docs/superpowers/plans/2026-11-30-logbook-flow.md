# Logbook flow implementation plan

**Goal:** Configure exercises once, record separate workouts, and compare the previous execution of the same difficulty beside current inputs.

**Spec:** `docs/specs/logbook-flow.md` takes priority over the earlier weekly-editor main flow. Existing data safety contracts remain.

**Architecture:** Separate program templates and immutable execution snapshots, with stable exercise references and an explicit legacy-data bridge. Keep browser storage, strict imports and existing concurrency safeguards. Do not add a backend or account.

## Tasks

- [ ] Model: implement the template/execution/history contract and schema validation/migration in focused modules. Add synthetic tests for L1–L5, including previous-by-difficulty, draft exclusion, rename/reorder and legacy roundtrip. Keep old records exportable; commit the independently tested model change.
- [ ] Interface: replace the primary weekly editor with difficulty selection and a current workout. Show previous comparable working sets inline; move template setup/history/backup to secondary screens. Follow the Unslop direction and nine passes in the spec. Check the running 360/390 view; commit the coherent UI change.
- [ ] Integration: run the full suite and static build from a clean source snapshot, then stronger Astra review, independent Astra audit and real Terra mobile acceptance on the same production source. Repair failures in the same part, maximum six cycles.
- [ ] Delivery: push the accepted source, follow GitHub Pages to success, verify published assets, and preserve the owner's actual browser records and local JSON backup. Actual user records remain outside commits and dist.

Implementation uses Sol 6.1 in its own branch/worktree. Root orchestrates and owns deployment and actual user-browser changes. The existing public repository and Pages permission are already explicitly authorised; no repeated visibility approval is required.
