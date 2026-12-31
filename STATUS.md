# Status

**Updated:** 2026-12-31

## Works now
- Lidar Scout (`index.html`): features are in `README.md`. Measuring leads with path length along the ground (for rope), next to vertical, and gives it per segment. Snap to nearest minimum (any direction) and Local slot minimum (sideways only) work on the selected point or all. Stand here asks for a click, in 3D and on the map.
- Ridgeline (`ridgeline.html`): opens as shaded topo with 1 m contours. 1 m lidar streams in around you as you move, with a slider for how far out (to 2 km on a computer, 1 km on a phone). Free move (mouse steers, W A S D, Space up, Tab swaps to the cursor for menus) with two-click measuring, zoom shown as a full-frame focal length, photos that follow you, routes, summit names, line-of-sight check, phone AR, spots kept for no signal.

## Next
1. Ben: try AR on the phone outdoors. Check how well ridges line up, how smooth it is, and the default camera zoom (`LONG_FOV` in `js/ridge/ar.js`).
2. If it is slow on the phone: lower `FINE_START` in `js/ridge/lidar.js`, then `MESH` in `js/ridge/terrain.js`.

## Known problems
- AR and lidar streaming have not been tried on a real phone.
- The first visit to an area can wait up to about 15 s for USGS's file list. It is then remembered for 30 days.
- The 2 km setting uses several hundred MB of memory.
- Photos still smear on steep ground close to you. Contours and shading carry it there.
- `tests/views.py` covers tabs, saved views, sharing and path length. Exports, KML upload and the imagery panel in Lidar Scout have no automated test.
