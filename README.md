# WINDOW SEAT

> The next station is somewhere you've never been.

A Japanese local train ride in the browser. You sit at the window while rice paddies, utility poles, level crossings, small stations, sea coast and mountain tunnels slide past, procedurally generated from a seed and shaded like a hand-painted anime background. No destination, no timetable. Just the next station.

A ground-level sibling of [Elsewhere](https://github.com/zeikar/elsewhere). Built with Vite, TypeScript and Three.js.

**Status:** Phase 1 (the ride) is nearly done. The engine, the seeded world generator and the cel-shaded golden-hour look are in; the carriage and camera, chunk streaming with the seed in the URL, and the controls are being finished. The design and the phased roadmap are in [docs/PLAN.md](docs/PLAN.md), and [docs/VERIFICATION.md](docs/VERIFICATION.md) maps each item of its verification checklist to the tests or manual steps that check it.

## Development

Requires Node 22.

```sh
npm install
npm run dev         # local dev server at http://localhost:5173/window-seat/
npm run typecheck   # TypeScript, strict
npm test            # Vitest unit tests
npm run build       # production build into dist/
npm run test:e2e    # Playwright (Chromium + SwiftShader) against an e2e build in dist-e2e/
```

Run `npx playwright install chromium` once before the first e2e run.

## Assets and licences

Every asset is original: the scenery, sky, clouds and textures are generated in code at startup, and scene colours live in [src/palette.ts](src/palette.ts). There are no third-party assets (images, models, fonts or sounds) yet. Any open-licence asset added later is listed here with its source and licence.

## License

[MIT](LICENSE)
