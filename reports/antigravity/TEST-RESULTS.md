# Antigravity Independent Test Results — MUSE-10 FEZ Asset Workflow Studio

- **Repository:** `https://github.com/dannykwan6-code/fez-asset-workflow-studio.git`
- **Commit Tested:** `930098f9d74d210f7b35632564fdf3337716fc6d` (`main`)
- **Version:** `0.1.0`
- **QA Branch:** `qa/antigravity-muse10-review`
- **Execution Date:** 2026-12-16
- **Environment:**
  - OS: Windows (PowerShell 5.1)
  - Node.js: `v24.22.1`
  - npm: `11.19.1`
  - Git: `2.53.0.windows.1`
  - Sibling `../fez-asset-browser` (MUSE-06): **Not present on host**
  - External binary samples (`samples/external/Fox.glb`, `samples/external/Avocado_baseColor.png`): **Not present in GitHub repo**

---

## 1. CLI & Build Test Matrix

| # | Command Executed | Exit Code | Result | Observed Details |
| --- | --- | --- | --- | --- |
| 1 | `npm ci` | `0` | **PASS** | Added 65 packages cleanly in 50s; `package-lock.json` unmodified. Reported 6 audit vulnerabilities (3 moderate, 1 high, 2 critical). |
| 2 | `npm run typecheck` (`tsc --noEmit`) | `0` | **PASS** | Zero TypeScript errors. |
| 3 | `npm test` (`vitest run`) | `0` | **PARTIAL (23 passed / 2 skipped / 25 total)** | `tests/workflow.test.ts`: **23/23 PASS** (160ms). `tests/muse06-compat.test.ts`: **2/2 SKIPPED** (`../fez-asset-browser/src/catalog.ts` not present). |
| 4 | `npm run build` (`tsc --noEmit && vite build`) | `0` | **PASS** | Built in 4.79s: `dist/index.html` (6.78 kB), `dist/assets/index-BBFg1HwC.css` (2.96 kB), `dist/assets/index-CTItVJ3d.js` (684.45 kB; Vite chunk > 500 kB warning). |
| 5 | `npm run standalone` (`node scripts/build-standalone.mjs`) | `1` | **FAIL (Windows bug)** | Silent exit 1. Diagnostic confirmed `spawnSync('npx', ...)` returned `{ status: null, error: 'ENOENT', message: 'spawnSync npx ENOENT' }`. |
| 6 | `npx vite build --config vite.standalone.config.ts` | `0` | **PASS** | Underlying Vite standalone config builds cleanly in 4.01s (`dist-standalone/index.html` 6.79 kB, CSS 2.96 kB, JS 684.45 kB). Confirms failure in #5 is specific to `scripts/build-standalone.mjs`. |
| 7 | `npm run generate-samples` (`node scripts/generate-samples.mjs`) | `1` | **FAIL (Windows bug)** | Unhandled `Error: spawn npx ENOENT` at `ChildProcess._handle.onexit`. Script also uses POSIX `URL.pathname`, `process.kill(-server.pid)`, and hardcoded Linux Chromium path. |
| 8 | `npm run verify` (`node scripts/verify.mjs`) | `1` | **FAIL (Windows bug)** | Crashed at line 17: `Error: ENOENT: no such file or directory, mkdir 'C:\C:\Users\itsupport\Documents\fez-asset-workflow-studio\screenshots'`. Also depends on omitted external samples and missing `../fez-asset-browser/dist`. |

---

## 2. Vitest Unit Test Breakdown (`npx vitest run --reporter=verbose`)

- **Executed:** `23` passed, `2` skipped, `0` failed (`25` total, duration `1.47s`).

### Executed & Passed — `tests/workflow.test.ts` (23/23)
1. `validation boundaries (both sides) > healthy model passes all` — PASS
2. `validation boundaries (both sides) > invalid file FAILs and short-circuits` — PASS
3. `validation boundaries (both sides) > triangles: at warn=PASS, warn+1=WARNING, at fail=WARNING, fail+1=FAIL` — PASS
4. `validation boundaries (both sides) > texture dims: 2048 PASS, 2049..4096 WARNING, 4097 FAIL, NPOT WARNING` — PASS
5. `validation boundaries (both sides) > scale: 100 PASS, 101 WARNING, 1000 WARNING, 1001 FAIL, 0 FAIL, tiny WARNING` — PASS
6. `validation boundaries (both sides) > file size boundaries` — PASS
7. `validation boundaries (both sides) > missing texture / external ref FAILs; missing UVs WARNING; empty mesh FAIL` — PASS
8. `validation boundaries (both sides) > no skeleton/animation: WARNING by default, FAIL when expected` — PASS
9. `validation boundaries (both sides) > degenerate ratio boundaries` — PASS
10. `library: versions, pairing, search > re-import appends version, retains old SHA, duplicate deduped` — PASS
11. `library: versions, pairing, search > processed version keeps original SHA separate from derivative SHA` — PASS
12. `library: versions, pairing, search > name-similarity pairing is CANDIDATE, never VERIFIED (negative control)` — PASS
13. `library: versions, pairing, search > search/filter/favorite/category` — PASS
14. `library: versions, pairing, search > suggestName prefixes by category, idempotent` — PASS
15. `manifest export/import round-trip + negative controls > export carries MUSE-06 core + muse10 extension; armor maps to unknown+tag` — PASS
16. `manifest export/import round-trip + negative controls > round-trip restores category/origin/attribution/versions/pairing` — PASS
17. `manifest export/import round-trip + negative controls > corrupted manifest FAILs / errors (negative controls)` — PASS
18. `manifest export/import round-trip + negative controls > declared pairing without status becomes CANDIDATE, not VERIFIED` — PASS
19. `manifest export/import round-trip + negative controls > MUSE-06 core versions omit original-only (attach must not dedupe-block)` — PASS
20. `manifest export/import round-trip + negative controls > merge does not silently overwrite versions` — PASS
21. `prepare + sha > resizedDims boundaries + POT` — PASS
22. `prepare + sha > batch: one failure does not abort queue` — PASS
23. `prepare + sha > sha256 known vector + validator` — PASS

### Skipped — `tests/muse06-compat.test.ts` (2/2)
- `MUSE-06 (fez-asset-browser) parser compatibility (read-only)` — **SKIPPED** (`../fez-asset-browser/src/catalog.ts` not present on this machine). Not claimed as passed.

---

## 3. Live Browser Verification Results (`http://127.0.0.1:4180/`)

- **Server:** `npm run preview` (`vite preview --port 4180 --host 127.0.0.1`) serving the freshly built `dist/`.
- **Host-verified origin:** `http://127.0.0.1:4180` (0 blocked origins).
- **Console / Page Errors:** Only one benign browser notice (`ResizeObserver loop completed with undelivered notifications.`) upon viewport resize; **0 uncaught JavaScript errors** across all 4 phases.

### Phase 1 — Initial Load, Procedural Character, Skeleton, Animation, Wireframe
| Check | Result | Observed Evidence |
| --- | --- | --- |
| Initial empty load | **PASS** | HTTP 200; `#library-count`: `0 / 0 assets`; `#status-bar`: `Ready. Load a procedural/external sample or open a GLB/glTF/texture.` |
| Load `[data-sample="character"]` | **PASS** | `sample-character.glb` (17,972 B), `0.760 × 1.960 × 0.760`, 2 meshes (`body (skinned)`, `head-mesh`), 165 verts, 180 tris, 5 bones (`hips → spine → head, armL, armR`), clips `wave (1.60s)` & `idle (2.00s)`. |
| Character Validate tab | **PASS** | `PASS · PASS 10 / WARNING 0 / FAIL 0`. |
| Skeleton helper (`#toggle-skeleton`) | **PASS** | Skeleton lines visible over 3D character mesh (`screenshots/01-character-inspect-skeleton.png`). |
| Animation Play / Pause / Scrub | **PASS** | Play advanced `0.00s` → `1.42s / 1.60s`; Pause halted playback; scrubbing `#anim-scrub` to `500` set `0.80s / 1.60s`. |
| Wireframe toggle (`#toggle-wire`) | **PASS** | Toggled on/off with zero errors. |

### Phase 2 — Weapon, Environment, External Sample Buttons, Deliberately Flawed Sample
| Check | Result | Observed Evidence |
| --- | --- | --- |
| Load `[data-sample="weapon"]` | **PASS** | `sample-weapon.glb` (10,048 B), 56 tris, 115 verts, `WARNING · PASS 8 / WARNING 2 / FAIL 0` (no skeleton/animation). |
| Load `[data-sample="environment"]` | **PASS** | `sample-environment.glb` (10,980 B), 48 tris, 96 verts, `WARNING · PASS 8 / WARNING 2 / FAIL 0` (no skeleton/animation). |
| Click `[data-external="Fox.glb"]` (fresh clone) | **FAIL (Bug #2)** | `GET /samples/external/Fox.glb` returned HTTP `200 OK` (`text/html`, Vite SPA fallback); added broken `Fox.glb` entry with `FAIL` (`Unexpected token '<', "<!doctype "... is not valid JSON`). |
| Click `[data-external="Avocado_baseColor.png"]` (fresh clone) | **FAIL (Bug #2)** | `GET /samples/external/Avocado_baseColor.png` returned HTTP `200 OK` (`text/html`); `#status-bar` showed `InvalidStateError: The source image could not be decoded.` instead of missing-sample guidance. |
| Load `[data-sample="flawed"]` + Validate tab | **PASS** | `sample-flawed.glb` (4,412 B), `FAIL · PASS 5 / WARNING 4 / FAIL 1`: Scale `1200.00 > 1000` (`FAIL`), Missing UVs (`WARNING`), NPOT `300×180` (`WARNING`), No skeleton/animation (`WARNING`). Screenshot: `screenshots/02-flawed-validation-and-scrubber.png`. |
| Animation bar reset on non-animated switch | **FAIL (Bug #6)** | `#anim-select` switched to `no clips`, but `#anim-time` remained `0.80s / 1.60s` and scrubber stayed at `501`. |

### Phase 3 — Synthetic `1024×1024` PNG Texture Upload & Validation
| Check | Result | Observed Evidence |
| --- | --- | --- |
| Upload `qa-checker-1024.png` (18,535 B) via `#file-picker` | **PASS** | Imported as `texture`, rendered cleanly on 3D preview plane; `Inspect` showed `1024.000 × 1024.000 × 0.000`. |
| Validate `qa-checker-1024.png` | **FAIL (Bug #1)** | `Texture dimensions` was `PASS` (`1024×1024`), but `Scale & orientation` was `FAIL` (`Largest dimension 1024.00 > 1000 (fail) — likely unit error (cm vs m?)`), making overall status `FAIL · PASS 4 / WARNING 0 / FAIL 1`. Screenshot: `screenshots/03-texture-1024-scale-fail-bug.png`. |

### Phase 4 — Prepare (Texture Convert + GLB Export), Pairing, Manifest Export/Import, Reload Persistence
| Check | Result | Observed Evidence |
| --- | --- | --- |
| Texture convert (`512`, `image/webp`) | **PASS** | Downloaded `tex-qa-checker-1024-512x512.webp` (2,274 B). Entry `v1` kept `original SHA-256: 7346aa4b...` (`derivative: none`); `v2` added `derivative SHA-256: 4b20e34c...` alongside unchanged `original SHA-256`. |
| Favorite + tag (`qa-verified`) | **PASS** | `#btn-favorite` → `★ Favorited`; tag `qa-verified` rendered in `#tag-list`. |
| Manual pairing + explicit verify | **PASS** | Selecting `qa-checker-1024` set `#entry-pairing-status` to `CANDIDATE` (not auto-verified); clicking `#btn-verify-pairing` changed it to `VERIFIED`. |
| GLB export (`#btn-export-glb`) | **PASS** | Downloaded `char-Sample-rigged-character-procedural-SAMPLE-NOT-FEZ-prepared.glb` (18,224 B); added `v2` with separate `derivative SHA-256: 35d4b4cb...` and preserved `original SHA-256: c444c15e...`. |
| Package manifest export (`#btn-export-manifest`) | **PARTIAL (Bug #3)** | Downloaded valid JSON (36,958 B, 6 entries). Confirmed `originalFilename` and `derivedFrom` both set to v2 derivative filenames (`tex-qa-checker-1024-512x512.webp` / `char-...-prepared.glb`), and `qa-checker-1024` top-level `width`/`height` remained `1024×1024` despite `format: "WEBP"`, `sizeBytes: 2274`. |
| Import `evidence/muse10-asset-package.json` via `#manifest-picker` | **PARTIAL (Bug #4)** | Imported 6 entries (`9 / 9 assets` total) and preserved v1+v2 version list, **but** `mergeLibrary()` silently wiped `Sample rigged character`'s local tag `qa-verified` and `VERIFIED` pairing, and `parseManifest()` exposed `origin:procedural` as a user tag. |
| Real page reload (`page.reload()`) | **PASS** | Restored `9 / 9 assets` from `localStorage`; `★ Favorited`, `v1`/`v2` SHAs, and 3D character mesh blob (from `IndexedDB`) all survived reload. Screenshot: `screenshots/04-reload-persistence-and-merge-bug.png`. |

---

## 4. Static Audit of Committed `evidence/muse10-asset-package.json`

Read-only inspection of Muse's committed `evidence/muse10-asset-package.json` (`format: "fez-asset-browser-catalog"`, `version: 1`, 6 entries) independently corroborated Bugs #1 and #3 in Muse's own prior run:
- `External GLB — Fox`: `originalFilename` and `derivedFrom` both equal `"char-External-GLB-Fox-Khronos-glTF-Sample-Assets-CC0-model-CC-BY-riganimation-prepared.glb"` instead of `muse10.versions[0].filename` (`"Fox.glb"`).
- `External PNG texture — Avocado baseColor`: `originalFilename` and `derivedFrom` both equal `"tex-External-PNG-texture-Avocado-baseColor-Khronos-CC0-512x512.webp"` instead of `"Avocado_baseColor.png"`; `sizeBytes: 16424` and `format: "WEBP"` (v2) are paired with `width: 2048, height: 2048` (v1); and `muse10.validation.overall` is `"FAIL"` due to `scale: Largest dimension 2048.00 > 1000 (fail) — likely unit error (cm vs m?)`.

---

## 5. Tests Not Executed (Explicit Exclusions)

The following items from Muse's `TEST-REPORT.md` were **not** executed and are **not** claimed as verified:
1. `tests/muse06-compat.test.ts` (2 tests) — skipped because `../fez-asset-browser/src/catalog.ts` is absent on this host.
2. Live MUSE-06 (`fez-asset-browser`) UI import + file-attach round-trip (`scripts/verify.mjs` checks 16–20) — `../fez-asset-browser/dist` is absent on this host.
3. Live loading of Khronos `Fox.glb` and `Avocado_baseColor.png` binary files — binary sample files are omitted from the GitHub repository.
4. Offline `file://` standalone HTML browser test — `npm run standalone` failed on Windows (Bug #5).
5. Batch file-chooser multi-GLB import (`#btn-batch`) — `npm run generate-samples` failed on Windows (Bug #5); unit-level batch failure isolation was verified in `tests/workflow.test.ts` (`batch: one failure does not abort queue`).
