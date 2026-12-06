"""Phase 4: the static frontend is served next to the API and stays self-contained."""
import pathlib
import re

import pytest
from fastapi.testclient import TestClient

import tachycam.api as api

FRONTEND = pathlib.Path(__file__).resolve().parent.parent / "frontend"
SAMPLES = {  # file -> (level at age 8 months, rate_rounded)
    "synthetic-36.mp4": ("NOT_FAST", 36),
    "synthetic-52.mp4": ("FAST_BREATHING", 52),
    "synthetic-still.mp4": ("RECOUNT", None),
}


@pytest.fixture()
def client():
    with TestClient(api.app) as c:
        yield c


def test_root_serves_the_app(client):
    r = client.get("/")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/html")
    assert '<script type="module" src="app.js">' in r.text
    assert "Content-Security-Policy" in r.text and "connect-src 'self'" in r.text


@pytest.mark.parametrize("path,ctype", [("/app.js", "javascript"), ("/config.js", "javascript"),
                                        ("/strings.js", "javascript"), ("/live.js", "javascript"),
                                        ("/manual.js", "javascript"), ("/theme.js", "javascript"),
                                        ("/styles.css", "text/css"), ("/icon.svg", "image/svg+xml"),
                                        ("/manifest.webmanifest", "manifest+json"),
                                        ("/fonts/ibm-plex-sans-latin-400-normal.woff2", "font/woff2"),
                                        ("/fonts/ibm-plex-mono-latin-600-normal.woff2", "font/woff2")])
def test_assets_have_correct_content_types(client, path, ctype):
    r = client.get(path)
    assert r.status_code == 200 and ctype in r.headers["content-type"]


@pytest.mark.parametrize("path", ["/api/health", "/api/info", "/api"])
def test_api_routes_still_return_json(client, path):
    r = client.get(path)
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/json")
    assert r.json()


def test_frontend_references_no_external_urls():
    allowed = {"http://www.w3.org/2000/svg"}
    found = []
    for f in FRONTEND.rglob("*"):
        if f.suffix in {".html", ".js", ".css", ".svg", ".json"}:
            for url in re.findall(r"https?://[^\s\"'`)<>]+", f.read_text()):
                if url not in allowed:
                    found.append(f"{f.name}: {url}")
    assert not found


def test_every_font_in_the_stylesheet_ships_with_its_licence():
    css = (FRONTEND / "styles.css").read_text()
    fonts = re.findall(r'url\("(fonts/[^"]+)"\)', css)
    assert fonts and all((FRONTEND / f).is_file() for f in fonts)
    assert (FRONTEND / "fonts" / "OFL.txt").read_text().find("SIL Open Font License") >= 0


def test_frontend_has_no_inline_scripts_or_styles():
    html = (FRONTEND / "index.html").read_text()
    assert "style=" not in html and "<style" not in html
    assert not re.search(r"<script(?![^>]*\bsrc=)[^>]*>", html)
    assert all("innerHTML" not in f.read_text() for f in FRONTEND.glob("*.js"))


@pytest.mark.parametrize("name", sorted(SAMPLES))
def test_sample_clips_give_their_expected_result(client, name):
    path = FRONTEND / "samples" / name
    if not path.exists():
        pytest.skip("sample clip not present")
    level, rate = SAMPLES[name]
    with path.open("rb") as f:
        r = client.post("/api/analyze", files={"video": (name, f, "video/mp4")}, data={"age_months": "8"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["triage"]["level"] == level and body["rate_rounded"] == rate
