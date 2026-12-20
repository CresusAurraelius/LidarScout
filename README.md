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

To enable publishing, open [Settings → Pages](https://github.com/CresusAurraelius/LidarScout/settings/pages),
select **Deploy from a branch**, choose **main** and **/ (root)**, and save.
GitHub Pages then publishes pushes to `main` automatically. No build step is needed.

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
