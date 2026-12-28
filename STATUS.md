# Status

**Updated:** 2026-12-27

## Works now
- Lidar Scout (`index.html`): features are in `README.md`. New: contour slider, 1 m to 500 m; "Stand here" opens Ridgeline.
- Ridgeline (`ridgeline.html`): opens as shaded topo with 1 m contours, free move (W A S D) with two-click measuring, photos that follow you, routes with hidden parts dashed, summit names, line-of-sight check, phone AR, spots kept for no signal. It replaces the separate RidgeLine repo.

## Next
1. Live since 2026-12-27. Ben: try AR on the phone outdoors. Check how well ridges line up, how smooth it is, and the default camera zoom (`LONG_FOV` in `js/ridge/ar.js`).
2. If it is slow on the phone: lower `MESH` and `SPECS` in `js/ridge/terrain.js`.

## Known problems
- AR has only been tested with a simulated camera, compass and GPS.
- Photos still smear on steep ground close to you. Contours and shading carry it there.
- `tests/views.py` covers tabs, saved views and sharing. Exports, KML upload and the imagery panel in Lidar Scout have no automated test.
