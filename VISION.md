# Window Seat vision

The project's constitution. The design detail lives in [docs/PLAN.md](docs/PLAN.md); this file says what the project is for and what it will never do.

## Goal

An endless ride at the window of a rural Japanese local train, in the browser, that looks like a modern anime film background, in real-time 3D (soft cel shading and clean silhouettes on semi-realistic, physically lit surroundings), and is worth leaving on for an evening.

## Target users

- People who leave an ambient screen running while they work, read or relax.
- People who love the look of Japanese animation backgrounds and countryside train rides.

## Quality bar

- Every phase meets its "done when" in docs/PLAN.md before the next starts.
- 60 fps on a recent MacBook at the High quality preset without the fan spinning up, checked with the GPU timer overlay. Each preset meets its budget in docs/PLAN.md, and Low still runs in CI's SwiftShader.
- A 30-minute soak shows no heap growth, frame-time drift or renderer resource drift.
- A change to what is on screen ships with a screenshot.

## Immutable constraints

Only a human edits this section.

- Watching only: no steering, missions, score, characters or dialogue.
- Every asset is original or under an open licence recorded in the README. Nothing is copied from an anime, a game or a real railway; stations and places are fictional.
- No backend, accounts or network calls after the page loads, with one exception: Google Analytics page views on the published site.
- The page is a static site served at `https://zeikar.dev/window-seat/`.
- Sound, when added, is muted by default.

## Roadmap

- Phase 1, the ride: a golden-hour train window with paddies, poles and far ridges, cel-shaded.
- Phase 2, the line: stations, crossings, villages, rivers, coast and tunnels.
- Between Phases 2 and 3, the look: anime NPR shading on physically based materials, a physical sky, sun shadows, image-based light, water reflections, vegetation and an HDR post chain, scaled by Low, Medium, High and Ultra quality presets with per-preset budgets.
- Phase 3, time and weather: the day cycle, night, rain, snow and seasons.
- Phase 4, polish: soundscape, performance, variety.
