# Lidar terrain scout

Pick any area in the US on a map and explore it in 3D from USGS lidar elevation (3DEP)
with USGS NAIP aerial photos draped on it. Click points to measure drops, distances and
a true-scale elevation profile, and export a 3D-printable STL.

The Imagery panel flips through dated photos of the area: Esri World Imagery Wayback
(every version of Esri's map since 2014, with the day each photo was taken), NAIP by
year (2004 on, plus NAPP 1996-2003 where it exists), Sentinel-2 (10 m, every few days since
2015, with a month filter) and old Forest Service aerial photos (film back to the 1930s) for
parts of the national forests in New Mexico, Arizona and Alaska.

GitHub Pages URL: https://cresusaurraelius.github.io/LidarScout/

## Ridgeline: from where you stand

`ridgeline.html` shows the same lidar from eye level. Press **Stand here** on the map or in a 3D view, then click the spot (or one of your points).

- **Contours** slide from 1 m to 100 m and thin out with distance. An asterisk means the elevation there is coarser than the lines.
- **1 m lidar** sets how far out the finest detail reaches. It loads around you as you move. Farther means more to download: about 13 MB at 0.62 mi, 27 MB at 1.24 mi.
- **Drag** to look, **scroll or pinch** to zoom (shown top right as a full-frame focal length), **W A S D** to walk. Tap the ground for its distance, height and slope, then **Stand here** to go there.
- **Free move** (or F) flies you around: the mouse steers, W A S D goes where you're looking, Space goes straight up, Shift is faster. **Tab** gives you the cursor back for the menus, and Tab again returns to steering. Click two spots to measure the straight-line distance and the height difference between them.
- It opens as shaded topo. **Surface** adds a photo: pick the source and date. Your choice follows you as you move.
- **Routes** takes KMZ, KML or GPX. Parts hidden by terrain are dashed. Tap a trail to see what is in the way.
- **AR** (phones) draws ridge outlines, contours, summits and routes over the camera. Drag to line the ridges up with the real ones, pinch if they are the wrong size. **Terrain** sets how solid the ground looks.
- **No signal:** the six newest spots you opened are kept on the device. Open a spot at home and it works there later.

Terrain is bare ground: no trees or buildings. Phone compasses and GPS drift. Don't navigate by it.

To enable publishing, open [Settings → Pages](https://github.com/CresusAurraelius/LidarScout/settings/pages),
select **Deploy from a branch**, choose **main** and **/ (root)**, and save.
GitHub Pages then publishes pushes to `main` automatically. No build step is needed.

## Measuring rope for a rappel

Click the anchor, the lip, then the landing (more points where the rope would bend).
**Over the ground (Rope Length)**, in the panel and on the profile, follows the ground through your points, so it counts the run from the anchor to the edge and any slope.
**Path ft** in the table gives it for each segment. It has no margin for knots, stretch or
undercuts, and lidar can miss by several feet at a cliff edge.

Two tools fix points that landed on a wall. Each has **Selected** (the point with the yellow circle) and **All**:

- **Snap to nearest minimum** (L, Shift+L for all) takes the lowest ground inside the circle, in any direction,
  so near an edge it can go down the drop. `[` and `]` resize the circle.
- **Local slot minimum** (N, Shift+N for all) slides sideways only, square to the route, to the low point of the
  canyon there, so an anchor stays above its drop. It looks 10 m each way and stops at the far wall.

Undo puts snapped points back.

## Working with 3D views

- **Save view** names a tab and saves its camera, surface, imagery selection,
  contours and measurement points in this browser. Choose **Save as new** to
  keep a second angle on the same area. **Update saved view** replaces the snapshot.
- Switch tabs to resume where you left off. Close a starred tab to put it away.
  Reopen it from **All tabs** to return to the saved snapshot. Closing an
  unstarred tab discards its points.
- **All tabs** searches open and saved views by name or coordinates. Use the
  pencil to rename a view, or double-click its tab. Drag the grip to reorder,
  or use the move buttons in the list.
- **Share → Copy link** captures the current view, including the tab name,
  location, outline and points. Anyone with the link can open an independent
  copy. Use Share again to send later changes.

Tabs are local to this browser and site address. Clearing site data removes
them. There is no fixed tab limit, but browser storage is finite. The 16 most
recently cached areas can reuse local terrain data. Older areas may need to
download again. Imagery availability depends on the provider.

## Data sources

Your browser gets terrain and imagery from public services.
Elevation and the default photos are public-domain USGS data. Dated imagery: Esri World
Imagery Wayback (Esri, Vantor/Maxar and other providers; view with attribution); NAIP
(USDA) and Sentinel-2 (ESA Copernicus) through Microsoft's Planetary Computer; older NAIP
years, NAPP and US Forest Service aerials from USDA's imagery portal (imagery.geoplatform.gov). Plain static page (three.js,
Leaflet and proj4 from CDNs).
