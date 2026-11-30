# Optional logbook extension of diary v1

The primary workflow is a reusable program and separate workout executions, per `logbook-flow.md`. This extension is opt-in through an actual data action; reading a legacy diary never writes a migration.

## Durable contract

The root retains `version: 1`, `cycles` and the accepted legacy `selection`. An optional `logbook` has its own `version: 1`, three `templates`, immutable finished `records`, one nullable `draft`, and `links` from legacy exercise IDs to stable program exercise IDs. All fields, types, IDs, ranges, timestamps and limits are strictly checked. New templates/executions use unique IDs; historical `exerciseId` references survive program renames, reorder and deletion. Deleted exercise keys may remain referenced by their historical records and legacy links.

Legacy cycles remain the original archive; their performances are read by reference rather than copied into finished records. There is no double counting between archive and new records. Existing notes, C/W, assistance, partial values and all source rows remain in the archive and in export. Legacy timestamps are always unknown; neither filenames nor note text establishes a workout date. When several legacy entries have unknown dates, their order is the original document order, and the UI must say so. Dated new records precede undated legacy entries.

## Read bridge and first write

`readLogbook(document)` derives in-memory templates from the first non-demo planned session of each difficulty. Missing difficulty templates come from the owner's explicitly supplied personal preset. Exact names and a small explicit alias table bridge known historical names once. Ambiguous duplicate names establish no link. On first data action `editLogbook` materializes this same in-memory identity map. Later lookups use IDs, not changing exercise names. New legacy imports establish their own explicit bridge during confirmed import.

`previousExercise` scans finished workouts of the same difficulty and finds the latest recorded working result for that exercise, skipping later workouts that omitted it and excluding the active draft. Explicit zero reps and known reps with unknown kg remain visible. C and W are preserved but excluded from working comparison. Assistance weights are never suggested as additional/working weights when the mode differs.

`startWorkout` snapshots the current template and creates no actual reps/kg/RPE. `suggestedKg` is separate from `actual`. The UI may display that suggestion as the editable weight; entering reps records the visible weight too. `finishWorkout` retains only sets with explicitly recorded reps and kg (zero is allowed), removes unused exercises/suggestions and snapshots the result. Program edits cannot change existing records. An incomplete draft survives normal autosave/reload.

## Safety and imports

The storage key and Web Lock remain `cycle.diary.v1`; the same expected-source comparison, serialized write queue, quota handling and recovery rules apply. Opening/navigating/exporting any previously accepted diary, including exactly 5 242 880 normalized UTF-8 bytes, does not materialize the extension. A first edit that would exceed the existing global budget fails before replacing the previous diary; the unchanged original remains exportable. No new backend, sync or separate unbounded store exists.

A confirmed additive import preserves current templates and merges incoming references/history with fresh entity IDs. Stable identity matches include historical-only keys after deletion and precede unambiguous same-difficulty name matches. Name matching checks uniqueness on both incoming and pre-import exercises and reserves exact matches first; two unrelated same-name exercises remain distinct. Otherwise a new program exercise is retained. If neither file has materialized an extension, an equivalent program import can remain legacy-only; an import that would change the derived active program explicitly materializes the current program to keep it. The same size check may reject that action atomically. Incoming legacy IDs are remapped into archive links. Two simultaneous active drafts cause rejection instead of silently dropping either. Full replacement remains explicit. Recovery blocks additive import over unreadable original bytes.

Functions: `readLogbook`, `editLogbook`, `legacyHistory`, `workoutHistory`, `previousExercise`, `startWorkout`, `updateDraftSet`, `addDraftSet`, `finishWorkout`, `cancelWorkout`, `addProgramExercise`, `mergeLogbookDiary` in `src/logbook.js`; `validateLogbook` and limits in `src/logbook-schema.js`. Public `prepareImportCandidate` uses the complete overlay-aware import; the archive-only `appendDocument` rejects an incoming overlay to prevent dropping it.

Committed tests use synthetic performances only. Actual user backups and verification reports remain in ignored `artifacts/`, never Git or public `dist/`.
