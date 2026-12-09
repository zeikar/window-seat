# Verification map

Each item of the verification checklist in [PLAN.md section 10](PLAN.md#10-verification-checklist)
maps here to the tests or manual steps that verify it. A unit test
([src/verification.test.ts](../src/verification.test.ts)) fails when a file or test cited below
goes missing or is skipped or conditional, when a row cites nothing although it is not pending,
or when the table stops having exactly one row per checklist item.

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
    cite a skipped or conditional test.
- **Evidence** is one or more entries separated by `<br>`, each optionally in backticks:
  - `test: <path> › <title>` cites a test by its repository-relative file and its literal title.
    For a test inside `describe` blocks, list every enclosing describe title, outermost first:
    `test: <path> › <describe> › <title>`. The guard checks the citation as a path: the file
    must have an `it(…)` / `test(…)` with that literal title inside exactly those
    `describe(…)` / `test.describe(…)` blocks, in that order, and no others. On a row that is not
    pending, the test must not be skipped or conditional: neither it nor an enclosing describe
    may be `.skip`, `.todo`, `.fixme`, `.skipIf(…)` or `.runIf(…)`. Titles built at run time
    (`.each` / `.for` format strings, templates with `${…}`, a describe with a computed title)
    can't be cited, nor can a test inside such a describe; cite a test with a literal title.
  - `manual: <step>` describes a manual check.

## Map

| Item | Status | Evidence |
|---|---|---|
| The ride starts on page load with no interaction. | covered | `test: e2e/carriage.spec.ts › the ride starts on load with no interaction, and distance increases`<br>`test: e2e/world.spec.ts › the ride moves the world on its own when not frozen` |
| Near, middle and far layers move at different speeds, and nothing pops in or out at chunk edges. | covered | `test: src/render/World.test.ts › World › moves near > middle > far > clouds across the screen as the train runs`<br>`test: e2e/world.spec.ts › the scenery moves through the window while the interior holds still`<br>`test: src/world/generate.test.ts › continuity across chunk boundaries › joins ridge silhouettes exactly`<br>`test: src/world/generate.test.ts › continuity across chunk boundaries › tiles every ground row across chunks without gaps`<br>`test: src/world/generate.test.ts › continuity across chunk boundaries › joins the embankment profile and fence rails across boundaries`<br>`test: src/world/generate.test.ts › continuity across chunk boundaries › ends each chunk's last wire span at the next chunk's first pole`<br>`test: src/render/World.test.ts › World › builds far ridges straight from the chunk descriptions, joined across far chunks`<br>`test: src/render/World.test.ts › World › sits one eye height below the camera, the track across the aisle, and streams as wide as each band is deep`<br>`test: src/render/ChunkStreamer.test.ts › chunk streaming › builds the far band ahead over the whole far view, so ridges never pop in`<br>`manual: open https://zeikar.dev/window-seat/ and watch the window for a few minutes: the poles and fence pass fastest, the paddies slower, the ridges slowest, and nothing appears or vanishes inside the window` |
| The same seed in the URL produces the same line. | covered | `test: src/world/generate.test.ts › generateChunk › gives deep-equal descriptions for the same (seed, index) regardless of generation order`<br>`test: src/world/generate.test.ts › generateChunk › gives a different line for a different seed`<br>`test: src/render/World.test.ts › World › builds the same meshes for the same seed and distance, and different ones for another seed`<br>`test: src/seed.test.ts › seed in the URL › uses ?seed= when present, and leaves the URL alone`<br>`test: src/seed.test.ts › seed in the URL › picks a seed without one and writes it into the URL, keeping the other parameters`<br>`test: e2e/world.spec.ts › loading without a seed writes ?seed= into the URL, and reloading it renders the same line`<br>`test: e2e/world.spec.ts › the same seed and freeze distance render the same frame; another seed differs` |
| Refresh-rate independence: feeding the ride update `dt = 1/60` 60 times and `dt = 1/120` 120 times gives the same distance within tolerance. | covered | `test: src/sim/Ride.test.ts › Ride › gives the same distance at 60 Hz and 120 Hz while cruising`<br>`test: src/sim/Ride.test.ts › Ride › gives the same distance and speed at 60 Hz and 120 Hz while easing` |
| Coming back to a tab hidden for a long time doesn't jump the world. | covered | `test: e2e/engine.spec.ts › a tab hidden for a long time comes back without the world jumping`<br>`test: src/render/frameClock.test.ts › FrameClock › skips while stopped and resumes after a long hide without a jump`<br>`test: src/render/frameClock.test.ts › FrameClock › caps dt at 0.1 s`<br>`manual: open the site, switch to another tab for a few minutes, switch back, and check the view carries on from where it was without a jump` |
| The train stops at stations with the window inside the platform, never past its end. | pending: Phase 2 |  |
| No generated object intersects the track or the train's path. | partial: Phase 2 | `test: src/world/gauge.test.ts › structure gauge › keeps every footprint out of the structure gauge, over many seeds and chunks`<br>`test: src/world/gauge.test.ts › structure gauge › has footprints from every object array of the chunk description`<br>`test: src/world/generate.test.ts › Phase 1 content and the line features › stands no pole or fence post inside a station, tunnel, bridge or crossing`<br>`test: src/world/villages.test.ts › villages › keeps every house, vending machine and tree out of the structure gauge, over many seeds`<br>`test: src/world/villages.test.ts › villages › keep off station platforms and forecourts, crossing roads, tunnels and bridges`<br>`test: src/render/Carriage.test.ts › Carriage › stays inside the carriage body, clear of the track envelope and well in front of the eye` |
| Fullscreen, pause, speed change, time setting and keyboard shortcuts work. | partial: Phase 3 | `test: e2e/controls.spec.ts › Space toggles pause: the distance freezes, then advances again`<br>`test: e2e/controls.spec.ts › the pause button toggles once, and Space on the focused button toggles once more`<br>`test: e2e/controls.spec.ts › Up / Down and the speed buttons change the target speed within the limits`<br>`test: e2e/controls.spec.ts › the speed controls drive the train: it speeds up to a higher target and slows to a lower one`<br>`test: e2e/controls.spec.ts › fullscreen › F and the button call requestFullscreen / exitFullscreen`<br>`test: e2e/controls.spec.ts › fullscreen › the button is hidden where the Fullscreen API is missing`<br>`test: src/ui/controls.test.ts › keyAction › maps Space, F and the arrows`<br>`test: src/ui/controls.test.ts › keyAction › matches F by the physical key on other layouts, but not while an IME composes`<br>`test: src/ui/controls.test.ts › stepSpeed › never leaves the limits, and stepping back from a limit works`<br>`test: src/ui/controls.test.ts › fullscreenControl › requests fullscreen when not in it, and exits when in it`<br>`test: src/sim/Ride.test.ts › Ride › holds distance and speed constant while paused, then continues`<br>`manual: on the live site, press F to enter and leave fullscreen for real (the e2e test stubs the Fullscreen API)` |
| UI and cursor hide without input and come back on input. | covered | `test: e2e/controls.spec.ts › the UI and the cursor hide after 2.5 s without input and return on input`<br>`test: e2e/controls.spec.ts › the UI stays up while a keyboard user has focus in it or the mouse rests on it`<br>`test: src/ui/controls.test.ts › IdleTimer › starts visible and hides after the delay without input`<br>`test: src/ui/controls.test.ts › IdleTimer › shows on activity and restarts the countdown from the last input`<br>`test: src/ui/controls.test.ts › controls stylesheet › hides the cursor with the controls` |
| The screen stays on while riding, and the Wake Lock is released on pause. | covered | `test: e2e/controls.spec.ts › wake lock › held while riding and visible; released on pause; re-requested on resume and return`<br>`test: e2e/controls.spec.ts › wake lock › a rejected request is logged, not thrown`<br>`test: src/ui/wakeLock.test.ts › ScreenWakeLock › requests a lock while riding and visible, and releases it on pause`<br>`test: src/ui/wakeLock.test.ts › ScreenWakeLock › does not request while hidden, and re-requests on return to visibility`<br>`test: src/ui/wakeLock.test.ts › ScreenWakeLock › requests again at once when the browser releases a lock still wanted`<br>`test: src/ui/wakeLock.test.ts › installWakeLock › follows the page visibility`<br>`manual: on a laptop or phone with a short screen timeout, leave the ride running past the timeout and check the screen stays on, then pause and check it dims as usual (the e2e test stubs the Wake Lock API)` |
| With reduced motion set, the ride starts slower without sway. | covered | `test: e2e/controls.spec.ts › reduced motion › starts slower, without sway, with fewer near poles, and Up still raises the speed`<br>`test: e2e/controls.spec.ts › reduced motion › without the preference, the ride starts at cruise speed with sway and every near pole`<br>`test: e2e/controls.spec.ts › reduced motion › turning the preference on mid-ride stops the sway and thins the poles, and off brings them back`<br>`test: src/motion.test.ts › motion preferences › under reduced motion starts slower, without sway, with fewer near poles`<br>`test: src/sim/sway.test.ts › sway › gives zero offset at any speed when disabled`<br>`test: src/render/Carriage.test.ts › Carriage › sways with speed, holds still at rest or with sway off, and never turns its heading` |
| The aspect ratio is correct after resizing. | covered | `test: e2e/engine.spec.ts › resizing keeps the canvas on the viewport and the camera aspect at width / height`<br>`test: e2e/engine.spec.ts › on a 3x display › the pixel ratio is capped at 2` |
| After 30 minutes, heap, frame time and renderer resource counts have not drifted. | pending: Phase 3 | `test: e2e/world.spec.ts › fast-forwarding several kilometres leaves renderer resources at a steady level`<br>`test: src/render/World.test.ts › World › recycles its slots: chunk churn over many kilometres adds no geometry, material or mesh`<br>`test: src/render/bake.test.ts › baked textures › are baked once at startup and reused by every material, never re-baked per frame` |
| Asset paths, including the font subset, resolve at `https://zeikar.dev/window-seat/`. | partial: Phase 2 | `test: scripts/check-base-paths.test.ts › the production build › passes the base-path check`<br>`test: scripts/check-base-paths.test.ts › checkBasePaths › fails on a URL under the base that points at a missing file`<br>`test: src/build.test.ts › build › references every asset in index.html under the /window-seat/ base`<br>`test: e2e/smoke.spec.ts › loads under /window-seat/ with a WebGL2 canvas`<br>`test: scripts/check-base-paths.test.ts › the production build › emits the station-name font subset and resolves its URL under /window-seat/`<br>`test: e2e/fonts.spec.ts › loads the station-name font subset under /window-seat/`<br>`manual: after a deploy, open https://zeikar.dev/window-seat/ with the browser's network panel open and check that every request succeeds` |

## Notes

- **Phase 1 is complete.** Every checklist item in Phase 1's scope cites tests that run in CI:
  the unit tests (`npm test`) and the Playwright e2e tests (`npm run test:e2e`, Chromium with
  SwiftShader). The e2e tests stub the Fullscreen and Wake Lock APIs and the page visibility, so
  the manual steps above check the real browser behaviour on a device.
- **Out of Phase 1.** Station stops come in Phase 2 (the font subset for their name boards is
  built and its asset path checked, but no board draws with it yet), as does keeping every later
  object (stations, crossings, villages, tunnels) clear of the track; the structure-gauge tests
  above check a footprint of everything generated so far (poles, wires, fence posts and rails,
  ground strips, ridges) against the gauge, the swept car body plus the track bed, and the
  carriage itself stays inside the car body. Each later object adds its footprints to
  src/world/gauge.ts, and a test fails if a description array has none. The time setting (in the
  controls row) and the 30-minute soak come in Phase 3. The tests cited on the soak row show part
  of it already: chunk churn over many kilometres adds no renderer resources, and textures are
  baked once.
