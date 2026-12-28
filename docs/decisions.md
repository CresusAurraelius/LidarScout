# Decisions

Newest first. One entry per decision: what, why, what was rejected.
Read only when you are about to change something listed here.

## 2026-12-27: Ridgeline is a second page here, not its own repo
- **Why:** it needs the same elevation, photo, storage and KML code. The separate RidgeLine repo had copied the photo code and cut its retries on the way.
- **How:** shared code moved out of `index.html` into `js/`, one copy for both pages. A separate page keeps the phone from loading the orbit view, and keeps Lidar Scout safe from Ridgeline changes.
- **Rejected:** a mode inside `index.html` (too much in one file); fixing the old RidgeLine renderer (it painted a fixed picture per spot, so contours, zoom and movement all fought it).
- **Name:** not "ground view", because GroundView is already the photos and conditions site.

## 2026-12-27: the eye-level mesh is rings around you, not a square grid
- **Why:** detail matches what the eye sees at each distance, there are no seams between grids, and ridge crests stay sharp. About 1 M points on a phone reach 13 miles.
- **Cost:** the mesh is rebuilt after you move 12 m, in a worker.
