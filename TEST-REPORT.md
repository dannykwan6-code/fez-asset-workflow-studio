# MUSE-10 — Technical Completion / Test Report (2026-12-16)

## What was built
Standalone TS+Three.js+Vite app at `~/workspace/fez-asset-workflow-studio/`,
dev port **5180** (preview 4180). Viewer (GLB/glTF/texture load, drag-drop,
orbit/pan/zoom, bbox/skeleton/wireframe, dimensions, mesh/material/texture
panels, skeleton tree, animation play/pause/stop/scrub), validation
(10 checks, PASS/WARNING/FAIL, thresholds in `src/config.ts`), preparation
(GLB export embedded textures, canvas texture resize/convert PNG/JPEG/WebP
+force-POT, batch import+validate, naming suggestion, metadata editing,
original preservation, history log), library (9 categories, search/filter,
tags, favorites, pairing VERIFIED/CANDIDATE/UNKNOWN with name-similarity
capped at CANDIDATE, version management with dual SHA-256, manifest
import/export, localStorage+IndexedDB persistence), MUSE-06-compatible
package export, procedural + external licensed samples, standalone
single-file build. Main game and MUSE-04/05/06/07/08 untouched (MUSE-06
only run read-only from its existing dist for the round-trip).

## Real external asset test
- **Fox.glb** (Khronos glTF Sample Assets; CC0 model / CC-BY rig, animation,
  conversion — verified in the model's README Legal section; see
  LICENSES/ATTRIBUTION.md): loaded via UI, inspected (1 mesh, 1,728 verts,
  576 tris, 24 bones, Survey/Walk/Run clips, dims 25.185×79.029×154.720 →
  scale WARNING), organized (favorite, tag, pairing), GLB re-exported,
  package exported, imported into MUSE-06 UI, file attached, **model
  rendered in MUSE-06** (screenshot 08).
- **Avocado_baseColor.png** (Khronos, CC0, 2048×2048): loaded via UI as
  texture, converted to 512×512 WebP via UI, paired with Fox
  (CANDIDATE → explicit VERIFIED), imported into MUSE-06, PNG attached,
  texture preview + 2048×2048 + original SHA shown (screenshot 09).
- Procedural vs external labelled separately in library badges, manifest
  (`origin:` tag + `muse10.origin` + attribution in note), README, report.

## Automated tests
- Vitest: **25/25 passed** (2 files). Validation thresholds tested on both
  sides of every boundary (triangles/texture/file-size/scale/degenerate
  ratio) + negative controls (invalid file, corrupted manifest, dangling
  pairing, invalid pairingStatus never upgraded, name-similarity pairing
  capped at CANDIDATE, original-only version export regression).
- MUSE-06 parser compatibility test imports the **real sibling**
  `fez-asset-browser/src/catalog.ts` read-only (skips only if sibling absent).
- Production build: success. Standalone single-file: 693,995 bytes,
  verified offline via `file://` in headless Chromium.

## Browser verification (UI-only, scripts/verify.mjs)
**25/25 checks passed, 0 console/page errors, 21 UI transitions driven**
(clicks, file-chooser, form fields, selects, keyboard scrub — internal
hooks used only to read assertions):
open app → click external Fox → Play/Pause/scrub animation → skeleton/bbox
toggles → Validate tab → Entry favorite+tag → click external PNG → select
Fox, select paired texture (CANDIDATE), click verify (VERIFIED) → convert
texture 512 WebP (download) → export GLB (download, glTF magic) → version
history dual-SHA → procedural character (skeleton+clips) → flawed sample
(FAIL 1 / WARNING 4 / PASS 5) → batch file-chooser 2/2 → library search
"external" → export package (6 entries, download) → **real page reload**
(tag/favorite persist) → **MUSE-06: click 匯入檔案, file-chooser package,
search Fox, click card (角色 category, original SHA d97044e7…, origin tag,
attribution, VERIFIED pairing, [MUSE-10] note asserted), click 附加檔案,
attach Fox.glb, model preview asserted not-awaiting + screenshot; search
Avocado, click card, attach PNG, texture/dimensions asserted** →
standalone file:// procedural sample.
Evidence: `verify-results.json`, `evidence/muse10-asset-package.json` +
exported GLB/WebP, screenshots 01–10.

### Untriggered in UI verification (not counted as verified)
Drag-and-drop file drop (file-chooser path used instead), mouse
orbit/pan/zoom gestures, wireframe toggle, Frame button, suggest-name /
suggest-pairing buttons, delete/reset, MUSE-10 manifest-import button
(import logic unit-tested + MUSE-06-side UI-proven), `.gltf` external-ref
file (missing-ref check unit-tested only).

## MUSE-06 compatibility proof
True UI round-trip above (not parser-only): package produced by clicking
Export in MUSE-10 was imported through MUSE-06's real import button/file
input in a fresh browser context; model, texture, category (角色/貼圖),
metadata, hashes, pairing and attribution displayed; attaching the real
files rendered previews. First attempt exposed a real defect (exported
version hash dedupe-blocked file attach, preview stuck at 等待檔案） —
fixed in the exporter with a regression test, then re-verified 25/25.
Format gaps documented in README (category mapping, note summary +
`muse10` extension, derivative-only core versions).

## Limitations
External `.gltf` sibling refs not auto-resolved (reported as FAIL);
canvas texture-conversion quality is browser-dependent; no Windows/Dell
real-machine or real-GPU FPS test; standalone build does not embed external
samples (use file picker); identity stays UNKNOWN until a human confirms.

## MUSE-10A — Manifest Parsing & Version Integrity (Issue #1)
Fixes for the three review risks, on branch
`fix/muse10a-manifest-version-integrity` (PR for independent review, not
merged by the implementer):
- **A. Safe parsing:** `parseManifest` deep-validates nested versions,
  stats, validation, tags, hashes and the `muse10` extension at runtime;
  malformed entries are skipped / nested fields dropped with actionable
  per-entry errors; good entries still import; unknown extension fields
  are preserved through round-trip.
- **B. Re-import semantics:** identity is original SHA-256. Exact repeat
  creates no duplicate entry/version (`upsertImportedEntry` wired into the
  file-import UI path); same filename + different SHA stays separate;
  manifest merge no longer matches by name; provenance/metadata preserved.
- **C. Consistent export:** MUSE-06 `currentVersion` = highest-numbered
  derivative-bearing version; all top-level version fields derive from
  that same record; full history + own currentVersion in `muse10` block.

Commands run in the branch working copy:
- `npx vitest run tests/manifest-integrity.test.ts` — before fix:
  13 failed / 4 passed (defects proven); after fix: **17/17 passed**.
- `npm test` — **42/42 passed** (25 existing + 17 new; includes real
  MUSE-06 parser compatibility tests, sibling code read-only).
- `npm run build` — succeeds (tsc + vite; pre-existing chunk-size warning).

Not re-run for MUSE-10A: the headless UI verification (`npm run verify`)
and MUSE-06 UI round-trip — the import UI wiring change is covered by unit
tests for the underlying logic, but the browser flow itself was not
re-driven in this change and is not claimed as verified here.

### PR #2 review round 1 — REQUEST CHANGES addressed
- **P1 duplicate blob backfill:** file-import persistence extracted to
  `src/importer.ts` (`persistImportedEntry`, used by `main.ts` importFile).
  Exact-repeat import now checks blob existence: valid existing blob =>
  no new version, no rewrite; missing/corrupt blob (manifest-only entry,
  empty or dangling `blobKey`) => file backfilled onto the existing
  version, `blobKey` allocated if empty, entry ID/history/provenance
  preserved. Regression tests drive the real `storage.ts` IndexedDB
  implementation (fake-indexeddb devDependency added for Node tests),
  including simulated reload (localStorage metadata + IndexedDB blob,
  SHA-256 of retrieved bytes matches). Before fix: 3 failed / 1 passed;
  after fix: **4/4 passed**.
- **A2 split malformed tests:** every malformed nested stats field
  (meshes/materials/textures/animations/boneNames/missingExternalRefs
  members + scalar stats fields) and malformed/missing required version
  fields now has its own entry/test asserting a field-specific per-entry
  error, so early return cannot mask later fields.
- **C unchanged** (no new test found a problem).
- `npm test` — **95/95 passed** (66 manifest-integrity incl. 49 split
  cases, 4 import-blob-backfill, 23 workflow, 2 MUSE-06 compat).
- `npm run build` — succeeds (tsc + vite; pre-existing chunk-size warning).
- UI flow (browser import/preview, MUSE-06 round-trip): **NOT TESTED**
  in this round; only logic/storage-level tests were executed.

### PR #2 review round 2 — REQUEST CHANGES addressed
- **P1 duplicate-valid must be hash-verified:** `src/importer.ts` previously
  judged an existing blob valid by `Blob.size` alone, so a same-size
  corrupt IndexedDB blob blocked repair. Now the stored bytes are read and
  their SHA-256 (`src/sha.ts`) must equal the version's `originalSha256`
  for duplicate-valid (no rewrite, spy-proven in tests). Missing blob,
  size mismatch, SHA-256 mismatch, or read/hash failure => backfill onto
  the existing version (no new entry/version; entry ID, history, tags,
  note, origin, pairing, provenance preserved — asserted before/after).
  Read/hash failure is treated as "not proven valid" and repaired; a
  backfill write failure still propagates.
- **New regression tests** (`tests/import-blob-backfill.test.ts`, +2):
  same-size corrupt blob backfilled with byte-exact/SHA-verified repair and
  full metadata/history integrity assertions; simulated blob read failure
  backfilled. Before fix: **2 failed / 4 passed**; after fix: **6/6 passed**.
- **Adversarial self-review pass** (pre-push, third-round-reviewer mindset)
  found and fixed 3 more in-scope holes, each proven by a failing test
  first (3 failed / 9 passed before fix): uppercase stored
  `originalSha256` failed to match on re-import (hash identity now
  case-insensitive in upsert/append/merge); a recorded `blobKey` pointing
  at another entry's blob would have been overwritten by backfill (now a
  fresh owned key is allocated, other blob untouched; allocated keys also
  cannot collide within an entry); a derivative-bearing version's blob
  was verified against `originalSha256` instead of `derivativeSha256`.
  Checked with no issue found (tests added): derivative-bearing current
  version + original re-import leaves derivative version/blob untouched;
  zero-byte file and `getBlob` returning `undefined`; second version with
  empty `blobKey` backfills that version only and is idempotent after
  repair; 2 MiB same-size corruption hash-detected; invalid recorded hash
  never trusted and never crashes.
- All round-1 malformed nested-field tests and other regression tests kept.
- `npm test` — **105/105 passed** (66 manifest-integrity, 14
  import-blob-backfill, 23 workflow, 2 MUSE-06 compat).
- `npm run build` — succeeds (tsc + vite; pre-existing chunk-size warning).
- UI flow (browser import/preview, MUSE-06 round-trip): **NOT TESTED**
  in this round; no browser QA is claimed.

## MUSE-10A round 3 (PR #2 third review REQUEST CHANGES)
- Blocking issue: `sameHash()` treated identical invalid strings as equal
  (`"not-a-hash"`/`""`), so malformed `originalSha256` could merge
  unrelated entries. Split into `sameOriginalHash` (both must be valid
  SHA-256, case-insensitive after validation; invalid/empty/null/missing
  never match) and `sameDerivativeHash` (both absent may match; either
  present — empty string counts as present — requires both valid and
  matching). Every call site audited: `appendVersion` exact-duplicate,
  `upsertImportedEntry` identity lookup, `mergeLibrary` identity set +
  version union, `persistImportedEntry` exact-version lookup. Merge
  identity/conflict sets now contain only valid hashes. Hash-verification
  and blobKey collision protections unchanged.
- New `tests/hash-identity.test.ts` (24 tests): identical invalid / empty /
  missing / null / whitespace-padded / 63- and 65-char / non-hex original
  hashes do not merge; valid upper/lowercase still matches; absent
  derivative pair matches; invalid/empty/one-sided derivative does not
  establish version equality; appendVersion and manifest-merge paths;
  persist path creates a new entry and stores the blob, legacy entry and
  blob untouched. The round-2 test that wrongly expected
  `action === "duplicate"` for identical invalid hashes was corrected to
  `created`/`stored`.
- Before/after: new suite **15 failed / 9 passed** before the fix,
  **24/24 passed** after.
- `npm test` — **129/129 passed** (66 manifest-integrity, 24
  hash-identity, 14 import-blob-backfill, 23 workflow, 2 MUSE-06 compat).
- `npm run build` — succeeds (tsc + vite; pre-existing chunk-size warning).
- UI flow (browser import/preview, MUSE-06 round-trip): **NOT TESTED**
  in this round; no browser QA is claimed.

## MUSE-10A round 4 (PR #2 fourth review REQUEST CHANGES — test evidence)

- Review verdict: code direction correct by inspection; blocking issue was
  test evidence only — derivative comparator behaviour not yet proven at
  every call site. No production code changed in this round.
- New `tests/derivative-call-sites.test.ts` (12 tests):
  - `mergeLibrary` version-union: both derivative hashes absent
    (null vs undefined) deduplicates with existing record/provenance
    surviving; identical invalid, identical empty-string, one-sided
    (absent↔present valid) and invalid-vs-absent derivative each append
    a distinct version with history preserved.
  - `persistImportedEntry` exact-duplicate branch: valid original +
    absent derivative exact repeat selects the correct version/blob,
    `duplicate-valid`, putBlob spy proves NO rewrite, no new
    entry/version; identical invalid / present-valid / empty-string
    derivative mismatch is `version-appended`/`stored`, never mistaken
    for the duplicate, original version blob untouched.
  - Multi-version: exact matching version is v1 of 3 (not latest).
    Corrupt v1 blob backfills v1 only (v2/v3 records and blobs
    untouched, currentVersion stays 3); valid v1 blob with same-size
    different-content later blobs is `duplicate-valid` with no rewrite
    anywhere.
- Mutation evidence (local only, reverted byte-identical, not committed):
  - `sameDerivativeHash` mutated to identical-strings-match (old
    semantics): new suite **3 failed / 9 passed** (merge invalid, merge
    empty, persist identical-invalid). Restored: **12/12 passed**,
    `src/library.ts` SHA-256 identical before/after.
  - `persistImportedEntry` lookup mutated to always-latest-version:
    new suite **2 failed / 10 passed** (both multi-version cases).
    Restored byte-identical.
- `npx vitest run tests/derivative-call-sites.test.ts` — **12/12 passed**.
- `npm test` — **141/141 passed** (66 manifest-integrity, 24
  hash-identity, 14 import-blob-backfill, 12 derivative-call-sites,
  23 workflow, 2 MUSE-06 compat).
- `npm run build` — succeeds (tsc + vite; pre-existing chunk-size warning).
- Evidence qualification: these results are agent-reported from a local
  working copy; the GitHub commit has no associated PR workflow runs
  (no CI), so they are not independently reproduced by the review.
- UI flow (browser import/preview, MUSE-06 round-trip): **NOT TESTED**
  in this round; no browser QA is claimed.
