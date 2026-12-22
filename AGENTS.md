# LidarScout

A static web page for picking any area in the US and exploring it in 3D from USGS lidar, with dated aerial photos, measuring, and STL / Google Earth export. No server and no build step: GitHub Pages serves `index.html` as it is.

Read this file, then `STATUS.md`. **Don't read `index.html` whole** (about 2,700 lines). Find your row in the map, search for its text, and read that section only.

## Rules
- Work on what was asked. No extra features, no new libraries or build tools without asking.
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
| USGS elevation download, resolution, size limits | `index.html` | `// ---------- any spot in the US` |
| Dated photos (Wayback, NAIP, Sentinel-2, Forest Service) | `index.html` | `// ---------- imagery through the years` |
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
| Browser test | `tests/views.py` | `def check(browser)` |

## Run and check
| To | Do |
| --- | --- |
| Run it | `python -m http.server 8000` in this folder, then open `http://localhost:8000` (opening the file directly fails: it fetches `spots.json`) |
| Test tabs, saved views and sharing | `python tests/views.py` (needs Playwright and Chromium; USGS is faked) |
| Check this guide | `python tools/check_agents.py` |

## Gotchas
- three.js is pinned at r128 and loaded as a plain script. Newer versions need modules, so don't bump it casually.
- Internal units are metres in NAD83 UTM. Feet are for display only (`FT`).
- `S` is the open area. Loads can overlap: after each `await`, check `stale(tok)` before touching the page.
- Saved tabs and share links already exist in the wild. Changes to their format must still read the old ones.
- USGS and Esri services time out now and then. Keep the retries.
- The site address is hard-coded in `SITE`.

## Before you finish
1. Run the checks above and say plainly what you did not test.
2. If files or section names moved, fix the map.
3. Rewrite `STATUS.md` (don't append). Decisions worth keeping go in `docs/decisions.md`.
