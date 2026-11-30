# Personal training plan implementation plan

**Goal:** Load the user's exact Mon/Wed/Fri plan and add a local screenshot backup without overwriting existing device records.
**Architecture:** A separate personal-plan module creates an empty-fact cycle. Optional strict v1 metadata preserves rep ranges, weight semantics and source notes. Additive import regenerates incoming IDs and uses the existing size-checked locked save path.
**Tech Stack:** ES modules, node:test, existing static build.
**Spec:** SPEC.md plus the user's explicit personal plan and screenshot import request.

## Constraints

- Existing v1 files, 5 242 880 byte boundary, stale-revision detection and export remain supported.
- Actual personal records and screenshots remain outside Git and build output.
- No inferred dates, reps, RPE or unperformed exercises.

## Tasks

- [x] Extend domain validation with optional notes, weightMode, repsMax and set source/kind; exclude warmups from working counts and assistance from kg volume. Test rejection and backward compatibility.
- [x] Add the exact 11/20, 14/25, 10/18 personal plan, empty actuals and an explicit add-plan action. New empty devices use this preset.
- [x] Add import mode selection with safe additive default, preserving current cycles and regenerating incoming IDs. Test atomic failure and roundtrip metadata.
- [x] Create ignored local screenshot JSON with separate factual cycle and provenance. Validate all visible rows and unknowns without committing records.
- [x] Run tests/build, real mobile browser check and diff check, commit the coherent source change, and return exact SHA and artifact path.
