# Antigravity Independent QA Review — MUSE-10 FEZ Asset Workflow Studio

- **Reviewer:** Antigravity (Independent QA Agent)
- **Target Repository:** `https://github.com/dannykwan6-code/fez-asset-workflow-studio.git`
- **Commit Tested:** `930098f9d74d210f7b35632564fdf3337716fc6d` (on `main`)
- **Package Version:** `fez-asset-workflow-studio` `0.1.0`
- **Review Branch:** `qa/antigravity-muse10-review`
- **Host Environment:** Windows (PowerShell 5.1), Node.js `v24.22.1`, npm `11.19.1`, Git `2.53.0.windows.1`
- **QA Policy:** Read-only review of Muse's original implementation (`src/`, `tests/`, `scripts/`, `evidence/`, `package.json`, `TEST-REPORT.md`, `verify-results.json` were not modified). No proprietary FEZ client assets or PAK archives were used or uploaded.

---

## 1. Executive Summary

MUSE-10 provides a clean, lightweight, dependency-minimal (`three` only at runtime) browser-based 3D asset workflow tool covering inspection, validation, preparation (GLB export & canvas texture conversion), library organization, and MUSE-06-compatible manifest export/import.

**Independently verified working:**
- TypeScript compilation (`npm run typecheck`) and production Vite build (`npm run build`) pass cleanly.
- All **23 / 23** unit tests in `tests/workflow.test.ts` pass.
- Core live browser workflows work cleanly against the production build (`npm run preview`): procedural GLB generation/loading, 3D inspection (meshes, materials, textures, skeleton hierarchy, animation clips), bounding-box/skeleton/wireframe overlays, animation Play/Pause/Scrub, deliberately flawed sample validation (`FAIL` + `WARNING`), texture resize/WebP conversion, GLB re-export preserving separate `originalSha256` and `derivativeSha256`, manual texture pairing (`CANDIDATE` by default, `VERIFIED` only via explicit user click), manifest export/import, and `localStorage` + `IndexedDB` reload persistence.

**Key defects and gaps found during independent QA:**
1. **2D textures > 1000 px fail validation (`Scale & orientation`)** because the 3D meter-scale check is not filtered out for 2D image textures (also visible in Muse's own committed `evidence/muse10-asset-package.json` for `Avocado_baseColor.png`).
2. **External sample buttons silently import `index.html` on a fresh GitHub clone** because `vite preview` serves HTTP `200 OK` (`text/html`) SPA fallback instead of 404 when `public/samples/external/*` is absent.
3. **`exportManifest()` overwrites `originalFilename` and sets `derivedFrom` to the derivative filename** once a v2 derivative exists, and retains v1 pixel `width`/`height` on v2 resized textures.
4. **`mergeLibrary()` silently overwrites local tags, notes, and `VERIFIED` texture pairing** when importing a manifest containing an entry with the same `name`, and `parseManifest()` leaks `origin:*` metadata tags into user tags.
5. **All three Node automation scripts (`npm run standalone`, `npm run generate-samples`, `npm run verify`) fail on Windows** due to POSIX-only assumptions (`URL.pathname` drive-letter doubling, `spawn('npx')` without Windows `.cmd`/shell handling, `process.kill(-pid)`, and a hardcoded Linux Playwright Chromium path).
6. **MUSE-06 integration tests could NOT be independently executed on this host** because sibling repository `../fez-asset-browser` is not present locally (`tests/muse06-compat.test.ts` 2/2 skipped; `scripts/verify.mjs` MUSE-06 UI round-trip not runnable).

Detailed command logs and raw outputs are recorded in [`TEST-RESULTS.md`](./TEST-RESULTS.md).

---

## 2. Independently Verified vs. Muse-Reported Claims

| Area / Claim | Muse Report (`TEST-REPORT.md` / `verify-results.json`) | Antigravity Independent Status | Notes |
| --- | --- | --- | --- |
| `npm run typecheck` (`tsc --noEmit`) | Reported PASS | **VERIFIED — PASS** | Executed directly; exit code 0. |
| `npm run build` (`vite build`) | Reported PASS | **VERIFIED — PASS** | Executed directly; exit code 0 (`dist/assets/index-*.js` 684.45 kB; chunk > 500 kB warning). |
| `tests/workflow.test.ts` (23 unit tests) | Reported 23/23 PASS | **VERIFIED — PASS (23/23)** | Executed via `npm test` (`vitest run`). |
| `tests/muse06-compat.test.ts` (2 tests) | Reported 2/2 PASS (25/25 total) | **NOT VERIFIED — SKIPPED (2/2)** | Skipped by `describe.skipIf(!present)` because sibling `../fez-asset-browser/src/catalog.ts` does not exist on this host. |
| `npm run standalone` (`scripts/build-standalone.mjs`) | Reported PASS (694 KB HTML) | **VERIFIED — FAIL on Windows** | Fails silently with exit code 1 (`spawnSync npx ENOENT`). Direct `npx vite build --config vite.standalone.config.ts` passes (exit 0). |
| `npm run generate-samples` | Reported PASS | **VERIFIED — FAIL on Windows** | Fails immediately with `Error: spawn npx ENOENT` (plus POSIX `URL.pathname`, `process.kill(-pid)`, Linux Chromium path). |
| `npm run verify` (25-check Playwright E2E) | Reported 25/25 PASS | **VERIFIED — FAIL on Windows** | Fails immediately at `mkdirSync` (`C:\C:\...\screenshots` ENOENT) due to `URL.pathname` on Windows; also requires omitted external samples & missing `../fez-asset-browser/dist`. |
| Procedural samples (`character`, `weapon`, `environment`, `flawed`) in live browser | Reported PASS | **VERIFIED — PASS** | Independently tested live on `http://127.0.0.1:4180/` across 4 QA phases; screenshots captured. |
| External samples (`Fox.glb`, `Avocado_baseColor.png`) in live browser | Reported PASS (with local ZIP assets) | **NOT VERIFIED (assets omitted); BUG FOUND on fresh clone** | Binary assets are omitted from GitHub repo; clicking the buttons under `vite preview` fetches SPA fallback `index.html` (`200 OK`) and imports HTML as a broken `Fox.glb` entry. |
| Texture resize/convert + GLB export SHA separation | Reported PASS | **VERIFIED — PASS (with manifest export bugs)** | UI v1/v2 version list separates `original SHA-256` and `derivative SHA-256` cleanly; however exported manifest has `originalFilename`/`derivedFrom`/`width`/`height` defects (Bug #3). |
| Texture validation (`2D PNG`) | Not flagged in `TEST-REPORT.md` | **VERIFIED — BUG FOUND** | Valid `1024×1024` PNG fails 3D `Scale & orientation` (`> 1000`); also confirmed in Muse's committed `evidence/muse10-asset-package.json` for `Avocado_baseColor.png` (`2048×2048`). |
| Reload persistence (`localStorage` + `IndexedDB`) | Reported PASS | **VERIFIED — PASS** | Library count, favorites, v1/v2 versions, and 3D model IndexedDB blobs survive real `page.reload()`. |
| Live MUSE-06 UI round-trip (`fez-asset-browser`) | Reported PASS (checks 16–20) | **MUSE-REPORTED ONLY — NOT VERIFIED** | Sibling `fez-asset-browser` repo/dist is not available on this machine. Static schema inspection performed on `src/library.ts` and `evidence/muse10-asset-package.json`. |
| Offline `file://` standalone HTML test | Reported PASS | **NOT VERIFIED** | Blocked on Windows because `npm run standalone` fails (Bug #5). |

---

## 3. MUSE-06 Integration Compatibility Assessment

Because sibling repository `../fez-asset-browser` is not present on this host, live MUSE-06 import/attach verification could **not** be executed. Independent review was performed via static inspection of `src/library.ts`, `tests/muse06-compat.test.ts`, and `evidence/muse10-asset-package.json`:

- **Verified by code & artifact inspection:**
  - Exported package root uses `"format": "fez-asset-browser-catalog"`, `"version": 1`, `"entries": [...]`, matching the schema asserted in `tests/muse06-compat.test.ts`.
  - Non-MUSE-06 categories (`armor`, `accessory`, `animation`, `effect`, `environment`) cleanly map to `type: "unknown"` with preserving tag `muse10-category:<cat>`.
  - Top-level MUSE-06 `versions[]` filters to derivative versions only (`v.derivativeSha256 != null`) so MUSE-06 file attachment is not blocked by original-hash deduplication, while full v1+v2 history stays in the `muse10` extension block.
  - Summary metadata (`dims`, `tris`, `meshes`, `materials`, `textures`, `bones`, `animations`, `validation`) is appended to `note` with a `[MUSE-10]` prefix and preserved structurally in `muse10`.
- **Compatibility defects identified in the exported manifest contract:**
  - When a derivative version (v2) exists, `exportManifest()` populates `originalFilename` and `derivedFrom` with the **derivative** filename (e.g., `char-...-prepared.glb` / `tex-...-512x512.webp`) instead of v1's original filename (`Fox.glb` / `Avocado_baseColor.png`). See Bug #3 below.
  - On resized textures (e.g., `2048×2048` PNG → `512×512` WebP), top-level `sizeBytes` and `format` reflect v2 (`16424`, `"WEBP"`), while `width`/`height` (both top-level and inside `versions[0]`) still reflect v1 (`2048×2048`).
  - Re-importing a MUSE-10 exported manifest back into MUSE-10 via `mergeLibrary()` can wipe local tags/notes/pairing on same-name entries and leaks `origin:*` tags into user tags. See Bug #4 below.

---

## 4. Bugs, Limitations, and Reproduction Steps

### Bug 1 [Medium] — Valid 2D textures (> 1000 px) fail validation on 3D `Scale & orientation` check
- **Location:** `src/main.ts:140-149`, `src/validation.ts:44-50`
- **Root Cause:** For 2D image files (`png`, `jpg`, `jpeg`, `webp`), `importFile()` stores pixel dimensions in `entry.stats.dimensions` (`{ x: bmp.width, y: bmp.height, z: 0 }`) and filters out `['skeleton', 'animation', 'mesh-integrity', 'materials', 'polygons']`, but does **not** filter out `'scale'`. Because `THRESHOLDS.dimensionWarn = 100` and `THRESHOLDS.dimensionFail = 1000` (intended for 3D scene units), any standard 256 px or 512 px texture triggers a `WARNING` and any 1024 px or 2048 px texture triggers `FAIL` (`"Largest dimension 1024.00 > 1000 (fail) — likely unit error (cm vs m?)"`).
- **Evidence:**
  - Reproduced live in browser with a valid `1024×1024` PNG (`qa-checker-1024.png` → `PASS` on `Texture dimensions`, `FAIL` on `Scale & orientation`, overall `FAIL`). See Screenshot 3 below.
  - Also present in Muse's own committed `evidence/muse10-asset-package.json` lines 362–385 (`Avocado_baseColor.png`, `2048×2048` → overall `FAIL`).
- **Reproduction:**
  1. Run `npm run preview` and open `http://127.0.0.1:4180/`.
  2. Click `Open model(s) GLB/glTF/texture` and upload any valid `1024×1024` or `2048×2048` PNG.
  3. Open the `Validate` tab → observe `Scale & orientation: FAIL`.

### Bug 2 [Medium] — Missing external sample buttons silently import `index.html` as a broken asset under `vite preview`
- **Location:** `src/main.ts:343-353`
- **Root Cause:** Binary external samples (`samples/external/Fox.glb`, `samples/external/Avocado_baseColor.png`) are intentionally excluded from the GitHub repository. Under `vite preview` (SPA fallback), `fetch('samples/external/Fox.glb')` returns HTTP `200 OK` with `content-type: text/html` (`index.html`), bypassing `if (!res.ok) throw ...`.
  - For `Fox.glb`, `importFile()` hashes `index.html` as `originalSha256`, creates a broken library entry labeled `External GLB — Fox ...`, and fails JSON parsing with `Unexpected token '<', "<!doctype "... is not valid JSON`.
  - For `Avocado_baseColor.png`, `createImageBitmap()` throws `InvalidStateError: The source image could not be decoded.` instead of showing the helpful fallback guidance.
- **Reproduction:**
  1. Clone the repository cleanly, run `npm ci && npm run build && npm run preview`.
  2. Open `http://127.0.0.1:4180/` and click `External GLB — Fox` and `External PNG texture — Avocado`.
  3. Observe `Fox` added to `#library-list` with `FAIL`, and `InvalidStateError` in `#status-bar` for `Avocado`.
- **Suggested Fix:** Check `res.headers.get('content-type')` (reject `text/html`) or validate GLB/PNG magic bytes before importing.

### Bug 3 [Medium] — `exportManifest()` overwrites `originalFilename` / `derivedFrom` with derivative filename and emits stale `width`/`height`
- **Location:** `src/library.ts:103, 110, 113, 127, 129`
- **Root Cause:** `cur` is selected as the latest version (`v2` derivative). `exportManifest()` then emits:
  - `originalFilename: cur?.filename ?? null` (should use `e.versions[0]?.filename`),
  - `derivedFrom: cur?.derivativeSha256 ? (cur?.filename ?? null) : null` (sets `derivedFrom` to the derivative filename itself rather than the v1 source filename),
  - `width`/`height` from `e.stats?.textures[0]` (v1 dimensions) alongside `sizeBytes`/`format` from `cur` (v2 derivative).
- **Evidence:** Confirmed both in Muse's `evidence/muse10-asset-package.json` (lines 25–28, 271–301) and live in Phase 4 (`qa-checker-1024` converted to `512×512` WebP exported with `originalFilename: "tex-qa-checker-1024-512x512.webp"`, `derivedFrom: "tex-qa-checker-1024-512x512.webp"`, `format: "WEBP"`, `sizeBytes: 2274`, `width: 1024`, `height: 1024`).
- **Reproduction:**
  1. Upload a `1024×1024` PNG, convert it to `512` WebP via `Prepare → Convert selected texture entry`.
  2. Click `Export package (MUSE-06 manifest)` and inspect the JSON entry.

### Bug 4 [Medium] — `mergeLibrary()` overwrites local tags, notes, and `VERIFIED` pairing on manifest import; `parseManifest()` leaks `origin:*` tags
- **Location:** `src/library.ts:191, 233-235`
- **Root Cause:**
  1. `mergeLibrary()` merges matching entries (matched by `id` or `name`) via `{ ...inc, id: ex.id, versions: mergedVersions, ..., favorite: ex.favorite || inc.favorite }`, discarding existing `ex.tags`, `ex.note`, `ex.pairedTextureId`, and `ex.pairingStatus` in favor of `inc`.
  2. `parseManifest()` strips `muse10-category:*` from `tags`, but does not strip `origin:*`, causing `origin:procedural` / `origin:external` to appear as user-editable tags after re-import.
  3. Similarly, `parseManifest()` line 198 strips `[MUSE-10]...` from `note` on re-import, but does not strip `Attribution: ...`, causing repeated export→import cycles to duplicate `Attribution:` lines.
- **Evidence:** Reproduced live in Phase 4: adding tag `qa-verified` and `VERIFIED` texture pairing to `Sample rigged character`, then importing `evidence/muse10-asset-package.json`, erased `qa-verified`, reset pairing to `(none) / UNKNOWN`, and added visible tag `origin:procedural` (see Screenshot 4).
- **Reproduction:**
  1. Load `Procedural: Sample rigged character`, add a custom tag and verify a texture pairing.
  2. Click `Import manifest` and import `evidence/muse10-asset-package.json`.
  3. Re-select `Sample rigged character` → `Entry` tab: custom tag and `VERIFIED` pairing are gone.

### Bug 5 [Medium] — All three Node helper scripts fail on Windows
- **Location:** `scripts/build-standalone.mjs:3`, `scripts/generate-samples.mjs:7-11,27`, `scripts/verify.mjs:14,22,29,34`
- **Root Cause:**
  - `scripts/build-standalone.mjs` calls `spawnSync('npx', ...)` without `shell: true` (or `npx.cmd`), returning `{ status: null, error: ENOENT }` and exiting silently with code `1`.
  - `scripts/generate-samples.mjs` fails with `Error: spawn npx ENOENT` (and uses `new URL('..', import.meta.url).pathname`, `process.kill(-server.pid)`, and Linux Playwright path `.cache/ms-playwright/chromium-1254/chrome-linux64/chrome`).
  - `scripts/verify.mjs` crashes immediately at line 17 with `ENOENT: mkdir 'C:\C:\Users\...\screenshots'` because `resolve(new URL('..', import.meta.url).pathname)` prepends a leading `/` before `C:/` on Windows (should use `fileURLToPath(new URL('..', import.meta.url))`).
- **Reproduction:** On Windows, run `npm run standalone`, `npm run generate-samples`, or `npm run verify`.

### Bug 6 [Low] — Animation scrubber and timestamp do not reset when switching to a non-animated asset
- **Location:** `src/main.ts:72-86` (`showRoot()`)
- **Root Cause:** When loading an asset with `clips.length === 0`, `showRoot()` resets `#anim-select` to `no clips` and sets `action = null`, but never resets `#anim-scrub.value` to `"0"` or `#anim-time.textContent` to `"0.00s"`.
- **Evidence:** Observed live in Phase 2 & 3 (Screenshots 2 and 3 both show `no clips` next to stale `0.80s / 1.60s` and mid-track scrubber).

### Bug 7 [Low] — `loadEntry()` drops `expectAnimation` validation check; category edits do not re-validate
- **Location:** `src/main.ts:136, 182, 415`
- **Details:** On import (`line 136`), characters and animations validate with `expectAnimation: true`, but `loadEntry()` (`line 182`) passes only `{ expectSkeleton: entry.category === 'character' }`, changing a non-animated character's `Animation availability` from `FAIL` to `WARNING` on click. Changing `#entry-category` (`line 415`) does not trigger re-validation.

### Bug 8 [Low] — Edge cases in `Prepare` tab & resource cleanup
- **Location:** `src/main.ts:150, 186, 293-327`
- **Details:**
  - `URL.createObjectURL()` for texture previews is never revoked (`URL.revokeObjectURL`).
  - `convertSelectedTexture()` reads `e.versions[e.versions.length - 1]`, so converting a texture twice resizes the previous derivative rather than v1 original.
  - `exportCurrentGLB()` does not block texture entries, allowing a user to export the 3D preview quad plane as a `.glb` version on a texture asset.

### Bug 9 [Low] — Missing `.gitignore` at repository root & npm audit warnings
- **Details:**
  - Repository root has no `.gitignore`; running `npm ci`, `npm run build`, `npm run standalone`, or `npm run verify` leaves untracked `node_modules/`, `dist/`, `dist-standalone/`, and build outputs in `git status`.
  - `npm ci` reported 6 audit advisories (3 moderate, 1 high, 2 critical) across dev dependencies, and Vite reports a bundle chunk warning (`684.45 kB > 500 kB`).

---

## 5. Visual Verification Screenshots (Antigravity Live Browser QA)

All screenshots below were captured independently against `npm run preview` (`http://127.0.0.1:4180/`) using only procedural/synthetic non-proprietary test assets.

### 1. Procedural Character Inspection, Skeleton Helper, and Animation Scrubbing
![Procedural character inspection with skeleton helper and animation scrubbing](./screenshots/01-character-inspect-skeleton.png)

### 2. Deliberately Flawed Sample Validation (`FAIL` + `WARNING`) and Stale Animation Scrubber (Bug #6)
![Deliberately flawed sample validation and stale animation scrubber](./screenshots/02-flawed-validation-and-scrubber.png)

### 3. Valid `1024×1024` PNG Texture Triggering False-Positive 3D `Scale & orientation` `FAIL` (Bug #1)
![Valid 1024x1024 PNG failing 3D scale check](./screenshots/03-texture-1024-scale-fail-bug.png)

### 4. Real Reload Persistence (`localStorage` + `IndexedDB`) and `mergeLibrary()` Overwrite / `origin:*` Tag Leak (Bug #4)
![Post-reload character restored from IndexedDB showing merge overwrite and origin tag leak](./screenshots/04-reload-persistence-and-merge-bug.png)
