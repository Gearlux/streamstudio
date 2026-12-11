"""The page's theme (``frontend/src/theme.ts``), driven by headless chromium against the BUILT page.

The theme in force is ``<html data-theme="dark|light">``: auto (the browser's own) unless the browser keeps a choice
(``streamstudio:theme``), and — in a frame of a page of the same origin that has a theme, as a host shows the editor in
its tab or its settings panel — the framing page's, followed as it changes. The framing page here is a route of the
test's own beside the editor, the way a host serves its page beside the mounted editor.

Skipped without the built page or headless chromium, as ``test_canvas.py`` is.
"""

import threading
from pathlib import Path
from typing import Any, Iterator

import pytest
from werkzeug.serving import make_server

from streamstudio.app import create_app

playwright_api = pytest.importorskip(
    "playwright.sync_api", reason="playwright is not installed (pip install playwright)"
)

GRAPH = """\
contract: !class:recordstream.GraphContract
  classes: [cat, dog]
runnable: !class:recordstream.Stream
  source: !class:recordstream.ListSource
    items: []
"""

FRAMING = """<!doctype html><html lang="en" data-theme="{theme}"><head><meta charset="utf-8"><title>host</title></head>
<body><iframe id="editor" src="/?graph=pets&embed=1" style="width:1200px;height:700px"></iframe></body></html>"""


@pytest.fixture(scope="module")
def browser() -> Iterator[Any]:
    with playwright_api.sync_playwright() as playwright:
        try:
            launched = playwright.chromium.launch()
        except playwright_api.Error as exc:
            pytest.skip(f"headless chromium is not installed (playwright install chromium): {exc}")
        yield launched
        launched.close()


@pytest.fixture
def server(tmp_path: Path) -> Iterator[str]:
    if not (Path(__file__).resolve().parents[1] / "streamstudio" / "canvas" / "index.html").exists():
        pytest.skip("the package carries no built page")
    (tmp_path / "graphs").mkdir()
    (tmp_path / "graphs" / "pets.yaml").write_text(GRAPH)
    app = create_app(tmp_path / "graphs", templates_dir=tmp_path / "templates")
    app.add_url_rule("/framing/<theme>", "framing", lambda theme: FRAMING.format(theme=theme))
    httpd = make_server("127.0.0.1", 0, app, threaded=True)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{httpd.server_port}"
    httpd.shutdown()
    thread.join(timeout=10)


def _theme(page: Any) -> str:
    return str(page.evaluate("() => document.documentElement.dataset.theme"))


def _background(page: Any) -> str:
    return str(page.evaluate("() => getComputedStyle(document.body).backgroundColor"))


def _ready(page: Any) -> None:
    page.wait_for_selector('.app[data-graph="pets"][data-ready="true"]')


class TestOnAPageOfItsOwn:
    def test_auto_is_the_browsers_own_and_follows_it(self, browser: Any, server: str) -> None:
        page = browser.new_page(color_scheme="dark")
        page.goto(f"{server}/?graph=pets")
        _ready(page)
        assert (_theme(page), _background(page)) == ("dark", "rgb(20, 20, 28)")
        page.emulate_media(color_scheme="light")
        page.wait_for_function("() => document.documentElement.dataset.theme === 'light'")
        assert _background(page) == "rgb(246, 246, 250)"
        page.close()

    def test_a_kept_choice_holds_against_the_browser(self, browser: Any, server: str) -> None:
        page = browser.new_page(color_scheme="dark")
        page.goto(f"{server}/?graph=pets")
        page.evaluate("() => localStorage.setItem('streamstudio:theme', 'light')")
        page.reload()
        _ready(page)
        assert _theme(page) == "light"
        page.close()


class TestInAHostsFrame:
    def test_the_editor_follows_the_hosts_theme_as_it_changes(self, browser: Any, server: str) -> None:
        page = browser.new_page(color_scheme="dark")
        page.goto(f"{server}/framing/light")
        framed = (
            "(theme) => { const d = document.getElementById('editor').contentDocument;"
            " return !!d && !!d.querySelector('.app[data-ready=\"true\"]')"
            " && d.documentElement.dataset.theme === theme; }"
        )
        page.wait_for_function(framed, arg="light", timeout=30000)
        page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
        page.wait_for_function(framed, arg="dark", timeout=5000)
        page.close()

    def test_the_hosts_theme_wins_over_a_kept_choice(self, browser: Any, server: str) -> None:
        page = browser.new_page(color_scheme="dark")
        page.goto(f"{server}/?graph=pets")
        page.evaluate("() => localStorage.setItem('streamstudio:theme', 'dark')")
        page.goto(f"{server}/framing/light")
        page.wait_for_function(
            "() => { const d = document.getElementById('editor').contentDocument;"
            " return !!d && !!d.querySelector('.app[data-ready=\"true\"]')"
            " && d.documentElement.dataset.theme === 'light'; }",
            timeout=30000,
        )
        page.close()
