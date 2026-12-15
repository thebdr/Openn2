"""The shipped web diagnosis page (C-050 M3, Shared/Templates/WebServer/SafetyDiagnosis) as phase 650 bundles it:
the files it ships, no external URL (the CPU serves everything), the Web API methods it can send (read-only: the
anonymous login, Api.Browse, PlcProgram.Read / Browse and the diagnostics reads of newer firmware - never a write or
an acknowledgement), every text set as text (no HTML sink), the size budget,
the mock simulator loaded only on a local host, the plant.json keys it reads all present in build_plant's
output, and the drawing's positions export read back by the loader (M5). The page's behaviour itself is checked in a browser against the mock (evidence C-050 M3)."""
import json
import os
import re

from _harness import run, eq, ok
from pipeline5 import config
from pipeline5.systems.plc_based.siemens_s7.safety import webui_model as model
from pipeline5.systems.plc_based.siemens_s7.safety import webui_project as project
import test_webui_model as fixture

PAGE = ("index.html", "app.js", "app.css", "icons.svg")
PAGE_BUDGET = 500 * 1024          # what every browser loads besides the project's data (user 2026-11-06; 120 KB before)
MOCK_BUDGET = 24 * 1024           # the dev preview's simulator, loaded only on a local host
READ_ONLY = {"Api.Login", "Api.Logout", "Api.Browse", "PlcProgram.Read", "PlcProgram.Browse",
             # a PROFINET node's and the CPU's diagnostics on newer firmware (js/71_nodediag.js, js/72_cpudiag.js) -
             # reads that need read_diagnostics
             "Project.ReadLanguages", "Modules.Browse", "Modules.ReadStatus", "Alarms.Browse", "DiagnosticBuffer.Browse"}
# XML namespace names, never fetched: SVG's, and the Excel export's (js/05_xlsx.js builds every one from this base)
NAMESPACES = {"http://www.w3.org/2000/svg", "http://schemas.openxmlformats.org/"}
# the lists that filter by a regular expression and export what it shows (user 2026-11-19); custom data exports only
FILTERED = ("js/61_lists.js", "js/64_faults.js", "js/71_nodediag.js", "js/72_cpudiag.js")


def _files():
    return dict(project.bundle(config.WEBAPP_TEMPLATE_DIR))


def _text(files, name):
    return files[name].decode("utf-8")


def test_the_files_it_ships():
    files = _files()
    eq(sorted(files), ["app.css", "app.js", "icons.svg", "index.html", "mock.js"], "the page + the dev simulator")
    js = _text(files, "app.js")
    parts = re.findall(r"^// --- (js/[^ ]+) ---$", js, re.M)
    eq(parts, sorted(parts), "app.js = js/*.js in name order")
    ok(parts[0] == "js/00_util.js" and parts[-1] == "js/99_boot.js", "the helpers first, the boot last")
    html = _text(files, "index.html")
    eq(re.findall(r'<script\b[^>]*\bsrc="([^"]+)"', html), ["app.js"], "index.html loads app.js only")
    eq(re.findall(r'<link\b[^>]*\bhref="([^"]+)"', html), ["app.css"], "and app.css only")
    ok("Read-only diagnostic display, not a safety function." in html, "the footer says what the page is not")
    csp = re.search(r'http-equiv="Content-Security-Policy" content="([^"]+)"', html)
    ok(csp and "connect-src 'self'" in csp.group(1) and "script-src 'self'" in csp.group(1), "same-origin only")


def test_no_external_url():
    files = _files()
    for name, data in files.items():
        text = data.decode("utf-8")
        urls = set(re.findall(r"(?i)\b(?:https?:)?//[a-z0-9-]+(?:\.[a-z0-9-]+)+[^\s\"'<>)]*", text)) - NAMESPACES
        eq(sorted(urls), [], f"{name}: no URL leaves the CPU")
        ok(not re.search(r"@import|url\(\s*['\"]?(?:https?:)?//", text), f"{name}: no remote CSS resource")


def test_read_only_web_api_methods():
    files = _files()
    for name in ("app.js", "mock.js"):
        text = _text(files, name)
        methods = set(re.findall(r"\b(?:Api|PlcProgram|Plc|WebApp|Files|DataLogs|Alarms|Project|Modules|Syslog|"
                                 r"Redundancy|Failsafe|DiagnosticBuffer)\.[A-Z][A-Za-z]+\b", text))
        ok(methods <= READ_ONLY, f"{name} names only {sorted(READ_ONLY)}: {sorted(methods - READ_ONLY)}")
    allow = re.search(r"var READ_ONLY = \{([^}]*)\}", _text(files, "app.js"))
    ok(allow, "the client's method allowlist")
    eq(set(re.findall(r'"([A-Za-z]+\.[A-Za-z]+)": true', allow.group(1))), READ_ONLY, "the allowlist is the read set")
    ok('password: ""' in _text(files, "app.js"), "the anonymous login's empty password - no secret in the page")


def test_texts_are_text():
    files = _files()
    sinks = ("innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function",
             "setAttribute(\"style\"", ".style.", "javascript:")
    for name in ("app.js", "mock.js", "index.html"):
        text = _text(files, name)
        eq([s for s in sinks if s in text], [], f"{name}: no HTML or code sink")


def test_size_budget():
    files = _files()
    page = sum(len(files[name]) for name in PAGE)
    ok(page <= PAGE_BUDGET, f"the page is {page} bytes (budget {PAGE_BUDGET})")
    ok(len(files["mock.js"]) <= MOCK_BUDGET, f"mock.js is {len(files['mock.js'])} bytes (budget {MOCK_BUDGET})")


def test_app_css_is_lean():
    """app.css = the css/ files without their comments (webui_project._lean_css): only the file notes are left,
    and every rule and declaration of the template is still there."""
    css = _text(_files(), "app.css")
    eq(re.findall(r"/\*.*?\*/", css, re.S), [f"/* --- {name} --- */" for name in sorted(
        "css/" + n for n in os.listdir(os.path.join(config.WEBAPP_TEMPLATE_DIR, "css")) if n.endswith(".css"))],
       "the file notes are the only comments")
    raw = "".join(open(os.path.join(config.WEBAPP_TEMPLATE_DIR, "css", n), encoding="utf-8").read()
                  for n in os.listdir(os.path.join(config.WEBAPP_TEMPLATE_DIR, "css")) if n.endswith(".css"))
    eq([s for s in re.findall(r'"[^"\n]*"', raw) if "/*" in s or "*/" in s], [], "no CSS string holds a comment marker")
    source = re.sub(r"/\*.*?\*/", "", raw, flags=re.S)
    for mark in "{};":
        eq(css.count(mark), source.count(mark), f"every {mark!r} of the template is kept")


def test_app_js_is_lean():
    """app.js = the js/ files without indentation and comments (webui_project._lean_js): no line of it ends in a
    ` // ` comment, a comment dropped after code was outside every string (its line's quotes balanced, none
    escaped), no string of the template holds ` // `, and the code of every line is kept."""
    js = _text(_files(), "app.js")
    eq([line for line in js.splitlines() if re.search(r"\s// ", line)], [], "no comment after code is left")
    names = sorted(n for n in os.listdir(os.path.join(config.WEBAPP_TEMPLATE_DIR, "js")) if n.endswith(".js"))
    kept = 0
    for name in names:
        for number, raw in enumerate(open(os.path.join(config.WEBAPP_TEMPLATE_DIR, "js", name), encoding="utf-8"), 1):
            line = raw.strip()
            if not line or line.startswith("//"):
                continue
            ok(not re.search(r'"[^"]* // [^"]*"' + "|'[^']* // [^']*'", line), f"js/{name}:{number}: a string holds ' // '")
            cut = re.search(r"\s+// .*$", line)
            if cut:
                code = line[:cut.start()]
                ok(code.count('"') % 2 == 0 and code.count("'") % 2 == 0 and "\\" not in code.replace("\\\\", ""),
                   f"js/{name}:{number}: the comment might sit in a string: {line[:80]}")
                line = code
            ok(line in js, f"js/{name}:{number}: its code is in app.js")
            kept += 1
    ok(kept > 1000, f"{kept} code lines checked")


def test_the_mock_only_on_a_local_host():
    files = _files()
    js, html = _text(files, "app.js"), _text(files, "index.html")
    ok("mock.js" not in html, "index.html never loads the simulator")
    eq(js.count('loadScript("mock.js")'), 1, "one place loads it")
    guard = re.search(r"var LOCAL = \[(.*?)\];", js)
    ok(guard, "the local-host list")
    eq(sorted(re.findall(r'"([^"]+)"', guard.group(1))), sorted(["localhost", "127.0.0.1", "[::1]", "::1"]),
       "loopback names only - never a CPU address")
    ok("SD.mockWanted() ? loadScript" in js and "LOCAL.indexOf(location.hostname) >= 0" in js, "gated on the host")
    ok("SIMULATED DATA" in js, "a mock page says so")


def _part(js, name):
    """One js/ file's text inside app.js (between its `// --- js/... ---` line and the next)."""
    return re.search(r"^// --- %s ---$(.*?)(?=^// --- js/|\Z)" % re.escape(name), js, re.M | re.S).group(1)


def test_the_plant_keys_it_reads_exist():
    plant, _findings = fixture._build()
    plant = json.loads(model.to_json(plant))
    js = _text(_files(), "app.js")
    top = set(re.findall(r"\bplant\.([a-z_]+)\b", js)) - {"json"}
    eq(sorted(top - set(plant)), [], "every plant.<key> the page reads is in plant.json")
    for key, rx, text in (("polling", r"\bpolling\.([a-z_]+)\b", js), ("diag", r"\b(?:plant|this)\.diag\.([a-z_]+)\b", js),
                          ("layout", r"\blayout\.([a-z_]+)\b", js),
                          ("custom_data", r"\bcfg\.([a-z_]+)\b", _part(js, "js/66_custom.js"))):
        used = set(re.findall(rx, text))
        ok(used, f"the page reads {key}")
        eq(sorted(used - set(plant[key])), [], f"every {key}.<key> the page reads is in plant.json")
    for kind in plant["kinds"]:
        ok(re.search(r'<symbol id="%s"' % re.escape(kind["icon"]), _text(_files(), "icons.svg")),
           f"icons.svg has the {kind['kind']} icon {kind['icon']!r}")


def test_the_positions_round_trip():
    """[[C-050]] M5: the drawing's edit mode exports webui_positions.csv (SD.positionsCsv) - its header is the
    loader's columns, CRLF, csv quoting - and such a file loads back through config.load_webui_positions exactly.
    The browser side (the export of the unedited positions byte-identical to the file 650 read) is evidence."""
    import tempfile
    from pipeline5.config import loaders
    js = _part(_text(_files(), "app.js"), "js/55_drawing.js")
    head = re.search(r'var rows = \[\[([^\]]*)\]\];', js)
    ok(head, "the exporter's header row")
    eq(tuple(re.findall(r'"([a-z]+)"', head.group(1))), loaders.WEBUI_POSITION_COLUMNS, "the loader's columns")
    ok('.join("\\r\\n")' in js and "toFixed(1)" in js, "CRLF rows, one decimal")
    text = ('kind,fld,x,y\r\ncontactor,=LB-AE01-Q32001/Q32002,1205.6,405.2\r\n'
            'estop,"=ES-0040, moved",1080.4,2280.4\r\n')
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "webui_positions.csv")
        open(path, "w", newline="", encoding="utf-8").write(text)
        rows = config.load_webui_positions("webui/webui_positions.csv", path=path)
    eq(rows, [{"kind": "contactor", "fld": "=LB-AE01-Q32001/Q32002", "x": 1205.6, "y": 405.2},
              {"kind": "estop", "fld": "=ES-0040, moved", "x": 1080.4, "y": 2280.4}], "read back as written")
    image = set(re.findall(r"\bimage\.([a-z_]+)\b", js))
    ok(image, "the drawing reads plant.layout.image")
    eq(sorted(image - {"file", "width", "height", "view_box"}), [], "only what 650 measures (webui_project.measure)")


def test_the_postits_round_trip():
    """[[C-050]] the drawing's post-its (user 2026-11-26): edit mode exports webui_postits.csv (SD.postitsCsv) - the
    loader's columns, CRLF, csv quoting - and such a file loads back through config.load_webui_postits exactly; the
    page reads plant.layout.postits, keeps its edits per project and its post-it text short of the loader's limits."""
    import tempfile
    from pipeline5.config import loaders
    js = _part(_text(_files(), "app.js"), "js/55_drawing.js")
    exporter = js[js.index("SD.postitsCsv = function"):]
    head = re.search(r'var rows = \[\[([^\]]*)\]\];', exporter)
    ok(head, "the post-its exporter's header row")
    eq(tuple(re.findall(r'"([a-z]+)"', head.group(1))), loaders.WEBUI_POSTIT_COLUMNS, "the loader's columns")
    ok('SD.download("webui_postits.csv", SD.postitsCsv(posts)' in js, "Download webui_postits.csv")
    ok("ctx.plant.layout.postits" in js and '"pl5-postits-v1:"' in js, "the project's post-its, this browser's edits")
    text = 'x,y,text\r\n1840.3,1368.4,Maintenance area: guard removed\r\n608.0,699.5,"Ask ""Luca"", 214\nnext"\r\n'
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "webui_postits.csv")
        open(path, "w", newline="", encoding="utf-8").write(text)
        rows = config.load_webui_postits(path=path)
    eq(rows, [{"x": 1840.3, "y": 1368.4, "text": "Maintenance area: guard removed"},
              {"x": 608.0, "y": 699.5, "text": 'Ask "Luca", 214\nnext'}], "read back as written")


def test_every_kind_icon_is_drawn():
    svg = _text(_files(), "icons.svg")
    for kind in config.load_webui_kinds():
        ok(f'<symbol id="{kind["icon"]}"' in svg, f"device_kinds.csv {kind['kind']}: icons.svg#{kind['icon']}")
    views = re.findall(r'SD\.view\("([a-z]+)", \{[^}]*?\bicon: "([a-z]+)"', _text(_files(), "app.js"))
    ok(len(views) >= 10, f"{len(views)} views found")
    for view, icon in views:
        ok(f'<symbol id="{icon}"' in svg, f"view {view}: icons.svg#{icon}")


def test_filters_and_exports():
    """[[C-050]] (user 2026-11-19): every list of FILTERED filters by one regular expression (SD.regexFilter) and
    exports what it shows (SD.exportButtons, Excel or csv); custom data exports. The Excel writer builds its namespace
    names from one base, and writes text cells only (inline strings: an FLD's "=" never a formula). The workbooks
    themselves are checked by opening them (evidence)."""
    js = _text(_files(), "app.js")
    for name in FILTERED:
        part = _part(js, name)
        ok("SD.regexFilter(" in part and "SD.exportButtons(" in part, f"{name}: a regex filter and the exports")
    ok("SD.exportButtons(" in _part(js, "js/66_custom.js"), "custom data exports")
    ok('new RegExp(source, "i")' in _part(js, "js/00_util.js"), "one pattern, case-insensitive")
    xlsx = _part(js, "js/05_xlsx.js")
    eq(re.findall(r'"(https?://[^"]*)"', xlsx), ["http://schemas.openxmlformats.org/"], "one namespace base")
    eq(re.findall(r'\bt=\\"([a-zA-Z]+)\\"', xlsx), ["inlineStr"], "every cell an inline string")
    ok("<f>" not in xlsx and "<v>" not in xlsx, "no formula, no value cell")


def test_the_overview_icon():
    """[[C-050]] (user 2026-11-26): the overview draws every device and node as one icon (ev.look) - its interior
    what it is (ok / nok / unknown / stale), its ring what diagnosis says (alarm / warning / node / ni / niown). Every
    state the model can give has its text and its style, the legend shows every ring, and the overview reads its
    tab's `state` members while it is open. The icons themselves are checked in the mock preview (evidence)."""
    files = _files()
    js, css = _text(files, "app.js"), _text(files, "app.css")
    model, util, overview = _part(js, "js/20_model.js"), _part(js, "js/00_util.js"), _part(js, "js/60_overview.js")
    fills = set(re.findall(r"\b(ok|nok|unknown|stale)(?=:)", re.search(r"SD\.FILL_TEXT = \{([^}]*)\}", util).group(1)))
    eq(fills, {"ok", "nok", "unknown", "stale"}, "every interior has its text")
    rings = {"alarm", "warning", "node", "ni", "niown"}
    eq(set(re.findall(r'\b(alarm|warning|node)\b(?=:)', re.search(r"SD\.RING_TEXT = \{([^}]*)\}", util).group(1))),
       {"alarm", "warning", "node"}, "every diagnosis ring has its text (ni / niown: SD.NI)")
    for f in fills:
        ok(f".f-{f}" in css, f"app.css styles the interior f-{f}")
    for r in rings:
        ok(f".r-{r}" in css, f"app.css styles the ring r-{r}")
        ok(f'"{r}"' in model or r in ("alarm", "warning"), f"the model gives the ring {r}")
        ok(re.search(r'legendItem\("[a-z]+", "%s"' % r, overview), f"the legend shows the ring {r}")
    ok("ev.look[" in model and "look: {}" in model, "the model's look per entity")
    ok('poller.watch("overview"' in overview and 'm.role === "state"' in overview and 'poller.unwatch("overview")' in overview,
       "the overview reads its tab's state members while open")


def test_the_drawing_turns():
    """[[C-050]] (user 2026-11-26): the plant drawing turns by quarter turns, kept in this browser per project - the
    drawing and its icons in one rotated group, the viewBox in the turned frame, each icon turned back upright, a
    stored value that is no quarter turn ignored. The geometry (icons on their points, upright, zoom anchor, drag,
    Show on layout) is checked in the mock preview (evidence)."""
    js = _part(_text(_files(), "app.js"), "js/55_drawing.js")
    ok('"pl5-layout-turn-v1:"' in js and "localStorage.setItem(turnKey" in js, "kept in this browser, per project")
    ok("[0, 90, 180, 270].indexOf(turn) < 0" in js, "only a quarter turn is taken from storage")
    ok('svg("g", { class: "world" })' in js and "world.appendChild(layer)" in js, "the drawing and its icons turn together")
    ok('" rotate(" + -turn + ")"' in js, "each icon turns back upright")
    ok("toFrame(world," in js and "toFrame(view," in js, "edits map through the turned drawing, zoom through the view")


if __name__ == "__main__":
    import sys
    sys.exit(run("webui_bundle", [
        ("the_files_it_ships", test_the_files_it_ships),
        ("no_external_url", test_no_external_url),
        ("read_only_web_api_methods", test_read_only_web_api_methods),
        ("texts_are_text", test_texts_are_text),
        ("size_budget", test_size_budget),
        ("app_css_is_lean", test_app_css_is_lean),
        ("app_js_is_lean", test_app_js_is_lean),
        ("the_mock_only_on_a_local_host", test_the_mock_only_on_a_local_host),
        ("the_plant_keys_it_reads_exist", test_the_plant_keys_it_reads_exist),
        ("the_positions_round_trip", test_the_positions_round_trip),
        ("the_postits_round_trip", test_the_postits_round_trip),
        ("every_kind_icon_is_drawn", test_every_kind_icon_is_drawn),
        ("filters_and_exports", test_filters_and_exports),
        ("the_overview_icon", test_the_overview_icon),
        ("the_drawing_turns", test_the_drawing_turns),
    ]))
