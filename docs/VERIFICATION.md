# Verification map

Each item of the verification checklist in [PLAN.md section 10](PLAN.md#10-verification-checklist)
maps here to the tests or manual steps that verify it. A unit test
([src/verification.test.ts](../src/verification.test.ts)) fails when a file or test cited below
goes missing or is skipped, when a row cites nothing although it is not pending, or when the
table stops having exactly one row per checklist item.

## Format

The guard reads the table below, so keep to this format:

- **Item** is the checklist item's text exactly as in PLAN.md (whitespace aside).
- **Status** is one of:
  - `covered`: verified now; cites at least one test, and may add manual steps.
  - `manual`: verified by the manual steps cited only.
  - `partial: Phase N`: the part in scope now is verified by the evidence cited; the rest comes
    in Phase N.
  - `pending: Phase N` or `pending: #N`: not verified yet; it comes in Phase N, or with issue #N.
    The row may cite partial evidence, and the guard still checks what it cites, though it may
    cite a skipped test.
- **Evidence** is one or more entries separated by `<br>`, each optionally in backticks:
  - `test: <path> › <title>` cites a test by its repository-relative file and its literal title.
    For a test inside `describe` blocks, list every enclosing describe title, outermost first:
    `test: <path> › <describe> › <title>`. The guard checks the citation as a path: the file
    must have an `it(…)` / `test(…)` with that literal title inside exactly those
    `describe(…)` / `test.describe(…)` blocks, in that order, and no others. On a row that is not
    pending, the test must not be skipped: neither it nor an enclosing describe may be `.skip`,
    `.todo` or `.fixme`. Titles built at run time (`it.each`, templates with `${…}`, a describe
    with a computed title) can't be cited; cite a test with a literal title.
  - `manual: <step>` describes a manual check.

## Map

| Item | Status | Evidence |
|---|---|---|
| The ride starts on page load with no interaction. | pending: #7 | |
| Near, middle and far layers move at different speeds, and nothing pops in or out at chunk edges. | pending: #8 | `test: src/world/generate.test.ts › continuity across chunk boundaries › joins ridge silhouettes exactly`<br>`test: src/world/generate.test.ts › continuity across chunk boundaries › tiles every ground row across chunks without gaps`<br>`test: src/world/generate.test.ts › continuity across chunk boundaries › joins the embankment profile and fence rails across boundaries` |
| The same seed in the URL produces the same line. | pending: #8 | `test: src/world/generate.test.ts › generateChunk › gives deep-equal descriptions for the same (seed, index) regardless of generation order`<br>`test: src/world/generate.test.ts › generateChunk › gives a different line for a different seed` |
| Refresh-rate independence: feeding the ride update `dt = 1/60` 60 times and `dt = 1/120` 120 times gives the same distance within tolerance. | covered | `test: src/sim/Ride.test.ts › Ride › gives the same distance at 60 Hz and 120 Hz while cruising`<br>`test: src/sim/Ride.test.ts › Ride › gives the same distance and speed at 60 Hz and 120 Hz while easing` |
| Coming back to a tab hidden for a long time doesn't jump the world. | pending: #7 | `test: src/render/frameClock.test.ts › FrameClock › skips while stopped and resumes after a long hide without a jump`<br>`test: src/render/frameClock.test.ts › FrameClock › caps dt at 0.1 s`<br>`manual: open the site, switch to another tab for a few minutes, switch back, and check the view carries on from where it was without a jump` |
| The train stops at stations with the window inside the platform, never past its end. | pending: Phase 2 | |
| No generated object intersects the track or the train's path. | partial: Phase 2 | `test: src/world/generate.test.ts › track clearance › keeps every pole, fence post, ground strip, and ridge outside the clearance envelope` |
| Fullscreen, pause, speed change, time setting and keyboard shortcuts work. | pending: #9 | |
| UI and cursor hide without input and come back on input. | pending: #9 | |
| The screen stays on while riding, and the Wake Lock is released on pause. | pending: #9 | |
| With reduced motion set, the ride starts slower without sway. | pending: #9 | |
| The aspect ratio is correct after resizing. | covered | `test: e2e/engine.spec.ts › resizing keeps the canvas on the viewport and the camera aspect at width / height` |
| After 30 minutes, heap, frame time and renderer resource counts have not drifted. | pending: Phase 3 | |
| Asset paths, including the font subset, resolve at `https://zeikar.dev/window-seat/`. | partial: Phase 2 | `test: scripts/check-base-paths.test.ts › the production build › passes the base-path check`<br>`test: scripts/check-base-paths.test.ts › checkBasePaths › fails on a URL under the base that points at a missing file`<br>`test: src/build.test.ts › build › references every asset in index.html under the /window-seat/ base`<br>`test: e2e/smoke.spec.ts › loads under /window-seat/ with a WebGL2 canvas`<br>`manual: after a deploy, open https://zeikar.dev/window-seat/ with the browser's network panel open and check that every request succeeds` |

## Notes

- **Out of Phase 1.** Station stops and the font subset (there is no font yet) come in Phase 2,
  as does keeping every later object (stations, crossings, villages, tunnels) clear of the track;
  the clearance test above covers what Phase 1 generates: poles, wires, fence posts, ground strips
  and ridges. The time setting and the 30-minute soak come in Phase 3.
- **Pending issues.** The ride starting on load, the sway, and driving the world from the frame
  clock come with #7; chunk streaming, the seed in the URL, layer speeds and determinism
  screenshots with #8; the controls, auto-hide, Wake Lock and reduced motion with #9. The tests
  cited on these rows already show part of it: the generator tests that chunks join without gaps
  and that a seed gives the same chunk descriptions, and the frame clock tests that the clock
  itself resumes after a long hide without a jump.
