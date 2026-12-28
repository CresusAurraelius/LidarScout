# Decisions

Newest first. One entry per decision: what, why, what was rejected.
Read only when you are about to change something listed here.

## 2026-12-27: 1 m lidar streams from USGS's own files, not the elevation service
- **Why:** the elevation service takes 8 to 45 s per picture, so detail never kept up with free move. The 10 km files in USGS's open storage can be read in small blocks, each a fraction of a second.
- **Checked:** within 1 cm of the service in Utah, about 6 cm (rms) in the Sandias. Detail stayed ahead at 145 mph.
- **The file list can't be trusted:** it hangs, sometimes answers "nothing here" wrongly, and leaves out files that exist (the Sandia crest is one). So it is asked again, and every survey found next door is tried on the square itself.
- **Two kinds of file:** most have a 6 m border. Those without one have their 4 m cells 2 m southwest of where the header says.
- **Fallback:** the elevation service, wherever no file is found.

## 2026-12-27: Ridgeline is a second page here, not its own repo
- **Why:** it needs the same elevation, photo, storage and KML code. The separate RidgeLine repo had copied the photo code and cut its retries on the way.
- **How:** shared code moved out of `index.html` into `js/`, one copy for both pages. A separate page keeps the phone from loading the orbit view, and keeps Lidar Scout safe from Ridgeline changes.
- **Rejected:** a mode inside `index.html` (too much in one file); fixing the old RidgeLine renderer (it painted a fixed picture per spot, so contours, zoom and movement all fought it).
- **Name:** not "ground view", because GroundView is already the photos and conditions site.

## 2026-12-27: the eye-level mesh is rings around you, not a square grid
- **Why:** detail matches what the eye sees at each distance, there are no seams between grids, and ridge crests stay sharp. About 1 M points on a phone reach 13 miles.
- **Cost:** the mesh is rebuilt after you move 12 m, in a worker.

## 2026-12-27: distant ground is read from the PNG bytes, then replaced by USGS
- **Why:** spikes covered distant ground in Ben's browser and nowhere in tests. Heights were read back through a canvas, and privacy-minded browsers change a few canvas pixels; one step of red is 256 m.
- **Also:** the tiles themselves are about 3 m off in canyon country and hold a few corrupt points, so they are only the first look.
- **Rejected:** filtering spikes. Checked against USGS in Utah, about 4 of 5 points it flagged were real buttes.
