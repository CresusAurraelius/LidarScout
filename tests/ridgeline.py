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

dead = set()                             # hosts or url parts that currently fail
CORS = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"}


# %% CODE
@lru_cache
def script(url):
    with urlopen(url, timeout=25) as response:
        return response.read()


def height(x, y):
    return 2000 + RIDGE_H * np.exp(-((x - X0 - RIDGE_E) / 80) ** 2) + 3 * np.sin(x / 40) * np.cos(y / 55)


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
    if "terrarium" in url:                # flat far ground at 2000 m, with corrupt points like the real tiles and one real butte
        z = np.full((256, 256), 2000.0)
        z[100, 60], z[100, 59], z[99, 60], z[30, 200] = 2090, 2040, 2045, 1930
        rows, cols = np.mgrid[:256, :256]
        z = np.maximum(z, 2100 - np.maximum(0, np.hypot(rows - 180, cols - 180) - 12) * 25) + 32768
        out = io.BytesIO()
        Image.fromarray(np.stack([z // 256, z % 256, np.zeros_like(z)], -1).astype("uint8")).save(out, "PNG")
        return route.fulfill(body=out.getvalue(), content_type="image/png", headers=CORS)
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
    page.wait_for_function("!!mesh && !building && !loadGround.busy && !Photos.busy && !glide && !dirty", timeout=WAIT, polling=200)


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

    # topo at 1 m is what opens; corrupt points are gone and the butte is not
    assert page.evaluate("[Photos.src, groundMat.uniforms.cint.value, groundMat.uniforms.photo.value]") == ["none", 1, 0]
    lo, hi, odd = page.evaluate("""() => { const z = layers.find(l => l.d === 10).z; let lo = 1e9, hi = 0, odd = 0;
      for(const v of z){ lo = Math.min(lo, v); hi = Math.max(hi, v); } const L = layers.find(l => l.d === 10);
      for(let i = 3; i < z.length - 3; i++) if(z[i] > 2005 && z[i - 3] < 2001 && z[i + 3] < 2001) odd++; return [lo, hi, odd]; }""")
    assert lo > 1998 and 2099 < hi < 2101 and odd == 0, (lo, hi, odd)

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
    page.evaluate("Fly.start()")
    page.keyboard.down("w")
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
    dead.update(("nationalmap", "planetarycomputer", "amazonaws", "arcgis", "geoplatform"))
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
