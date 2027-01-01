# Verification map

Each item of the verification checklist in [PLAN.md section 10](PLAN.md#10-verification-checklist)
maps here to the tests or manual steps that verify it. A unit test
([src/verification.test.ts](../src/verification.test.ts)) fails when a file or test cited below
goes missing or is skipped, conditional or expected to fail, when a row cites nothing although it
is not pending, or when the table stops having exactly one row per checklist item.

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
    cite a skipped, conditional or expected-to-fail test.
- **Evidence** is one or more entries separated by `<br>`, each optionally in backticks:
  - `test: <path> › <title>` cites a test by its repository-relative file and its literal title.
    For a test inside `describe` blocks, list every enclosing describe title, outermost first:
    `test: <path> › <describe> › <title>`. The guard checks the citation as a path: the file
    must have an `it(…)` / `test(…)` with that literal title inside exactly those
    `describe(…)` / `test.describe(…)` blocks, in that order, and no others. On a row that is not
    pending, the test must not be skipped, conditional or expected to fail: neither it nor an
    enclosing describe may be `.skip`, `.todo`, `.fixme`, `.fails`, `.fail`, `.skipIf(…)` or
    `.runIf(…)`, nor hold a `test.skip(…)`, `test.fixme(…)` or `test.fail(…)` annotation, whatever
    its condition (one outside every block counts for the whole file). The guard sees no other
    form (`testInfo.skip()`, Vitest's `{ skip: true }` and `{ fails: true }` options), so don't
    cite a test that uses one. Titles built at run time (`.each` / `.for` format strings, templates with `${…}`, a
    describe with a computed title) can't be cited, nor can a test inside such a describe or one
    with a modifier the guard doesn't know (`describe.shuffle`); cite a test with a literal title.
  - `manual: <step>` describes a manual check.

## Map

| Item | Status | Evidence |
|---|---|---|
| The ride starts on page load with no interaction. | covered | `test: e2e/carriage.spec.ts › the ride starts on load with no interaction, and distance increases`<br>`test: e2e/world.spec.ts › the ride moves the world on its own when not frozen` |
| Near, middle and far layers move at different speeds, and nothing pops in or out at chunk edges. | covered | `test: src/render/World.test.ts › World › moves near > middle > far > clouds across the screen as the train runs`<br>`test: e2e/world.spec.ts › the scenery moves through the window while the interior holds still`<br>`test: src/world/generate.test.ts › continuity across chunk boundaries › joins ridge silhouettes exactly`<br>`test: src/world/generate.test.ts › continuity across chunk boundaries › tiles the middle band across chunks without gaps, round the lanes, farm tracks, ditches and river valleys`<br>`test: src/world/generate.test.ts › continuity across chunk boundaries › joins the embankment profile and fence rails across boundaries`<br>`test: src/world/generate.test.ts › continuity across chunk boundaries › ends each chunk's last wire span at the next chunk's first pole`<br>`test: src/render/World.test.ts › World › builds far ridges straight from the chunk descriptions, joined across far chunks`<br>`test: src/render/World.test.ts › World › sits one eye height below the camera, the track across the aisle, and streams as wide as each band is deep`<br>`test: src/render/ChunkStreamer.test.ts › chunk streaming › builds the far band ahead over the whole far view, so ridges never pop in`<br>`manual: open https://zeikar.dev/window-seat/ and watch the window for a few minutes: the poles and fence pass fastest, the paddies slower, the ridges slowest, and nothing appears or vanishes inside the window` |
| The same seed in the URL produces the same line. | covered | `test: src/world/generate.test.ts › generateChunk › gives deep-equal descriptions for the same (seed, index) regardless of generation order`<br>`test: src/world/generate.test.ts › generateChunk › gives a different line for a different seed`<br>`test: src/render/World.test.ts › World › builds the same meshes for the same seed and distance, and different ones for another seed`<br>`test: src/seed.test.ts › seed in the URL › uses ?seed= when present, and leaves the URL alone`<br>`test: src/seed.test.ts › seed in the URL › picks a seed without one and writes it into the URL, keeping the other parameters`<br>`test: e2e/world.spec.ts › loading without a seed writes ?seed= into the URL, and reloading it renders the same line`<br>`test: e2e/world.spec.ts › the same seed and freeze distance render the same frame; another seed differs` |
| A ride on a line the page picks comes to the sea early on, and a seed in the URL is never replaced. | covered | `test: src/seed.test.ts › a new ride comes to the sea (#344) › within the limit, over 1000 random sequences, by the first seed drawn that does`<br>`test: src/seed.test.ts › a new ride comes to the sea (#344) › as soon as the best one drawn does, where none is within the limit`<br>`test: src/seed.test.ts › a new ride comes to the sea (#344) › but never in place of a seed in the address` |
| Refresh-rate independence: feeding the ride update `dt = 1/60` 60 times and `dt = 1/120` 120 times gives the same distance within tolerance. | covered | `test: src/sim/Ride.test.ts › Ride › gives the same distance at 60 Hz and 120 Hz while cruising`<br>`test: src/sim/Ride.test.ts › Ride › gives the same distance and speed at 60 Hz and 120 Hz while easing`<br>`test: src/render/frameClock.test.ts › FrameClock, the refresh measured (#276) › never takes a 60 Hz display for another, however busy the page is as it is measured`<br>`test: e2e/engine.spec.ts › the ride moves on by even steps on a 144 Hz display, and on a 100 Hz one after a hide (#276)`<br>`manual: on a 75, 90 or 144 Hz display, watch the poles and fences pass: they slide evenly, with no stutter` |
| Coming back to a tab hidden for a long time doesn't jump the world. | covered | `test: e2e/engine.spec.ts › a tab hidden for a long time comes back without the world jumping`<br>`test: src/render/frameClock.test.ts › FrameClock › skips while stopped and resumes after a long hide without a jump`<br>`test: src/render/frameClock.test.ts › FrameClock › caps dt at 0.1 s`<br>`test: e2e/hour.spec.ts › ?quality=medium: heard out of sight, the ride through a passing hour and into the rain draws nothing, and is seen again as it is then (#334)`<br>`test: src/render/LiveHour.test.ts › the live hour › puts nothing in force and draws nothing out of sight, through a passing hour and a weather that comes, and is all there as soon as it is seen (#334)`<br>`test: src/render/Engine.test.ts › Engine › and what is on the canvas (#334) › draws nothing out of sight, however the ride goes on and whatever changes, and where it is now as soon as it is seen`<br>`manual: open the site, switch to another tab for a few minutes, switch back, and check the view carries on from where it was without a jump` |
| The train stops at stations with the window inside the platform, never past its end. | covered | `test: src/sim/Ride.test.ts › station stops › runs through RUNNING, BRAKING, STOPPED, DEPARTING and back to RUNNING at a station`<br>`test: src/sim/Ride.test.ts › station stops › stops with the window centre at the platform middle at dt = 1/60, 1/120 and 0.1, the window inside the platform`<br>`test: src/sim/Ride.test.ts › station stops › never stops past the platform end, from random distances and speeds up to SPEED_MAX (property)`<br>`test: src/sim/Ride.test.ts › station stops › stops beyond the middle with the strongest braking when only that keeps the window on the platform`<br>`test: src/sim/Ride.test.ts › station stops › stops in the right place at the reduced-motion speed`<br>`test: src/sim/Ride.test.ts › station stops › put down anywhere along the line goes on as the ride that came there: braking, or drawing away, near a station (#275)`<br>`test: e2e/controls.spec.ts › a link made at a station (#275) › as the train comes in, it opens braking, and stops there`<br>`test: src/sim/Ride.test.ts › station stops › from where the page opens it, passes a crossing, a village stretch and a tunnel and stops at a station within 300 s, for 200 seeds small and big (Done when, #279)`<br>`test: src/world/line.test.ts › feature schedule › gives every station a platform longer than the train, with the whole window inside it at the stop`<br>`test: e2e/stops.spec.ts › at the first station the ride brakes, stops with the window on the platform, then departs`<br>`test: e2e/stations.spec.ts › frozen at the first stop, the window shows the roof and a legible name board`<br>`test: e2e/line.spec.ts › from load, the first five minutes pass a crossing, a tunnel and a village and stop at a station, the window on the platform` |
| No generated object intersects the track or the train's path. | covered | `test: src/world/gauge.test.ts › structure gauge › keeps every footprint out of the structure gauge, over many seeds and chunks`<br>`test: src/world/gauge.test.ts › structure gauge › has footprints from every object array of the chunk description`<br>`test: src/world/gauge.test.ts › structure gauge › is the car body above the floor, the narrower underframe below it and the track bed`<br>`test: src/world/generate.test.ts › Phase 1 content and the line features › stands no pole or fence post inside a station, tunnel, bridge or crossing`<br>`test: src/world/line.test.ts › feature schedule › puts no crossing inside a tunnel, station or bridge`<br>`test: src/world/stations.test.ts › station props › keep every footprint out of the structure gauge, over many seeds and stations`<br>`test: src/world/loop.test.ts › the passing loop › has nothing standing on it or in its gauge: poles, fence, land, the platform across it and all that stands there`<br>`test: src/world/loop.test.ts › the passing loop › is cut by no crossing, tunnel or bridge, for 200 seeds`<br>`test: src/world/crossings.test.ts › crossing layout › keeps every crossing footprint out of the structure gauge, over many seeds`<br>`test: src/world/villages.test.ts › villages › keeps every house, vending machine and tree out of the structure gauge, over many seeds`<br>`test: src/world/villages.test.ts › villages › keep off station platforms and forecourts, crossing roads, tunnels and bridges`<br>`test: src/world/river.test.ts › river valleys › keep every footprint of a bridge and its valley out of the structure gauge, over many seeds`<br>`test: src/world/coast.test.ts › the coast › keeps every footprint of the beach, the sea and the sea wall out of the structure gauge`<br>`test: src/world/tunnel.test.ts › tunnel footprints › keeps every lining, lamp, portal and hill out of the structure gauge, over many seeds`<br>`test: src/world/meetings.test.ts › where the other train is › keeps clear of our own train and of the platform, on the straight of the loop wherever it can be seen`<br>`test: src/render/otherTrain.test.ts › the other train’s body › keeps the loop’s gauge, clear of the platform, from its front to its tail` |
| Fullscreen, pause, speed change, time and weather settings and keyboard shortcuts work. | covered | `test: e2e/controls.spec.ts › Space toggles pause: the distance freezes, then advances again`<br>`test: e2e/controls.spec.ts › the pause button toggles once, and Space on the focused button toggles once more`<br>`test: e2e/controls.spec.ts › Up / Down and the speed buttons change the target speed within the limits`<br>`test: e2e/controls.spec.ts › the speed controls drive the train: it speeds up to a higher target and slows to a lower one`<br>`test: e2e/controls.spec.ts › fullscreen › F and the button call requestFullscreen / exitFullscreen`<br>`test: e2e/controls.spec.ts › fullscreen › the button is hidden where the Fullscreen API is missing`<br>`test: src/ui/controls.test.ts › keyAction › maps Space, F and the arrows`<br>`test: src/ui/controls.test.ts › keyAction › matches F by the physical key on other layouts, but not while an IME composes`<br>`test: src/ui/controls.test.ts › stepSpeed › never leaves the limits, and stepping back from a limit works`<br>`test: src/ui/controls.test.ts › fullscreenControl › requests fullscreen when not in it, and exits when in it`<br>`test: src/sim/Ride.test.ts › Ride › holds distance and speed constant while paused, then continues`<br>`test: e2e/controls.spec.ts › the time of day is auto, picked in the menu or by T, and kept; ?time= wins over it`<br>`test: e2e/controls.spec.ts › the weather is auto, picked in the menu or by W, at once where no time passes, and kept; ?weather= wins over it`<br>`test: src/share.test.ts › a choice made on a page opened from a link (#335) › holds through a reload, where the link’s own won; the seed, the place and what was not touched stay the link’s`<br>`test: src/render/PassingDay.test.ts › the passing day › comes to a chosen hour evenly from whatever is in force, then holds it`<br>`test: src/render/PassingDay.test.ts › the passing day › goes on from the hour in force, resting there first as a ride begins`<br>`manual: on the live site, press F to enter and leave fullscreen for real (the e2e test stubs the Fullscreen API)` |
| The sound is off until the rider turns it on, follows the ride, and every knock falls with its bump. | covered | `test: e2e/controls.spec.ts › the sound is off until its button or M turns it on; it is kept, and comes back with the first gesture`<br>`test: e2e/firstVisit.spec.ts › on a phone › a press on the words over the sound button turns the sound on, as the button does`<br>`test: src/audio/SoundSetting.test.ts › SoundSetting › is all of the sound that the page loads at once`<br>`test: src/audio/SoundSetting.test.ts › SoundSetting › comes on, not off, when the sound button is itself the first gesture`<br>`test: src/audio/joints.test.ts › the knocks and the bump › come from the same crossings: the bump rises where a knock falls`<br>`test: src/audio/joints.test.ts › the knocks and the bump › come together while the rider changes the speed as fast as the keys go`<br>`test: src/audio/joints.test.ts › the turnouts of a passing loop › are struck by every axle, once each, as the sway jolts: in, standing and out again`<br>`test: src/audio/joints.test.ts › the turnouts of a passing loop › are struck once each through pauses over them, and stalls`<br>`test: src/world/loop.test.ts › what the wheels strike in a loop’s turnouts › is there at stations with a loop only, and the same wherever in the segment it is asked`<br>`test: src/audio/RideSound.test.ts › RideSound › fades out and sleeps while the ride is paused, holding the train where it is`<br>`test: src/audio/RideSound.test.ts › RideSound › sounds on out of sight, taking the ride on by the audio’s own clock until it is seen again (#207)`<br>`test: src/audio/train.test.ts › the train as heard › has the carriage's own axles where the bump has them`<br>`test: src/audio/TrainSynth.test.ts › TrainSynth › never clips`<br>`test: src/audio/outside/OutsideSynth.test.ts › a crossing's bell › strikes as the lamps change over, the way of the air later`<br>`test: src/audio/outside/scenery.test.ts › sceneryBetween › is what the line has there, each thing at its own place`<br>`test: src/audio/outside/OutsideSynth.test.ts › what sings along the line › comes and goes with its hour without a cut`<br>`test: src/audio/outside/otherTrain.test.ts › where the other train is heard › is where it is seen, whatever it does and however long a frame takes`<br>`test: src/audio/outside/otherTrain.test.ts › where the other train is heard › waits while the ride is paused, and goes on from there`<br>`test: src/audio/outside/otherTrain.test.ts › the sound of the other train › is no louder than a tunnel at a cruise`<br>`test: src/audio/outside/rain.test.ts › the rain › is gone in a tunnel, over the side the train goes to first, and back at the other mouth`<br>`test: src/audio/outside/rain.test.ts › the guard over the heaviest rain › stands well clear of it in every band his words are made out by, doors open or under way`<br>`manual: on the live site, in Safari, Firefox and on a phone, press the sound button at a station: the train is heard as it leaves, falls silent on pause and comes back; hide the tab, or cover the window with another, and it is heard on, the next station's stop included; reload, and it returns with the first tap`<br>`manual: with the sound on, ride past a crossing, through a tunnel and over a bridge, and at 20 km/h past paddies by night: each is heard where the window shows it, and nowhere else` |
| UI and cursor hide without input and come back on input. | covered | `test: e2e/controls.spec.ts › the UI and the cursor hide after 2.5 s without input and return on input`<br>`test: e2e/controls.spec.ts › the UI stays up while a keyboard user has focus in it or the mouse rests on it`<br>`test: src/ui/controls.test.ts › IdleTimer › starts visible and hides after the delay without input`<br>`test: src/ui/controls.test.ts › IdleTimer › shows on activity and restarts the countdown from the last input`<br>`test: src/ui/controls.test.ts › controls stylesheet › hides the cursor with the controls` |
| A tap on hidden controls only shows them, and the settings menu can be reached whole on a small phone. | covered | `test: e2e/firstVisit.spec.ts › on a phone › the controls stay some 6 s from the first picture with a word about the sound; a tap on hidden ones only shows them`<br>`test: e2e/firstVisit.spec.ts › on a phone › the settings menu fits small screens and scrolls to both ends`<br>`test: src/ui/controls.test.ts › controls stylesheet › measures the menu by what is seen of the page, and by 100vh only where the browser can’t`<br>`manual: on an iPhone, with Safari's bars shown, open the settings menu, upright and with the phone on its side: the hour and the weather are in sight at once, and where an edge fades under an arrow the menu scrolls that way to its end; on its side, check that the view reaches behind the notch and the controls keep clear of it; turn the silent switch on, then the sound, and listen` |
| A start that takes its time shows that it is under way, until the first picture or a word about a failure. | covered | `test: e2e/firstVisit.spec.ts › at 640×360 › a start that takes its time shows a sign of departure after a second, which moves, and goes with the first picture`<br>`test: e2e/firstVisit.spec.ts › at 640×360 › the sign of departure stands still under reduced motion, and is gone beside a word about a failure`<br>`test: e2e/firstVisit.spec.ts › to a crawler that runs no code › the page has its name and says what it is` |
| Without WebGL2, after a failed start or with the graphics context lost for good, the page says so. | covered | `test: e2e/firstVisit.spec.ts › at 640×360 › without WebGL2 the page says so, calmly, in the first paint`<br>`test: e2e/firstVisit.spec.ts › at 640×360 › a start that fails says so, and Try again starts anew`<br>`test: e2e/firstVisit.spec.ts › at 640×360 › a graphics context that stays away is told of after some seconds, and the ride goes on if it comes back`<br>`test: src/ui/firstPaint.test.ts › watchContext › counts only while the page is seen` |
| The page's own reloads, for the sound or to try again, bring the rider back to where they were, once. | covered | `test: e2e/comeback.spec.ts › “Reload for sound” in mid-ride goes on at the same place, hour, weather and speed, once, and changes no choice`<br>`test: e2e/comeback.spec.ts › “Try again” brings the paused ride back, by way of a page whose ride never came`<br>`test: src/comeback.test.ts › the page’s own reload (#342) › leaves where the rider is for the next load, and for that one alone`<br>`test: src/comeback.test.ts › the page’s own reload (#342) › leaves it again from a page whose ride never came, and no more once the ride has taken it`<br>`test: src/comeback.test.ts › the page’s own reload (#342) › is nothing on another address, when it is old, or broken`<br>`test: src/comeback.test.ts › the page’s own reload (#342) › reloads as ever where the browser keeps nothing, or the ride can’t say where it is` |
| The screen stays on while riding, and the Wake Lock is released on pause. | covered | `test: e2e/controls.spec.ts › wake lock › held while riding and visible; released on pause; re-requested on resume and return`<br>`test: e2e/controls.spec.ts › wake lock › a rejected request is logged, not thrown`<br>`test: src/ui/wakeLock.test.ts › ScreenWakeLock › requests a lock while riding and visible, and releases it on pause`<br>`test: src/ui/wakeLock.test.ts › ScreenWakeLock › does not request while hidden, and re-requests on return to visibility`<br>`test: src/ui/wakeLock.test.ts › ScreenWakeLock › requests again at once when the browser releases a lock still wanted`<br>`test: src/ui/wakeLock.test.ts › installWakeLock › follows the page visibility`<br>`manual: on a laptop or phone with a short screen timeout, leave the ride running past the timeout and check the screen stays on, then pause and check it dims as usual (the e2e test stubs the Wake Lock API)` |
| With reduced motion set, the ride starts slower without sway. | covered | `test: e2e/controls.spec.ts › reduced motion › starts slower, without sway, with fewer near poles, and Up still raises the speed`<br>`test: e2e/controls.spec.ts › reduced motion › without the preference, the ride starts at cruise speed with sway and every near pole`<br>`test: e2e/controls.spec.ts › reduced motion › turning the preference on mid-ride stops the sway and thins the poles, and off brings them back`<br>`test: src/motion.test.ts › motion preferences › under reduced motion starts slower, without sway, with fewer near poles`<br>`test: src/sim/sway.test.ts › sway › gives zero offset at any speed when disabled`<br>`test: src/render/Carriage.test.ts › Carriage › sways with speed, holds still at rest or with sway off, and never turns its heading`<br>`test: src/world/meetings.test.ts › which stations have a meeting › has none run through under reduced motion: there it comes in and stops`<br>`test: e2e/meetings.spec.ts › a train runs through while we stand; under reduced motion it comes in and stops instead` |
| The aspect ratio is correct after resizing, and the carriage fills a window of any shape. | covered | `test: e2e/engine.spec.ts › resizing keeps the canvas on the viewport and the camera aspect at width / height`<br>`test: e2e/engine.spec.ts › on a 3x display › the pixel ratio is capped at 2`<br>`test: e2e/look.spec.ts › the carriage fills a 32:9 window under a browser’s bars, and a strip of 5:1: the land shows in the window alone`<br>`test: src/render/Engine.test.ts › Engine quality presets › opens the view as wide as the window up to VIEW_WIDEST, and past it takes from the top and bottom`<br>`test: src/render/Carriage.test.ts › Carriage › hangs its posters and straps on in their rhythm out to the sides of the widest view`<br>`test: src/render/Carriage.test.ts › Carriage › draws its ends in a wide window alone, and never in the reflection at rest`<br>`test: e2e/engine.spec.ts › no refresh of a 120 Hz display shows an empty canvas after a new size or another preset (#334)`<br>`test: src/render/Engine.test.ts › Engine › and what is on the canvas (#334) › fills it at the very next callback after a new size, one the fps cap would skip too, and time runs on as evenly` |
| After 30 minutes, heap, frame time and renderer resource counts have not drifted. | pending: Phase 3 | `test: e2e/world.spec.ts › fast-forwarding several kilometres past every kind of feature leaves renderer resources at a steady level`<br>`test: e2e/stations.spec.ts › riding past several stations leaves renderer resources at a steady level`<br>`test: e2e/tunnel.spec.ts › riding through tunnels leaves renderer resources steady`<br>`test: e2e/waterside.spec.ts › fast-forwarding past river valleys and the coast leaves renderer resources at a steady level`<br>`test: src/render/World.test.ts › World › recycles its slots: chunk churn over many kilometres adds no geometry, material or mesh`<br>`test: src/render/bake.test.ts › baked textures › are baked once at startup and reused by every material, never re-baked per frame` |
| Asset paths, including the font subsets, resolve at `https://zeikar.dev/window-seat/`. | covered | `test: scripts/check-base-paths.test.ts › the production build › passes the base-path check`<br>`test: scripts/check-base-paths.test.ts › checkBasePaths › fails on a URL under the base that points at a missing file`<br>`test: src/build.test.ts › build › references every asset in index.html under the /window-seat/ base`<br>`test: e2e/smoke.spec.ts › loads under /window-seat/ with a WebGL2 canvas`<br>`test: scripts/check-base-paths.test.ts › the production build › emits the station-name font subset and resolves its URL under /window-seat/`<br>`test: e2e/fonts.spec.ts › loads the station-name font subset under /window-seat/`<br>`test: e2e/fonts.spec.ts › a refused font is asked for again, and the name board paints itself, in a paused ride too`<br>`test: e2e/fonts.spec.ts › the advertisements hang wordless while a face of theirs is missing, and print themselves when it comes, in a paused ride too`<br>`test: e2e/fonts.spec.ts › the advertisements are printed at their full size while a face of theirs is only slow, and with their words when it comes`<br>`test: e2e/fonts.spec.ts › the advertisements hang on plain grounds while their figures’ drawings do not load, and with the figures when they do, in a paused ride too`<br>`manual: after a deploy, open https://zeikar.dev/window-seat/ with the browser's network panel open and check that every request succeeds` |
| No house, tree or vending machine stands on open field cover, and every house fronts a lane or road. | covered | `test: src/world/props.test.ts › placement by rule › stands no house, tree, vending machine, prop or greenhouse on open field cover, a road, a track or a ditch: each lies whole in a lot, a garden, a wood, the shrine grove, a verge plot or a farm (60 seeds × 32 chunks, part 1 of 4)`<br>`test: src/world/props.test.ts › placement by rule › stands no house, tree, vending machine, prop or greenhouse on open field cover, a road, a track or a ditch: each lies whole in a lot, a garden, a wood, the shrine grove, a verge plot or a farm (60 seeds × 32 chunks, part 2 of 4)`<br>`test: src/world/props.test.ts › placement by rule › stands no house, tree, vending machine, prop or greenhouse on open field cover, a road, a track or a ditch: each lies whole in a lot, a garden, a wood, the shrine grove, a verge plot or a farm (60 seeds × 32 chunks, part 3 of 4)`<br>`test: src/world/props.test.ts › placement by rule › stands no house, tree, vending machine, prop or greenhouse on open field cover, a road, a track or a ditch: each lies whole in a lot, a garden, a wood, the shrine grove, a verge plot or a farm (60 seeds × 32 chunks, part 4 of 4)`<br>`test: src/world/hamlets.test.ts › a hamlet's houses › each front a lane or a farm track within the setback, the front parallel to its edge and facing it, on the lot’s own road (200 seeds)`<br>`test: src/world/hamlets.test.ts › a hamlet's lots › each lie along the road they front, a lane or a farm track, for their whole front (200 seeds)`<br>`test: src/world/farmland.test.ts › the farms in the fields › stand along a farm track, their yards open to it, in farmland and in no exclusion, from FARMLAND.nearM out` |
| High rides at 60 fps on an Apple M4 with no late frame, Low takes 5.5 ms or less there (p90), and every preset keeps its render counts at the reference views. | covered | `test: src/measure/report.test.ts › formatReport › judges High by its ride: 60 fps with no late frame`<br>`test: src/measure/report.test.ts › formatReport › never takes a display’s fault for High’s`<br>`test: src/measure/sampling.test.ts › statistics › counts the late frames of a ride, and its rate over the whole of it`<br>`test: src/measure/report.test.ts › formatReport › judges Low on an Apple M4 by the clock at its slowest view: a p90 of 5.5 ms or less`<br>`test: src/budgets.test.ts › render budgets › hold draw calls to PLAN §6’s limits over the pre-epic baseline: Low 1.15×, Medium 2×, High and Ultra 3×`<br>`test: e2e/visualPresets.spec.ts › High at the village view by night: draws without errors, within its render budget, frozen frames identical`<br>`manual: High, on the maintainer's Mac (Apple M4): open the live page with ?measure, and read that High rides at 60 fps with no late frame; read so on 2026-12-31, 0 of 420 late (Medium and Ultra have no budget of time, their readings are in PLAN section 6)`<br>`manual: Low, in the same run: read under "Standing at each view" that the clock's p90 is 5.5 ms or less at every view (a build of 2027 on says so in a line of its own); read so on 2026-12-31, 4.5 to 5.2 ms (build de794a0)` |
| The quality preset is picked automatically and can be overridden. | covered | `test: src/render/autoQuality.test.ts › the GPU timer and how late the frames come, together (#317) › the step up to High, by its gate of 60 fps (#326) › goes up once and stays, with an Apple M4’s readings`<br>`test: src/render/autoQuality.test.ts › the GPU timer and how late the frames come, together (#317) › the step up to High, by its gate of 60 fps (#326) › goes up once, back once within seconds and no more, where High’s frames come late`<br>`test: src/render/autoQuality.test.ts › the GPU timer and how late the frames come, together (#317) › steps down where the frames are late too, on the very frame the timer alone did`<br>`test: src/render/autoQuality.test.ts › the auto-quality policy › the room for a step up, counted where the timer swings (#372) › goes up within 40 s where the timer is over the limit for a moment every few seconds (an Apple M1 Max)`<br>`test: src/render/autoQuality.test.ts › the auto-quality policy › the room for a step up, counted where the timer swings (#372) › never goes up where the timer is over the limit about as often as under it`<br>`test: src/render/quality.test.ts › Quality on auto › tries High once where its frames come late, and not again for a week (#326)`<br>`test: src/render/quality.test.ts › Quality on auto › turns auto off on a manual choice, dropping a switch it had decided and clearing its record`<br>`test: src/render/quality.test.ts › choosing the preset › takes the URL first, then the stored choice, then the build default: low in e2e, else auto`<br>`test: e2e/autoQuality.spec.ts › ?quality=auto settles on Low within 10 s under SwiftShader, and the menu follows`<br>`test: e2e/controls.spec.ts › Q cycles the quality presets; switching back frees what the switch made`<br>`test: e2e/controls.spec.ts › the settings menu picks the quality, moves by the arrows and persists the choice`<br>`manual: on a Mac like the maintainer's (Apple M4), open the live page with ?measure, and read under "Auto picks" that it went from Medium to High once and stayed, or, where it stayed on Medium, what broke it off. Still to be read on a new build: in the run of 2026-12-31 (build de794a0) auto went from Medium down to Low after 5 s, by a rule that has changed since (#317, #326)` |

## Notes

- **Phase 1 is complete.** Every checklist item in Phase 1's scope cites tests that run in CI:
  the unit tests (`npm test`) and the Playwright e2e tests (`npm run test:e2e`, Chromium with
  SwiftShader). The e2e tests stub the Fullscreen and Wake Lock APIs and the page visibility, so
  the manual steps above check the real browser behaviour on a device.
- **Phase 2 is complete.** Its three rows are covered:
  - **Station stops.** The ride's stop planner is tested at several frame rates, from random
    distances and speeds, and at the reduced-motion speed, and never stops past the platform
    end. The e2e tests step the real ride with the debug handle's `simulate`, so no wait depends
    on the frame rate: one brakes into a station and departs again, and one rides the first five
    minutes from load, past a crossing, a tunnel and a village to the first stop.
  - **Nothing in the track's way.** Every object the generator makes (poles and what hangs on them, wires, the verge's
    fence, plants and cable trough, the line's own posts,
    ground strips, ridges, stations, crossings, houses with their porches and washing, vending machines, trees, block walls and
    hedges, shrines, farm sheds and marker stones, bridges and their valleys, the beach,
    sea and sea wall, and tunnel linings, lamps, portals and hills) has a footprint in src/world/gauge.ts, and the structure-gauge tests keep each of them out of the
    gauge (the swept car body plus the track bed) over many seeds; a test fails if a description
    array has no footprint. The row doesn't cite the interior's test in
    src/render/Carriage.test.ts: it shows only that the interior stays within the car body.
  - **The font subsets.** The production build emits the font subsets of the station names and the
    advertisements, the base-path check resolves their URLs under `/window-seat/`, and the e2e tests load them there; the
    manual step checks the live site's requests after a deploy.
- **The look (#44).** The maintainer accepted the look for now on 2026-12-31 (#71). High's gate is its
  ride on an Apple M4, 60 fps with no late frame, and Low's budget a p90 of 5.5 ms or less by the clock at every
  reference view there (PLAN §6). Both are read with the measuring run ("Real GPUs" below), and both hold. No
  test in CI sees a real GPU's time: the tests cited hold the rules they are judged by, and the counts that make
  it. In the Chrome that CI uses, Low takes about six times its pre-epic time (#327): that software
  renderer works out every branch of a shader at every pixel, taken or not, so the rain, the lamps and the
  leaves' shade are paid for on a clear day as well. One that skips them reads 88% to 118% at p50.
  The guard rails for the look's changes (#48) run in CI:
  - **Screenshots.** [e2e/screens.spec.ts](../e2e/screens.spec.ts) compares the seven reference
    views of [e2e/budgets.ts](../e2e/budgets.ts) (seed 7, frozen: paddies, village, station
    stop, coast, tunnel portal, the interior close-up and the platform across a passing loop) at Low, 640×360, and the paddies and the stop once more by day (`?time=day`, #137), the paddies at dusk and the village by night (#139), with their baselines
    in `e2e/__screenshots__/`, within `maxDiffPixelRatio` 0.01 and `threshold` 0.15.
  - **Presets.** [e2e/visualPresets.spec.ts](../e2e/visualPresets.spec.ts) loads every reference
    view at `?quality=medium|high|ultra`, 640×360, frozen: no WebGL, shader or page error, the
    HDR path with the preset's MSAA samples, and exactly the render targets the preset draws into
    now. [e2e/meetings.spec.ts](../e2e/meetings.spec.ts) does it on every preset with another train
    before the window (#177), within its own allowance, and
    [e2e/rain.spec.ts](../e2e/rain.spec.ts) by night in the rain (#190), within its.
    In [e2e/withoutEffects.spec.ts](../e2e/withoutEffects.spec.ts), GTAO (#57) is compared at
    Medium with the same page's frame once it is taken away (the debug handle's `dropEffect`): creases darken towards the AO tint, the sky and far band keep their
    bytes, open ground is never lightened, the window frame's AO does not spill onto the view 1–3
    px beside it, and the frame adds only GTAO's own passes.
  - **Ink lines (#56).** [e2e/edges.spec.ts](../e2e/edges.spec.ts) compares Medium with the
    depth edges drawn and left out (the debug handle's `setDepthEdges`): the paddies and the
    interior are the same byte for byte (no line on the sky, ridges, wires, rice, poles or the
    carriage), the village's roofs are lined in 3 px or less, paler with distance, and the pole's
    hull shows on both sides at Low and Medium. Unit tests hold the hull's width at 7 m and 40 m,
    both fades, and the hulls' switch at a preset change. By eye, in motion: no line crawls or
    flickers, and `?edges=0` (dev and e2e builds) shows the hulls everywhere instead.
  - **Wires (#67).** [e2e/world.spec.ts](../e2e/world.spec.ts) moves the near band's wires 100 m
    out at Low and finds every one unbroken in at least 95% of its columns, over the sky and its
    clouds. [src/render/poles.test.ts](../src/render/poles.test.ts) holds their coverage (as much
    paler as they are widened), their place in the draw order between the clouds and the glass, and
    that they share the hulls' program. By eye, in motion: no wire crawls or breaks up.
  - **Trees (#136).** Unit tests hold each card to its tree's height and crown, the same tree to
    the same pictures, near trees to two cards and far ones to one, the pictures apart in their
    atlas, a stretch's trees and a ridge's crowns within their pools, and the pictures of the trees
    in view (and of those whose shadows are) to be painted before the first frame
    (src/render/vegetation/treeCards.test.ts).
    [e2e/villages.spec.ts](../e2e/villages.spec.ts) freezes a forest at Low and High: two frames
    are the same byte for byte, within the trees' allowance. By eye, in motion: a near crown turns
    and stays one crown, crowns sway with the grass, no edge sparkles, no tree comes in unpainted,
    and the ridges read as wooded hillsides, not hedges.
  - **Rivers and woods (#197).** Unit tests hold the woods bright over more than half their
    length and never closed twice running, a wall to stand in place of the trees behind it,
    the bright mixed wood by the line with brush in layers at its feet, on Low as well, its trees in clumps and its
    own wall behind them (#351), each wood the same whichever part of it is asked for
    (src/world/woods.test.ts), a cutting whole in the woods and clear of the line's features,
    low where it ends and its plants with it (src/world/cutting.test.ts), each river its own
    mix, its stones and plants on the valley's ground, and the step beside a weir overgrown on Low
    too (#332, src/world/riverside.test.ts), the reeds in upright canes of differing height
    the bright wood's depth in ranks of trunks before a haze that is light in places alone (#351),
    and a plantation's depth lit in a few openings of uneven height over uneven ground (#352,
    src/render/vegetation/treePictures.test.ts), its light under the verge's at every hour
    (src/palette.test.ts), and no sliver in the valley's mesh, which would
    glow (src/render/waterside.test.ts). By eye, in motion, on High and Low: near trunks pass calmly
    at 60 and 100 km/h, sky shows over a dark wood at golden hour and dusk, a cutting is wet in the
    rain and runs out into the grass at its ends with no line between them (#273), and no wall shows
    its edge beside a track or a clearing.
  - **The woods on a tunnel's hill (#149).** Unit tests hold every tree on its hill's slope, clear of
    the portal's face, the fence and the track, the scrub at the foot in one band, most trunks by
    the line with a mound close before their feet (#332), and the woods the same however the line is
    cut into chunks (src/world/hillWoods.test.ts), and the hill's near side drawn
    (src/render/tunnelLayers.test.ts). By eye, in motion, on High and Low: no tree comes or goes as
    the train nears a portal or leaves it, none floats off the slope, no mound ends in a level shelf
    (#332), and no bush hangs on the wing wall's face (#194).
  - **Coasts and birds (#198).** Unit tests hold that every coast has one feature, clear of the
    crossings, its parts on the land or in the sea as they belong
    (src/world/coastFeatures.test.ts); and that birds are met about every two or three minutes,
    each kind at its hours and place, on a smooth and closed way, and beat no wing under
    reduced motion (src/world/birds.test.ts), in one mesh and a material that is there
    (src/render/birds.test.ts). [e2e/birds.spec.ts](../e2e/birds.spec.ts) checks that they add
    one draw and no program or texture. By eye, in motion: each bird is known by its outline, none
    comes or goes in the open, and a windbreak's trunks slide over the sea.
  - **Render budgets.** At every preset and view, one frame's draw calls, triangles, programs,
    textures and render targets (summed over every pass: the debug handle's `renderInfo`) stay
    within `RENDER_BUDGETS` in e2e/budgets.ts, set as factors of the pre-epic baseline; the grass's
    and the trees' triangles are held to allowances of their own. A change that needs more raises
    its preset's factor in its own pull request, with the measured counts and why. The draw calls
    are PLAN §6's limits (Low 1.15×, Medium 2×, High and Ultra 3×), pinned by
    src/budgets.test.ts, so raising one goes through PLAN §6 first. The sun's shadow cascades
    (#55) raised High's and Ultra's calls, and Medium's, High's and Ultra's triangles; every preset's frame reports
    its shadow pass's draws (`renderInfo.shadowCalls`), none on Low and some on every other
    preset at every view. Raises foreseen now (the `BUDGET_FACTORS` comment has the numbers):
    - calls: none. No pass redraws the scene but the sun's shadows. GTAO (#57) reconstructs
      normals from the HDR target's depth and adds only its two full-screen triangles
      (`GTAO_ADDS` in e2e/budgets.ts), and bloom and the sun shafts (#58) only theirs
      (`bloomAdds`, `SHAFTS_ADDS`);
    - textures: Low has room for 2 more at the paddies and none at the interior, as every view
      holds every texture of the ride (#42). #51's normal and ORM maps take none of it: Low draws
      none, and Medium and up hold every surface's pair in two array textures (+2);
    - triangles: any detail at the station, where the factors have next to nothing to spare
      (34 triangles on Medium, 0.6% on Low), though a fitting in its one mesh costs no draw;
    - render targets: GTAO's two (the AO and its denoise), bloom's levels (one target each)
      and the shafts' two (the mask and the blur) are already counted; the shafts draw into
      theirs only where the sun is within their reach (not at the interior close-up).
  - **Aerial perspective.** [src/render/atmosphere/aerial.test.ts](../src/render/atmosphere/aerial.test.ts)
    holds the haze's shape on the CPU mirror of its shader: nothing within 15 m, a clear step of
    depth between houses at 30, 70 and 120 m, within 10% of the horizon's sky at 3 km, less of it
    with height, and its light warm towards the sun. It also checks that every material a world
    draws outside the carriage goes through the shared chunk.
    [e2e/world.spec.ts](../e2e/world.spec.ts) samples the four far ridges at fixed points: each
    brighter than the one in front and darker than the sky, with the haze warmer on the sun's side.
  - **The clouds.** [src/render/cloudPaint.test.ts](../src/render/cloudPaint.test.ts) holds their
    pictures: between two hours the light on them is made only of what the two hours light, and
    trimming cuts nothing off. [src/render/cloudField.test.ts](../src/render/cloudField.test.ts)
    follows three hours' ride: a tower in the window at the start, whole at every hour but under
    the night's moon, and of another shape, place and height from seed to seed (#274), and none
    that ever reaches the sun, wherever that stands. [e2e/look.spec.ts](../e2e/look.spec.ts)
    reads a tower off the screen: brighter towards the sun, bluer below.
  - **The shade.** [src/render/surface.test.ts](../src/render/surface.test.ts) and
    [src/render/light/ibl.test.ts](../src/render/light/ibl.test.ts) hold a surface cooler in the
    shade than in the sun, and the chroma of white in the shade under half of what it was when
    white read as violet (#128), with the shadow tint alone and with the sky's light on it.
    [src/world/generate.test.ts](../src/world/generate.test.ts) holds the nearest ridge tall in
    places and low in others along the line.
  - **Mountains.** [src/world/mountains.test.ts](../src/world/mountains.test.ts) holds the ranges
    kilometres long with open plain between, each with one leading peak, over foothills that lie
    before it and clear the woods, not all alike, without a step or a wall, under the moon's middle,
    in open land, clear of the coasts.
  - **The wooded hills.** [src/world/hills.test.ts](../src/world/hills.test.ts) holds their skyline
    each view's own, with two fifths more relief than the noise before it and about a third of the views low, without a step;
    every treetop under the lower edge of the night's moon, nothing covered of a range that
    showed over the woods by noise alone, and a line of trees wherever one stood.
    [src/render/vegetation/treeCards.test.ts](../src/render/vegetation/treeCards.test.ts) holds
    the crowns on the hills' crests and on the spurs before them, lit at each and dark under it, and
    every card of them under that edge of the moon. [src/render/water/landMirror.test.ts](../src/render/water/landMirror.test.ts)
    holds the hills in the paddies' water as they stand, and [src/world/pylons.test.ts](../src/world/pylons.test.ts)
    that a power line is not seen to end over the low woods between them.
    [src/render/atmosphere/aerial.test.ts](../src/render/atmosphere/aerial.test.ts) holds the air
    thinner before their heads than at their feet, and all that shows of them darker than the sky
    behind it at every hour, in either weather.
  - **Relief.** [src/world/generate.test.ts](../src/world/generate.test.ts) and
    [src/render/World.test.ts](../src/render/World.test.ts) hold the ridges' slopes equal at every
    chunk and far-chunk join, and every relief tile whole to a chunk.
    [src/render/bakeMaps.test.ts](../src/render/bakeMaps.test.ts) holds the baked tile
    deterministic, seamless and level. [e2e/world.spec.ts](../e2e/world.spec.ts) checks that the
    second ridge's sunward slopes, where it stands tall, are brighter than those facing away on
    Medium.
  - **Water.** [src/render/water/waterShading.test.ts](../src/render/water/waterShading.test.ts)
    and [src/render/bakeMaps.test.ts](../src/render/bakeMaps.test.ts) hold the wave tiles
    deterministic, seamless and whole to a chunk, and the reflection's source by preset.
    [e2e/waterside.spec.ts](../e2e/waterside.spec.ts) holds the look at Low: the sea still while
    frozen and moving with the ride time (`passTime`), its glints at least 30% brighter than the
    sea round them under a sun in frame, and a paddy's far water brighter with the sky than its
    near water.
  - **Rice (#126).** [src/render/vegetation/riceRows.test.ts](../src/render/vegetation/riceRows.test.ts)
    holds the rows far enough apart that a frame at 60 km/h moves them less than half way to the
    next, at 30 frames a second and even at 25, straight but for a few centimetres, and open, just
    planted and full paddies all within a minute's ride. By eye, in motion, at 60 km/h: the rows
    sweep past the one way and never seem to stand or run back (at 100 km/h and 30 frames a
    second a just planted field's may: a known limit).
  - **The carriage's light.** [src/render/light/cabin.test.ts](../src/render/light/cabin.test.ts)
    holds the contact shading (the same at every build, darker at the bench and under the rack than
    in the middle of the wall) and the sun through the window on the CPU mirror of its shader: the
    mullion's shadow on the seats, both grab poles lit, nothing in a tunnel or with the sun down.
    [src/render/Carriage.test.ts](../src/render/Carriage.test.ts) holds the reveal's painted
    falling off and the sash bar clear of the wide pane, the horizon and the straps' handles. By
    eye, in a tunnel, standing and passing: no ring or band round a lamp on High or Low.
    [e2e/tunnel.spec.ts](../e2e/tunnel.spec.ts) finds the sun's rim on a grab pole's edge at Medium
    and none of it in a tunnel, and [e2e/carriage.spec.ts](../e2e/carriage.spec.ts) samples the
    wall, the bench in the shade and in the sun, and the metal.
  - **Freeze hygiene.** At every preset and view, a frozen frame and one drawn after the loop's
    next frames hash alike, byte for byte, so nothing on screen moves without the engine's dt.
  - **Frame times.** The E2E tools workflow (`.github/workflows/e2e-tools.yml`), dispatched with
    `timing`, measures p10, p50 and p90 at Low over the reference views, 1280×720, of the build
    before the epic and of the present one, half a second of each in turn on the one runner (#327): it
    builds the old one itself, from `PRE_EPIC_COMMIT` in e2e/budgets.ts. The job summary has both,
    and the present p50 and p90 as percentages of the old build's. It is a trend with no budget: shared
    runners are noisy, and no GPU works as that renderer does.
  - **Real GPUs.** Open https://zeikar.dev/window-seat/?measure in Chrome, on power, and keep the
    tab in front for about three minutes; then press Copy and paste the table into the
    issue. Its header names the GPU, the browser, the drawn size, the commit and whether the times
    are the GPU's, and where its timer reads more than a frame took by the clock (PLAN §6,
    "Performance", says how they are taken). A line there gives the verdict on High's target, by its
    ride alone: met at 60 fps with no late frame, and "can't tell" where the display shows no even
    60 fps. Another, on an Apple M4, gives the verdict on Low's, by the clock's p90 at its slowest view: met at
    5.5 ms or less. The other presets' times at each view are for information. Another line says what auto picked and on
    what readings. On the maintainer's Mac (Apple M4) High rode at 60.0 fps with 0 of 420 frames
    late on 2026-12-31; PLAN §6 has every preset's readings of that run. Unit tests in src/measure/ hold
    the statistics, what is discarded and the table's text, and
    [e2e/measure.spec.ts](../e2e/measure.spec.ts) runs it shortened (`?measure=short`, e2e and dev
    builds only; `&presets=low,high` picks the presets).
  - **A fault on one machine alone.** Open https://zeikar.dev/window-seat/?check there and ride as ever
    (#267; `src/check/`). Where something flickers, press Flicker, then click on it: the place is drawn
    with the train a hair farther each time, as it is and without one effect after another, into one picture
    with what blinks in each. After the sound has failed, press Sound. Both end with what happened
    to the sound since the page was opened; copy the picture and the text into the issue. Nothing is sent.
    [e2e/check.spec.ts](../e2e/check.spec.ts) runs it shortened (`?check=short`).
  - **Startup bake times.** The same `timing` job loads the page several times and writes the
    median, fastest and slowest of Low's startup painting, of the normal and ORM maps baked at the
    first switch to Medium, and of both with the grading LUT to the job summary, each against its budget
    (`STARTUP_BAKE_BUDGET_MS` and `MAP_BAKE_BUDGET_MS` in e2e/budgets.ts, PLAN §6's 500 ms
    startup bake), with a within/over verdict on the median (e2e/bake-times.trend.ts). It never
    gates either. In CI, e2e/look.spec.ts reports one load's times and holds the maps only to 3×
    their budget (`BAKE_WALL_CLOCK_SLACK`): a loaded runner stretches that one sample to 2× (#89).
  - **Painting the trees at the start.** The same job loads the page afresh several times and writes
    what the GPU takes to paint the trees' pictures, before the first frame and in the longest step
    after it, against `TREE_PAINT_BUDGET_MS` (e2e/tree-paint.trend.ts), at the suite's seed and at
    the one of 400 seeds whose first view needs the most painted. It never gates. CI's GPU is
    SwiftShader, a software one: a real GPU's times are not measured. The 500 ms above are the CPU's
    work alone.
- **Screenshot baselines.** SwiftShader's output can differ between CPUs, so the baselines are
  made on CI's runner image only, never on a workstation (a local run writes a missing baseline
  for itself; don't commit it). CI's e2e run never writes one: a missing or changed baseline
  fails, and the shard's `test-results-shard-N` artifact holds the actual and diff images. To
  update them after a change to the look (and after every rebase onto a main whose baselines
  changed: regenerate, don't merge PNGs):
  1. Push the branch, then dispatch the E2E tools workflow on it with `baselines` checked:
     `gh workflow run e2e-tools.yml --ref <branch> -f baselines=true` (or Actions → E2E tools →
     Run workflow, picking the branch). It is a dispatch-only workflow of its own, so it never
     runs CI's required `test` check on the commit. GitHub can dispatch a workflow only once its
     file is on the default branch; from then on `--ref` picks the branch it runs on.
  2. Its `baselines` job runs e2e/screens.spec.ts with `--update-snapshots=changed`, which
     rewrites only the baselines that no longer match (and writes missing ones), and uploads the
     whole `e2e/__screenshots__/` folder as the `screenshot-baselines` artifact. Each test takes
     its screenshot before its budget and freeze checks, so a failing check still writes it.
  3. Download it (`gh run download <run id> -n screenshot-baselines -D e2e/__screenshots__`),
     look at every changed PNG, and commit them on the branch; the next CI run compares against
     them.
- **CI.** The e2e tests run in eight shards (`--shard=i/8`), one test at a time per shard, each in
  7 to 16 minutes on a typical runner (its job may take 25). The shards split the tests in
  file order, so a slow file's name places it (playwright.config.ts). A test should take well
  under 60 s; its time limit is 120 s, as room for a slow runner. The
  `report` job merges the shards' blob reports into one HTML report (the `playwright-report`
  artifact). The required check is still the `test` job, which passes only when the checks and
  every shard passed.
- **Phase 3.** The time setting is in (#138): the clock, the hours' way into the picture and the
  menu have unit tests, and one e2e test chooses an hour by T and in the menu. The 30-minute soak
  remains. The tests cited on its row show part of it already: fast-forwarding many kilometres past every kind
  of feature (stations, crossings, tunnels, bridges, villages, forests, river valleys and the
  coast) adds no renderer resources once the pools are warm, and textures are baked once. Every
  program and texture is made by the first frame (those rides count from it), and a preset
  switch makes its own at the switch, checked in a tunnel, where half the world is hidden.
