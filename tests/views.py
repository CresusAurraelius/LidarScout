"""Run python tests/views.py with Playwright and Chromium installed.

Use the real app and its pinned CDN scripts. Intercept terrain and imagery
requests so the test doesn't depend on USGS availability or live data.
"""
import array
from functools import lru_cache
import json
import math
from pathlib import Path
import shutil
from urllib.parse import parse_qs, unquote, urlsplit
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = "http://localhost/LidarScout/"
AREA = "at=36.200000,-112.200000,200x200@5"
NAME = "Ridge & trail #1 · 東京"


@lru_cache
def script(url):
    with urlopen(url, timeout=25) as response:
        return response.read()


def serve(route):
    url = route.request.url
    if url == URL:
        return route.fulfill(path=ROOT / "index.html")
    if url.startswith(URL + "js/"):
        return route.fulfill(path=ROOT / url[len(URL):], content_type="application/javascript")
    if url == URL + "spots.json":
        return route.fulfill(json=[])
    parts = urlsplit(url)
    if parts.path.endswith("/ridgeline.html"):
        return route.fulfill(body="<title>Ridgeline</title>", content_type="text/html")
    if parts.hostname in ("cdn.jsdelivr.net", "cdnjs.cloudflare.com") and parts.path.endswith(".js"):
        return route.fulfill(body=script(url), content_type="application/javascript")
    headers = {"Access-Control-Allow-Origin": "*"}
    if parts.hostname == "elevation.nationalmap.gov" and parts.path.endswith("/exportImage"):
        w, h = map(int, parse_qs(parts.query)["size"][0].split(","))
        grid = array.array("f", (1000 + 10*math.cos(x/20) + 10*math.sin(y/35)
                                 for y in range(h) for x in range(w)))
        return route.fulfill(body=grid.tobytes(), headers=headers)
    if parts.hostname.endswith(".nationalmap.gov"):
        return route.fulfill(json={"features": [], "count": 0}, headers=headers)
    return route.abort()


def serve_cliff(route):
    parts = urlsplit(route.request.url)
    if parts.hostname != "elevation.nationalmap.gov":
        return serve(route)
    w, h = map(int, parse_qs(parts.query)["size"][0].split(","))
    grid = array.array("f", (1060 if x < w/2 else 1000 for y in range(h) for x in range(w)))
    return route.fulfill(body=grid.tobytes(), headers={"Access-Control-Allow-Origin": "*"})


def serve_canyon(route):
    """V canyon running east along y=100 with a 60 m drop at x=100, and lower ground behind its north rim."""
    parts = urlsplit(route.request.url)
    if parts.hostname != "elevation.nationalmap.gov":
        return serve(route)
    w, h = map(int, parse_qs(parts.query)["size"][0].split(","))
    grid = array.array("f")
    for row in range(h):
        off = h - row - .5 - 100
        side = 0 if off > 8 else abs(off) + 10
        grid.extend(1000 + side + (60 if x < w/2 else 0) for x in range(w))
    return route.fulfill(body=grid.tobytes(), headers={"Access-Control-Allow-Origin": "*"})


def library(page):
    return page.evaluate("JSON.parse(localStorage.getItem('tabs'))")


def share(page):
    page.click("#shareView")
    link = page.input_value("#viewField")
    page.click("#viewSubmit")
    assert page.evaluate("navigator.clipboard.readText()") == link
    return link, json.loads(unquote(link.split("&view=")[1]))


def check(browser):
    errors = []

    def new_context(width):
        ctx = browser.new_context(viewport={"width": width, "height": 800},
                                  device_scale_factor=0.5, has_touch=width < 500,
                                  permissions=["clipboard-read", "clipboard-write"])
        ctx.route("**/*", serve)
        ctx.on("page", lambda p: p.on("pageerror", lambda error: errors.append(str(error))))
        return ctx

    context = new_context(1200)
    page = context.new_page()
    page.goto(URL + "#map")
    # Existing users have one key per area and a separate list of points.
    page.evaluate("""area => {
      localStorage.setItem('tabs', JSON.stringify(Array.from({length: 75}, (_, i) => ({
        key: 'at=35.' + String(i).padStart(6, '0') + ',-112.200000,200x200@5',
        name: 'Test ' + i, custom: true, used: i, size: '200 m'
      }))));
      localStorage.setItem('pts:' + area, '[[50,50,1000],[80,90,1001]]');
    }""", AREA)
    page.reload()
    page.goto(URL + "#" + AREA)
    page.wait_for_selector("#viewActions:visible")
    assert len(library(page)) == 76
    page.click("#mElev")
    page.click("#bCont")
    page.click("#saveView")
    page.fill("#viewField", NAME)
    page.click("#viewSubmit")
    link, view = share(page)
    assert view["name"] == NAME and view["contours"] and view["surface"] == "elev"
    assert view["points"] == [[50, 50, 1000], [80, 90, 1001]]

    page.click("#bClear")
    page.click(".tab[aria-selected=true] .x")
    page.wait_for_selector(".tab[aria-selected=true]")
    page.click("#allTabs")
    page.fill("#findTab", "Ridge")
    page.keyboard.press("Enter")
    expect(page.locator("#library")).not_to_be_visible()
    expect(page.locator("#read h2")).to_have_text(NAME, timeout=15000)
    assert share(page)[1] == view

    recipient = new_context(390).new_page()
    recipient.goto(link)
    recipient.wait_for_selector("#viewActions:visible")
    assert share(recipient)[1] == view
    recipient.reload()
    recipient.wait_for_selector("#viewActions:visible")
    assert len(library(recipient)) == 1
    recipient.context.close()

    other = context.new_page()
    other.goto(link)
    other.wait_for_selector("#viewActions:visible")
    expect(page.locator("#tabCount")).to_have_text("77", timeout=15000)
    other.close()
    page.click("#bClear")
    page.reload()
    page.wait_for_selector("#viewActions:visible")
    entries = library(page)
    assert len(entries) == 77
    assert entries[-1]["pose"]["points"] == view["points"]
    assert entries[-2]["pose"]["points"] == []
    assert entries[-2]["saved"]["points"] == view["points"]

    # Rope path: anchor 10 m back from the lip of a 60 m cliff, landing 5 m out from its foot.
    cliff = new_context(1200)
    cliff.route("**/exportImage*", serve_cliff)
    page = cliff.new_page()
    page.goto(URL + "#at=36.200000,-112.200000,200x200@1")
    page.wait_for_selector("#viewActions:visible")
    page.evaluate("__pts([[90, 100, 60], [105, 100, 0]])")
    path, drop = [float(x.split()[0]) for x in page.locator("#read .path b").all_inner_texts()]
    assert drop == -197 and abs(path - 243) <= 2, (path, drop)   # a straight line through the rock is 203
    page.evaluate("__pts([[90, 100, 60], [105, 100, 0], [135, 100, 0]])")
    rows = [float(x) for x in page.locator("#read tbody td:nth-child(5)").all_inner_texts()]
    assert abs(rows[0] - 243) <= 2 and abs(rows[1] - 98) <= 1, rows

    # Local slot minimum: points on the walls go sideways to the floor, and none goes over the drop or the rim.
    canyon = new_context(1200)
    canyon.route("**/exportImage*", serve_canyon)
    page = canyon.new_page()
    page.goto(URL + "#at=36.200000,-112.200000,200x200@1")
    page.wait_for_selector("#viewActions:visible")
    start = [[60, 104, 74], [96, 97, 73], [104, 103, 13], [150, 95, 15]]
    page.evaluate("p => { __pts(p); }", start)
    page.click("#bSideAll")
    moved = page.evaluate("__pts()")
    for (x0, _, z0), (x, y, z) in zip(start, moved):
        assert abs(y - 100) <= 1 and abs(x - x0) <= 1.5 and z0 - 6 < z < z0, moved
    page.click("#bUndo")
    assert page.evaluate("__pts()") == start
    page.click("#bUndo")
    assert page.evaluate("__pts().length") == 3
    page.evaluate("p => { __pts(p); }", start)
    for button, changed in (("#bSide", [3]), ("#bLow", [3]), ("#bLowAll", [0, 1, 2, 3])):
        page.click(button)
        assert [i for i, p in enumerate(page.evaluate("__pts()")) if p != start[i]] == changed, button
        page.keyboard.press("u")
        assert page.evaluate("__pts()") == start
    page.keyboard.press("Shift+N")
    assert page.evaluate("__pts()") == moved
    page.wait_for_timeout(1600)
    bar, prof = (page.locator(q).bounding_box() for q in ("#bar", "#prof"))
    assert prof["y"] + prof["height"] <= bar["y"], (bar, prof)

    # Stand here goes where you click: a measured point, open ground, or a spot on the map.
    def stand(button, x, y):
        page.click(button)
        expect(page.locator("#standTip")).to_be_visible()
        page.mouse.click(x, y)
        page.wait_for_url("**/ridgeline.html#at=*")
        at = [float(n) for n in page.url.split("#at=")[1].split(",")]
        page.goto(URL + "#at=36.200000,-112.200000,200x200@1")
        page.wait_for_selector("#viewActions:visible")
        return at

    page.click("#bStand")
    page.keyboard.press("Escape")
    expect(page.locator("#standTip")).to_be_hidden()
    first = [float(n) for n in page.locator("#read .ll").nth(1).inner_text().split("·")[1].split(",")]
    box = page.locator(".lab").first.bounding_box()
    assert math.dist(stand("#bStand", box["x"] + box["width"]/2, box["y"] + box["height"]/2), first) < 2e-6
    count = page.evaluate("__pts().length")
    ground = stand("#bStand", 500, 300)
    assert 1e-4 < math.dist(ground, [36.2, -112.2]) < 2e-3, ground
    assert page.evaluate("__pts().length") == count
    page.click("#bMap")
    page.wait_for_selector("#bEye")
    spot = stand("#bEye", 700, 400)
    assert 1e-5 < math.dist(spot, [36.2, -112.2]) < .1, spot
    assert not errors, errors


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which("chromium"),
                                     args=["--enable-unsafe-swiftshader"])
        check(browser)
        browser.close()
        print("3D view checks passed")
