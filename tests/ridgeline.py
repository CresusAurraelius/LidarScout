"""Run python tests/ridgeline.py with Playwright and Chromium installed.

Drives ridgeline.html with made-up terrain and photos in place of the real
services, so it needs no USGS and names no real place. Checks the mesh, contours,
photos that follow you, a dead photo server, routes behind a ridge, the
augmented-reality compass maths, and reopening a kept spot with no signal.
"""
import io
import json
import math
import re
import shutil
import zlib
from functools import lru_cache
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from urllib.request import urlopen

import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

# %% CONFIG
ROOT = Path(__file__).resolve().parents[1]
URL = "http://localhost/LidarScout/"
LAT, LON = 39.0, -105.0                  # any spot will do: zone 13's middle, where grid north is true north
X0, Y0 = 500000.0, 4316776.6             # the same spot in UTM metres
RIDGE_E, RIDGE_H = 600.0, 150.0          # a north-south ridge this far east and this high
WAIT = 90000

served = []                              # what was read from the lidar files
dead = set()                             # hosts or url parts that currently fail
CORS = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"}


# %% CODE
@lru_cache
def script(url):
    with urlopen(url, timeout=25) as response:
        return response.read()


def height(x, y):
    return 2000 + RIDGE_H * np.exp(-((x - X0 - RIDGE_E) / 80) ** 2) + 3 * np.sin(x / 40) * np.cos(y / 55)


def lzw(data):
    """The simplest valid TIFF LZW: every byte as itself, starting over before the codes get wider."""
    codes = []
    for i in range(0, len(data), 250):
        codes += [256, *data[i:i + 250]]
    bits = "".join(f"{c:09b}" for c in codes + [257])
    bits += "0" * (-len(bits) % 8)
    return int(bits, 2).to_bytes(len(bits) // 8, "big")


@lru_cache
def lidar_file(ix, iy, hole=False):
    """A small stand-in for a USGS 1 m file: 10 km square, 1 m and 4 m levels, only the blocks near the test spot filled in.
    The older kind (no hole) has no 6 m border, and as in the real ones its 4 m cells lie 2 m southwest of where the header says."""
    levels, blobs, at = [], [], 0
    for step in (1, 4):
        edge = 6 if hole else 0
        n, west, north, t = (10000 + 2 * edge) // step, ix * 10000 - edge, iy * 10000 + edge, 512
        cols, offs, lens = math.ceil(n / t), [], []
        for b in range(cols):
            for a in range(cols):
                skew = 2 if step == 4 and not hole else 0
                x = west + (a * t + np.arange(t) + .5) * step - skew
                y = north - (b * t + np.arange(t) + .5) * step - skew
                if step == 1 and max(abs(x.mean() - X0), abs(y.mean() - Y0)) > 1400:
                    offs.append(0), lens.append(0)
                    continue
                z = height(*np.meshgrid(x, y)).astype(">f4")
                if hole and x[0] > X0 + 200:
                    z[:] = -999999
                raw = z.view("u1").reshape(t, t, 4).transpose(0, 2, 1).reshape(t, t * 4)          # predictor 3
                raw = np.diff(raw.astype(int), axis=1, prepend=0).astype("u1").tobytes()
                blob = zlib.compress(raw, 1)
                offs.append(at), lens.append(len(blob)), blobs.append(blob)
                at += len(blob)
        levels.append((n, west, north, step, t, offs, lens))
    return levels, b"".join(blobs)


def tiff(ix, iy, hole=False):
    """Header with every table, then the blocks. All blocks deflate-packed; LZW is checked on its own."""
    levels, body = lidar_file(ix, iy, hole)
    base, out, pos = 200000, bytearray(200000), 8
    out[:8] = b"II*\0" + (8).to_bytes(4, "little")
    for k, (n, west, north, step, t, offs, lens) in enumerate(levels):
        tags = [(254, 4, [int(k > 0)]), (256, 4, [n]), (257, 4, [n]), (258, 3, [32]), (259, 3, [8]), (317, 3, [3]), (322, 3, [t]), (323, 3, [t]),
                (324, 4, [o + base if c else 0 for o, c in zip(offs, lens)]), (325, 4, lens), (339, 3, [3]), (33550, 12, [step, step, 0]),
                (33922, 12, [0, 0, 0, west, north, 0]), (34735, 3, [1, 1, 0, 2, 1025, 0, 1, 1, 3072, 0, 1, 26913]), (42113, 2, "-999999\0")]
        extra = pos + 2 + len(tags) * 12 + 4
        head = len(tags).to_bytes(2, "little")
        for tag, kind, v in tags:
            data = v.encode() if kind == 2 else np.array(v, {3: "<u2", 4: "<u4", 12: "<f8"}[kind]).tobytes()
            cell = data.ljust(4, b"\0")
            if len(data) > 4:
                out[extra:extra + len(data)] = data
                cell = extra.to_bytes(4, "little")
                extra += len(data) + len(data) % 2
            head += tag.to_bytes(2, "little") + kind.to_bytes(2, "little") + len(v).to_bytes(4, "little") + cell
        nxt = extra if k + 1 < len(levels) else 0
        out[pos:pos + len(head) + 4] = head + nxt.to_bytes(4, "little")
        pos = extra
    return bytes(out) + body


@lru_cache
def lidar_bytes(name):
    m = re.search(r"x(\d+)y(\d+)_(\w+)", name)
    return tiff(int(m[1]), int(m[2]), m[3] == "NEW")


def picture(w, h, colour, fmt="PNG"):
    out = io.BytesIO()
    Image.new("RGB", (w, h), colour).save(out, fmt)
    return out.getvalue()


def serve(route):
    url = route.request.url
    parts = urlsplit(url)
    if any(d in url for d in dead):
        return route.abort()
    if url.startswith(URL):
        path = ROOT / (parts.path[len("/LidarScout/"):] or "index.html")
        return route.fulfill(path=path) if path.is_file() else route.fulfill(status=404)
    if parts.hostname in ("cdn.jsdelivr.net", "cdnjs.cloudflare.com"):
        return route.fulfill(body=script(url), headers=CORS,
                             content_type="text/css" if url.endswith(".css") else "application/javascript")
    q = {k: v[0] for k, v in parse_qs(parts.query).items()}
    if "3DEPElevation" in url and "exportImage" in url:
        x0, y0, x1, y1 = map(float, q["bbox"].split(","))
        w, h = map(int, q["size"].split(","))
        x, y = np.meshgrid(x0 + (np.arange(w) + .5) * (x1 - x0) / w, y1 - (np.arange(h) + .5) * (y1 - y0) / h)
        return route.fulfill(body=height(x, y).astype("<f4").tobytes(), headers=CORS)
    if "3DEPElevation" in url and "/query" in url:                       # one 1 m survey over everything
        box = [[X0 - 9e4, Y0 - 9e4], [X0 - 9e4, Y0 + 9e4], [X0 + 9e4, Y0 + 9e4], [X0 + 9e4, Y0 - 9e4], [X0 - 9e4, Y0 - 9e4]]
        return route.fulfill(headers=CORS, json={"features": [{"attributes": {"Name": "Test", "LowPS": 1, "StartDate": 2020, "EndDate": 2020}, "geometry": {"rings": [box]}}]})
    if "terrarium" in url:                # the first look at far ground: flat, 2000 m
        return route.fulfill(body=picture(256, 256, ((32768 + 2000) // 256, (32768 + 2000) % 256, 0)), content_type="image/png", headers=CORS)
    if "tnmaccess" in url:                # two surveys here: the newer one is empty in the east
        w, s, e, n = map(float, q["bbox"].split(","))
        names = [f"https://prd-tnm.s3.amazonaws.com/1m/USGS_1M_13_x{x}y432_{p}.tif" for x, p in ((49, "OLD"), (49, "NEW"), (50, "NEW"))]       # the older file under x50 exists but isn't listed
        return route.fulfill(headers=CORS, json={"total": 3, "items": [{"downloadURL": u, "publicationDate": "2024-01-01" if "NEW" in u else "2019-01-01"} for u in names]})
    if "prd-tnm" in url:
        a, b = map(int, re.findall(r"\d+", route.request.headers["range"]))
        if "y432_" not in url:
            return route.fulfill(status=404, body="", headers=CORS)
        served.append((url, a, b))
        return route.fulfill(status=206, body=lidar_bytes(url)[a:b + 1], headers=CORS)
    if "stac/v1/search" in url:
        ring = [[[LON - 2, LAT - 2], [LON - 2, LAT + 2], [LON + 2, LAT + 2], [LON + 2, LAT - 2], [LON - 2, LAT - 2]]]
        return route.fulfill(headers=CORS, json={"links": [], "features": [
            {"id": f"naip{y}", "geometry": {"type": "Polygon", "coordinates": ring},
             "properties": {"datetime": f"{y}-06-01T00:00:00Z", "gsd": .6, "naip:year": str(y), "naip:state": "zz"}} for y in (2023, 2019)]})
    if "/item/bbox/" in url:
        w, h = (min(2048, int(v)) for v in re.search(r"/(\d+)x(\d+)\.", url).groups())   # like the real one, which shrinks silently
        return route.fulfill(body=picture(w, h, (200, 60, 60) if "naip2019" in url else (60, 160, 60)), content_type="image/png", headers=CORS)
    if "waybackconfig" in url:
        return route.fulfill(headers=CORS, json={"9": {"itemTitle": "World Imagery (Wayback 2025-01-01)", "metadataLayerUrl": "https://x.arcgis.com/m"}})
    if "/WMTS/" in url:
        return route.fulfill(body=picture(256, 256, (60, 60, 200)), content_type="image/png", headers=CORS)
    if parts.hostname and parts.hostname.endswith((".nationalmap.gov", ".geoplatform.gov")):
        return route.fulfill(headers=CORS, json={"features": []})
    return route.abort()


def settle(page):
    page.wait_for_function("!!mesh && !building && !loadGround.busy && Lidar.idle() && !Photos.busy && !glide && !dirty", timeout=WAIT, polling=200)


def turn_phone(page, compass, beta, gyro_zero=123):
    """The phone's back faces `compass` degrees from magnetic north; beta 90 = upright."""
    for _ in range(12):
        page.evaluate("""([a, b, off]) => ['deviceorientation', 'deviceorientationabsolute'].forEach(n => dispatchEvent(
          new DeviceOrientationEvent(n, {alpha: (a + (n === 'deviceorientation' ? off : 0)) % 360, beta: b, gamma: 0, absolute: n !== 'deviceorientation'})))""",
                      [(360 - compass) % 360, beta, gyro_zero])
        page.wait_for_timeout(50)
    return page.evaluate("""() => { for(let i = 0; i < 80; i++) aim(); const h = heading(); cam.getWorldDirection(look);
      return [h, Math.asin(look.z) / DEG]; }""")


def check(browser):
    errors = []
    context = browser.new_context(viewport={"width": 390, "height": 800}, is_mobile=True, has_touch=True, service_workers="block",
                                  geolocation={"latitude": LAT, "longitude": LON, "accuracy": 4},
                                  permissions=["geolocation", "camera", "accelerometer", "gyroscope", "magnetometer"])
    context.route("**/*", serve)
    context.add_init_script("""{ const real = CanvasRenderingContext2D.prototype.getImageData;     // what Brave and strict Firefox do
      CanvasRenderingContext2D.prototype.getImageData = function(...a){ const r = real.apply(this, a); for(let k = 0; k < 40; k++) r.data[(Math.random() * r.data.length / 4 | 0) * 4 + k % 3] ^= 1; return r; }; }""")
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{URL}ridgeline.html#at={LAT},{LON},90,0")
    settle(page)

    # standing on the ground, looking east at the ridge
    assert abs(page.evaluate("mesh.ez") - (float(height(X0, Y0)) + 1.65)) < .3
    assert abs(page.evaluate("heading()") - 90) < .1
    top = page.evaluate("Math.max(...Array.from({length: mesh.rows}, (_, j) => mesh.pos[(j * mesh.nAz + mesh.nAz / 4) * 3 + 2]))")
    assert abs(top - 2000 - RIDGE_H) < 4, top

    page.wait_for_function("/,90,0$/.test(location.hash)")       # the address keeps the direction you asked for

    # 1 m ground comes from the lidar files, piece by piece; the older survey fills the newer one's hole
    assert page.evaluate("Lidar.on && layers[0].d === 1 && !!layers[0].mask") and len(served) > 8
    for east, north in ((0, 0), (-333.3, 250.2), (410.7, -40.4)):
        z = page.evaluate(f"layerAt(layers[0], {X0 + east}, {Y0 + north})")
        assert z and abs(z - float(height(X0 + east, Y0 + north))) < .15, (east, north, z)
    n = len(served)
    page.evaluate("Lidar.setReach(FINE_STEPS[FINE_STEPS.length - 1])")
    settle(page)
    assert len(served) > n and any("OLD" in u for u, _, _ in served)
    for east, north in ((40, 900), (611.7, -40.4), (700.2, 512.9)):
        z = page.evaluate(f"layerAt(layers[0], {X0 + east}, {Y0 + north})")
        assert z and abs(z - float(height(X0 + east, Y0 + north))) < .15, (east, north, z)
    four = page.evaluate(f"layerAt(Lidar.clips.find(c => c.d === 4), {X0 + 900}, {Y0 + 300})")
    assert abs(four - float(height(X0 + 900, Y0 + 300))) < .4, four
    code = (ROOT / "js/ridge/lidar-worker.js").read_text()
    sample = bytes((i * 7 + i // 300) % 256 for i in range(3000))
    assert page.evaluate("([c, a, n]) => Array.from(new Function(c + ';return unLzw')()(new Uint8Array(a), n))", [code, list(lzw(sample)), 3000]) == list(sample)

    # topo at 1 m is what opens; a browser that alters canvas pixels can't grow spikes
    assert page.evaluate("[Photos.src, groundMat.uniforms.cint.value, groundMat.uniforms.photo.value]") == ["none", 1, 0]
    lo, hi = page.evaluate(f"""async () => {{ const u = utmFor({LAT}, {LON}), [x, y] = u.fwd({LON}, {LAT});
      const z = (await tileLayer(specBox(u, x, y, SPECS[2]), 14, () => false)).z; return [z.reduce((a, b) => Math.min(a, b)), z.reduce((a, b) => Math.max(a, b))]; }}""")
    assert abs(lo - 2000) < .01 and abs(hi - 2000) < .01, (lo, hi)
    assert page.evaluate("layers.every(l => !l.quick)")          # USGS has replaced the first look

    # contours
    page.evaluate("$('cStep').value = 1; $('cStep').oninput({target: $('cStep')})")
    assert page.evaluate("groundMat.uniforms.cint.value") == 1 and page.inner_text("#cOut") == "1 m"

    # a date stays put when you walk far away: the photo comes along
    page.evaluate("Photos.show(u, here.x, here.y, 'naip', '2019')")
    settle(page)
    assert page.evaluate("Photos.pick.id") == "2019"
    page.evaluate(f"standAt({LAT + .05}, {LON})")
    settle(page)
    assert page.evaluate("Photos.pick.id") == "2019"
    assert page.evaluate("Photos.rings.every(r => r && Math.abs(r.y - here.y) < r.half * .4)")
    assert page.evaluate("[0, 1, 2, 3].every(i => groundMat.uniforms['r' + i].value.w === 1)")

    # big photos come in pieces that fit the service's 2048 px limit, with no gaps
    size, holes = page.evaluate("""async () => {
      const F = {...Photos.frame(u, here.x, here.y, 2), cap: 3000}, bm = await createImageBitmap(await imgFetch(F, {...Photos.pick, gsd: .6}, () => {}));
      const g = new OffscreenCanvas(40, 40).getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(bm, 0, 0, 40, 40);
      return [bm.width, g.getImageData(0, 0, 40, 40).data.filter((v, i) => i % 4 === 3 && v < 200).length]; }""")
    assert size == 3000 and holes == 0, (size, holes)

    # photo server down: say so, and use the stand-in rather than nothing
    dead.add("planetarycomputer")
    page.evaluate("Photos.lists.clear(); Photos.show(u, here.x, here.y, 'auto')")
    settle(page)
    assert "answering" in page.inner_text("#chip") and page.evaluate("Photos.rings.every(r => r.label === 'Esri')")
    dead.clear()

    # a trail over the ridge: near side in view, far side hidden
    page.evaluate(f"standAt({LAT}, {LON}, {{heading: 90}})")
    settle(page)
    m = 1 / (111320 * math.cos(math.radians(LAT)))
    line = " ".join(f"{LON + e * m},{LAT},0" for e in range(200, 1400, 100))
    kml = f'<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><name>Test trail</name><LineString><coordinates>{line}</coordinates></LineString></Placemark></kml>'
    page.set_input_files("#rFile", {"name": "t.kml", "mimeType": "text/xml", "buffer": kml.encode()})
    page.wait_for_function("Routes.spots.length > 50", timeout=WAIT)
    blocked = page.evaluate("""() => [580, 1100].map(e => { const s = Routes.spots.reduce((a, b) => Math.abs(b.x - here.x - e) < Math.abs(a.x - here.x - e) ? b : a);
      const r = sightline(layers, here.x, here.y, mesh.ez, s.x, s.y, s.z + ROUTE_LIFT).block; return r && r.r; })""")
    assert blocked[0] is None and abs(blocked[1] - RIDGE_E) < 60, blocked
    page.evaluate("openSheet('')")

    page.evaluate("usePhoto('auto')")
    settle(page)

    # free move: fly up and forward, measure between two clicks, come back down
    page.evaluate(f"standAt({LAT}, {LON}, {{heading: 90, pitch: 20}})")
    settle(page)
    page.keyboard.press("f")               # the mouse steers at once; Tab gives the cursor back
    page.wait_for_function("Fly.steering", timeout=WAIT)
    y0, p0 = page.evaluate("[yaw, pitch]")
    page.evaluate("canvas.onpointermove({movementX: 50, movementY: 20})")
    y1, p1 = page.evaluate("[yaw, pitch]")
    assert y1 > y0 and p1 < p0, "right turns right, down looks down"
    page.keyboard.press("Tab")
    page.wait_for_function("!Fly.steering && Fly.on", timeout=WAIT)
    page.focus("#fine")
    page.keyboard.press("Tab")
    page.wait_for_function("Fly.steering", timeout=WAIT)
    page.evaluate("pitch = -.6; aim(); render(); canvas.onpointerdown({button: 0})")
    assert page.evaluate("Fly.pts.length") == 1, "a click measures at the crosshair"
    page.evaluate("Fly.pts = []; Fly.draw(); yaw = %r; pitch = %r" % (y0, p0))
    page.keyboard.press("Tab")
    page.wait_for_function("!Fly.steering", timeout=WAIT)
    mm = page.evaluate("[cam.fov = 2 * Math.atan(12 / 50) / DEG, cam.aspect = 1.5, lensMm()][2]")   # a 50 mm lens on a 3:2 frame
    assert abs(mm - 50) < .1, mm
    page.evaluate("resize(); setFov()")
    page.keyboard.down("w")
    page.keyboard.down(" ")
    page.wait_for_function("Fly.v.z > 5", timeout=WAIT)
    page.keyboard.up(" ")
    page.wait_for_function("Fly.height() > 40 && here.x - Fly.x0 > 100 || (Fly.x0 ??= here.x, false)", timeout=WAIT)
    page.keyboard.up("w")
    page.wait_for_function("!Fly.moving && !Fly.restAt", timeout=WAIT)
    settle(page)
    assert abs(page.evaluate("heading()") - 90) < 1 and page.evaluate("spotList().length") >= 1
    page.evaluate("pitch = -.6; redraw()")
    page.wait_for_function("!dirty")
    page.touchscreen.tap(150, 420)
    assert page.inner_text("#mDist") == "Click a second spot"
    page.touchscreen.tap(240, 300)
    a, b = page.evaluate("Fly.pts.map(p => [p.x, p.y, p.z])")
    feet = float(page.inner_text("#mDist").split(" ft")[0].replace(",", ""))
    rise = page.inner_text("#mElev")
    assert abs(feet - math.dist(a, b) * 3.28084) < 1, (feet, a, b)
    assert abs(b[2] - float(height(b[0], b[1]))) < 1.5 and rise[0] == ("+" if b[2] >= a[2] else "−"), rise
    assert abs(float(rise[1:].split(" ft")[0]) - abs(b[2] - a[2]) * 3.28084) < 1, rise
    page.evaluate("Fly.stop()")
    settle(page)
    assert abs(page.evaluate("cam.position.z - groundAt(layers, here.x, here.y)") - 1.65) < .1 and page.is_hidden("#meas")

    # augmented reality: compass + declination, whatever the gyro calls zero; dragging takes over from the compass
    page.click("#bAR")
    page.wait_for_function("inAR && Phone.fix", timeout=WAIT)
    decl = page.evaluate(f"declination({LAT}, {LON})")
    assert 5 < decl < 10, decl
    for compass, beta in ((60, 90), (200, 75), (350, 110)):
        h, p = turn_phone(page, compass, beta)
        assert abs((h - compass - decl + 180) % 360 - 180) < .3 and abs(p - (beta - 90)) < .3, (compass, beta, h, p)
    page.evaluate("Phone.align(-.1, 0)")
    h, _ = turn_phone(page, 60, 90)
    assert abs(h - 60 - decl - math.degrees(.1)) < .5 and page.evaluate("Phone.locked"), h
    page.click("#bAR")
    page.wait_for_function("!inAR && !motion")

    # no signal: the kept copy opens by itself, trail included
    page.wait_for_function("spotList().length > 0", timeout=WAIT)
    dead.update(("nationalmap", "planetarycomputer", "amazonaws", "prd-tnm", "arcgis", "geoplatform"))
    page.goto("about:blank")
    page.goto(f"{URL}ridgeline.html#at={LAT},{LON},90,0")
    settle(page)
    assert page.evaluate("fromKept && layers.length === SPECS.length && Photos.rings.some(Boolean) && Routes.list.length === 1")
    dead.clear()
    assert not errors, errors


if __name__ == "__main__":
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(executable_path=shutil.which("chromium") or shutil.which("google-chrome"),
                                    args=["--enable-unsafe-swiftshader", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"])
        check(chrome)
        chrome.close()
        print("Ridgeline checks passed")
