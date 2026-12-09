# WINDOW SEAT

> The next station is somewhere you've never been.

A Japanese local train ride in the browser. You sit at the window while rice paddies, utility poles, level crossings, small stations, sea coast and mountain tunnels slide past, procedurally generated from a seed and shaded like a hand-painted anime background. No destination, no timetable. Just the next station.

A ground-level sibling of [Elsewhere](https://github.com/zeikar/elsewhere). Built with Vite, TypeScript and Three.js.

**Status:** Phase 1 (the ride) is complete and live at **<https://zeikar.dev/window-seat/>**. Opening the page puts you on the bench of a commuter car at golden hour, with ad posters above, hanging straps and a big window. The car sways and knocks over the rail joints while the scenery streams past, generated from a seed: paddies and fields, utility poles with sagging wires, the embankment fence, far ridges and painted clouds, all cel-shaded. The seed is written into the URL (`?seed=`), so a link replays the same line. Controls appear on mouse move, touch or key press and hide again: pause and resume (Space), fullscreen (F) and speed (Up / Down). The screen stays on while riding. Under `prefers-reduced-motion` the ride starts slower, without sway and with fewer near poles. Stations, crossings, tunnels, the day cycle and weather come in later phases. The design and the phased roadmap are in [docs/PLAN.md](docs/PLAN.md), and [docs/VERIFICATION.md](docs/VERIFICATION.md) maps each item of its verification checklist to the tests or manual steps that check it.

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

Every asset is original: the scenery, sky, clouds and textures are generated in code at startup, and scene colours live in [src/palette.ts](src/palette.ts). There are no third-party or open-licence assets (images, models, fonts or sounds) as of Phase 1. Any open-licence asset added later is listed here with its source and licence.

## License

[MIT](LICENSE)
