# MUSE-10 — 3D Asset Workflow & Production Tools

Standalone, reusable TypeScript + Three.js + Vite app to **inspect → validate →
prepare → organize → export** 3D assets, with a package format that imports
directly into **MUSE-06 Asset Browser**. Independent from the main game and
from MUSE-04/05/06/07/08 (none of those projects were modified).

> **GitHub copy note:** this repository contains the source code and docs.
> Binary files (sample `.glb`/`.png` assets, screenshots, the standalone
> single-file HTML) are not in this repo; they ship in the local ZIP package.
> External sample sources and licenses are listed in
> `LICENSES/ATTRIBUTION.md`; procedural samples can be regenerated with
> `node scripts/generate-samples.mjs`.

## Run
```bash
npm install
npm run dev        # http://127.0.0.1:5180
npm test           # Vitest unit tests
npm run build      # production build (dist/)
npm run verify     # UI-only headless verification incl. true MUSE-06 round-trip
                   # (needs dist/ built here and ../fez-asset-browser/dist)
```
Or double-click `fez-asset-workflow-studio-standalone.html` (single file,
works offline via `file://`; external sample buttons need the dev/preview
server or the file picker — samples are in `samples/external/`).

## Workflow walkthrough (UI only, no JSON editing)
1. **Load** — "Open model(s)" (GLB/glTF/PNG/JPG/WebP/JSON manifest), drag &
   drop anywhere, or click a sample button. Samples are labelled by origin:
   `procedural` (generated, SAMPLE_NOT_FEZ) vs `external` (real licensed
   assets, see `LICENSES/ATTRIBUTION.md`) vs your own `user` files.
2. **Inspect** — real-time preview (orbit/pan/zoom), bounding-box / skeleton /
   wireframe toggles, dimensions, mesh table, materials & textures, skeleton
   hierarchy tree, animation clips with play/pause/stop/scrub.
3. **Validate** — PASS/WARNING/FAIL per check: file validity, missing
   textures/external refs, material compatibility, mesh integrity
   (empty/degenerate/missing normals/UVs), scale & orientation, polygon
   count, texture dimensions (power-of-two, oversize), skeleton, animation,
   file size. Default thresholds live in `src/config.ts`.
4. **Prepare** — export GLB (embedded textures), resize/convert a texture
   (PNG/JPEG/WebP, optional force power-of-two), batch import+validate many
   files with per-file results. The original file is **never mutated**:
   processed output becomes a new version with its own derivative SHA-256;
   original SHA-256 is kept separate forever. Processing history is logged.
5. **Organize (Entry tab + library)** — categories (character, weapon, armor,
   accessory, texture, animation, effect, environment, unknown), search,
   category/favorite filters, tags, favorites, metadata editing, naming
   suggestion, model↔texture pairing (VERIFIED/CANDIDATE/UNKNOWN — name
   similarity can only ever suggest CANDIDATE; only your explicit click sets
   VERIFIED), version history (re-import appends, never silently overwrites;
   identical bytes dedupe). Library metadata persists in localStorage, file
   blobs in IndexedDB (own keys/DB, survives reload).
6. **Export package** — downloads `muse10-asset-package.json`.

## Import & version semantics (MUSE-10A)
Asset identity is the **original SHA-256**, never the filename:
- Re-importing a file whose original SHA matches any version of an existing
  entry reuses that entry. An exact repeat (same original + derivative pair)
  creates **no duplicate entry and no duplicate version**; a genuinely new
  version (e.g. the original file arriving after a derivative-only record)
  is appended to the existing entry's history.
- Same filename with a **different** SHA is a separate entry — unrelated
  assets are never silently merged or overwritten. Manifest merge follows
  the same rule (name alone never matches; an id only matches when the
  valid original-SHA sets do not conflict).
- An **invalid** SHA-256 never establishes identity: identical malformed
  `originalSha256` values (`"not-a-hash"`, `""`, missing) do **not** match,
  so such an asset becomes a separate entry instead of merging into an
  unrelated one. Original-hash identity requires both values to be valid
  SHA-256 (compared case-insensitively after validation). Derivative-hash
  version equality: both absent may match; if either is present (empty
  string counts as present) both must be valid and match.
- On a match, existing user metadata/provenance wins (name, category,
  favorite, pairing, attribution, origin; tags are unioned) and incoming
  data only fills blanks. Stats/validation refresh from the newly parsed
  file. Repeated import of the same manifest is idempotent.
- Exact-repeat file import checks the stored blob, not just metadata, and
  "valid" means **hash-verified**: the stored bytes are read and their
  SHA-256 must equal the hash of the file that version's `blobKey` stores
  (`derivativeSha256` for a derivative-bearing version, `originalSha256`
  otherwise; comparison is case-insensitive, size alone never proves
  integrity — a same-size corrupt blob is repaired, not trusted). Only
  then is nothing rewritten. If the blob is missing, size- or
  hash-mismatched, or unreadable (e.g. the entry came from a manifest
  import, which carries metadata only, possibly with an empty `blobKey`),
  the file is **backfilled onto the existing version** (allocating a
  `blobKey` if empty) with no new version and entry ID / history /
  provenance preserved, so it previews after reload. A read/hash failure
  is treated as "not proven valid" and repaired by backfill; a failure of
  the backfill write itself still surfaces as an error. A recorded
  `blobKey` that another entry/version also claims is never overwritten —
  a fresh key is allocated for this version instead.

Manifest import deep-validates all nested fields it consumes (versions,
stats, validation, tags, hashes, extension block) at runtime — TypeScript
casts are not trusted. A malformed entry is skipped, a malformed nested
field/version is dropped, and every problem is reported as a per-entry
error (`entries[i] "name": field reason`) in the status line/history while
good entries in the same file still import. Malformed manifests never crash
the app. Unknown `muse10` extension fields are preserved and re-exported.

## Import into MUSE-06 (proven by UI round-trip, screenshots 07–09)
1. In MUSE-06 click **匯入檔案** and choose `muse10-asset-package.json`.
2. Entries appear with category, tags (incl. `origin:external/procedural`),
   original/derivative SHA-256, pairing status, favorite, and a `[MUSE-10]`
   summary (dimensions/meshes/materials/textures/bones/animations/validation)
   plus attribution in the note.
3. Attach the actual GLB/PNG files to entries via **附加檔案到此條目**
   (manifests carry metadata, not blobs — same contract as MUSE-06's own
   catalog export). Model/texture preview then renders in MUSE-06.

### Format contract / honest gaps
MUSE-06's import reads a fixed field set (`name, type, source,
identityStatus, tags, pairedTexture, pairingStatus, originalSha256,
derivativeSha256, derivedFrom, conversionTool/Version, originalFilename,
note, versions, sizeBytes, format, width/height, part/vertex/triangleCount,
favorite, sample…`) and drops unknown fields. Therefore:
- `type` only allows character/weapon/texture/unknown in MUSE-06: armor /
  accessory / animation / effect / environment export as `unknown` +
  tag `muse10-category:<cat>` (restored losslessly on MUSE-10 re-import).
- Dimensions/skeleton/animation/materials/validation have no native MUSE-06
  fields: summarized into `note` + tags for MUSE-06, carried losslessly in
  the `muse10` extension block (ignored by MUSE-06, read by MUSE-10).
- MUSE-06 version records require a derivative hash and its attach flow
  dedupes by it, so MUSE-06 core carries **derivative versions only**
  (renumbered 1..N); original-only versions stay in the `muse10` block.
  (Exporting derivative=original was tried first and the UI round-trip
  proved it blocks attaching the real file — fixed, with a regression test.)
- MUSE-06 `currentVersion` represents the **highest-numbered
  derivative-bearing version**; `originalFilename`, `originalSha256`,
  `derivativeSha256`, `sizeBytes` and `format` are all derived from that
  same selected record, even if a newer original-only version exists. With
  no derivative version, `currentVersion` is 0 and the top-level fields
  describe the current original. The complete history and MUSE-10's own
  `currentVersion` are preserved in the `muse10` block.

## Samples inventory
| Origin | File | Category | Notes |
|---|---|---|---|
| external | samples/external/Fox.glb | character | Khronos, CC0 model / CC-BY rig+anim; 24 bones, Survey/Walk/Run |
| external | samples/external/Avocado_baseColor.png | texture | Khronos, CC0; 2048×2048 |
| procedural | samples/procedural/sample-character.glb | character | skinned, 5 bones, wave+idle clips |
| procedural | samples/procedural/sample-weapon.glb | weapon | sword prop |
| procedural | samples/procedural/sample-environment.glb | environment | stone arch |
| procedural | samples/procedural/sample-flawed.glb | unknown | ⚠ deliberately flawed: scale ×600, NPOT texture, missing UVs |

Attribution/license details: `LICENSES/ATTRIBUTION.md`.

## Known limits
- `.gltf` with external `.bin`/texture references: missing refs are reported
  as validation FAIL; sibling files are not auto-resolved — prefer GLB.
- Texture conversion is canvas-based (quality depends on browser encoder;
  WebP support varies). GLB export uses Three.js GLTFExporter.
- No Windows/Dell real-machine test yet; verified in headless Chromium
  (SwiftShader) on the VM. FPS/feel on real GPU unmeasured.
- Manifest import in MUSE-10 restores metadata; file blobs must be
  re-attached (same as MUSE-06).
