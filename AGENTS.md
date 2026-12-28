# LidarScout

Two static pages on USGS lidar, no server and no build step (GitHub Pages serves the files as they are):
- `index.html` (Lidar Scout): pick an area, orbit it in 3D, dated photos, measuring, STL / Google Earth export.
- `ridgeline.html` (Ridgeline): the same ground from eye level, with routes and phone augmented reality.

Both use `js/`; only Ridgeline uses `js/ridge/`.

Read this file, then `STATUS.md`. **Don't read `index.html` whole** (about 2,200 lines). Find your row in the map and read only that section.

## Rules
- Work on what was asked. No extra features, libraries or build tools without asking.
- Ask before long or open-ended runs (big batches, benchmarks, timing loops).
- The plainest code that works. Named constants at the top of each section.
- Keep the `// ---------- name ----------` section headers: the map depends on them.
- **This repo is public.** Never commit secrets, or coordinates of dens, fossil sites or other private places, including in `spots.json`, tests and examples.
- A push to `main` updates the live site once Pages is on. Use a branch unless told otherwise.

## Where to change what
| To change | File | Search for |
| --- | --- | --- |
| Look and layout (CSS) | `index.html` | `<style>` |
| Buttons, panels, dialogs (HTML) | `index.html` | `id="nav"` |
| 3D scene, camera, photo/elevation shading | `index.html` | `// ---------- three.js scene` |
| Loading a preset area from `spots.json` | `index.html` | `// ---------- data -` |
| Opening an area | `index.html` | `// ---------- any spot in the US` |
| Imagery panel | `index.html` | `// ---------- imagery through the years` |
| **Shared:** USGS elevation download, resolution, size limits | `js/usgs.js` | |
| **Shared:** photo sources (Wayback, NAIP, Sentinel-2, Forest Service) | `js/imagery.js` | |
| **Shared:** contour lines and their steps | `js/contours.js` | |
| **Shared:** browser storage; KML, KMZ and GPX reading | `js/store.js`, `js/kml.js` | |
| Distance, drop and elevation math | `index.html` | `// ---------- geometry` |
| Measurement lines, readout, profile chart | `index.html` | `// ---------- drawing` |
| Clicking, dragging and snapping points | `index.html` | `// ---------- interaction` |
| 3D-print export, tiles, dovetails | `index.html` | `// ---------- STL export` |
| Google Earth (KMZ) export | `index.html` | `// ---------- Google Earth export` |
| KML / KMZ upload | `index.html` | `// ---------- uploaded shapes` |
| 2D map and area picker | `index.html` | `// ---------- 2D map` |
| Tabs, saved views, share links, browser storage | `index.html` | `// ---------- saved areas` |
| Startup and reading the web address | `index.html` | `// ---------- start -` |
| Preset areas (empty list = map only) | `spots.json` | |
| Ridgeline: layout and style | `ridgeline.html`, `css/ridgeline.css` | |
| Ridgeline: heights, eye-level mesh, line of sight | `js/ridge/ground.js`, `js/ridge/mesh-worker.js` | |
| Ridgeline: which grids to fetch, spots kept offline, summit names | `js/ridge/terrain.js` | |
| Ridgeline: terrain shading, thick lines, drawing | `js/ridge/view.js` | |
| Ridgeline: photos that follow you | `js/ridge/photos.js` | |
| Ridgeline: trails and hidden parts | `js/ridge/routes.js` | |
| Ridgeline: compass, gyro, GPS, camera | `js/ridge/ar.js` | |
| Ridgeline: standing, looking, tapping, panels, AR on/off | `js/ridge/main.js` | |
| Ridgeline: free move, measuring | `js/ridge/fly.js` | |
| Ridgeline: opening with no signal | `ridgeline-sw.js` | |
| Browser tests | `tests/views.py`, `tests/ridgeline.py` | `def check(browser)` |

## Run and check
| To | Do |
| --- | --- |
| Run it | `python -m http.server 8000` in this folder, then open `http://localhost:8000` (opening the file directly fails: it fetches `spots.json`) |
| Test tabs, saved views and sharing | `python tests/views.py` (needs Playwright and Chromium; USGS is faked) |
| Test Ridgeline: terrain, photos, routes, AR maths, no signal | `python tests/ridgeline.py` (also needs NumPy and Pillow; every service is faked) |
| Make a one-file copy of `index.html` | `python tools/make_single_file.py` |
| Check this guide | `python tools/check_agents.py` |

## Gotchas
- three.js is pinned at r128 and loaded as a plain script. Newer versions need modules, so don't bump it casually.
- Internal units are metres in NAD83 UTM. Feet are for display only (`FT`).
- `S` is the open area. Loads can overlap: after each `await`, check `stale(tok)` before touching the page.
- Files in `js/` are plain scripts sharing one global scope, loaded in the order the page lists them. Keep top-level names unique.
- Ridgeline turns bearings from magnetic to true to UTM grid north (`turn`, `conv` in `main.js`). Don't drop a step: in New Mexico the first is about 8°.
- The USGS photo server fails often, so Ridgeline tries Esri and Planetary Computer first.
- Camera, compass and GPS need https and a real phone. Tests fake them.
- Saved tabs and share links already exist in the wild. Changes to their format must still read the old ones.
- USGS and Esri time out now and then. Keep the retries.
- The fast terrain tiles contain corrupt spikes; `despike` removes them.
- The site address is hard-coded in `SITE`.

## Before you finish
1. Run the checks above and say plainly what you did not test.
2. If files or section names moved, fix the map.
3. Rewrite `STATUS.md` (don't append). Decisions worth keeping go in `docs/decisions.md`.
