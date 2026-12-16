// The safety diagnosis page (C-050) - a read-only Web API web application served by the S7-1500 F CPU. PL5 650
// joins js/*.js into app.js in name order; each file adds to the one SD namespace. Every text from plant.json
// or the PLC is set with textContent / createTextNode, never as HTML.
var SD = window.SD = window.SD || {};
(function (SD) {
  "use strict";
  var SVG = "http://www.w3.org/2000/svg";

  // el("tr", {cls: "click", text: "...", on: {click: f}, title: "..."}, [child nodes / strings])
  // a plain button: class btn, type button (never a form submit)
  SD.btn = function (props, kids) { props.cls = "btn"; props.type = "button"; return SD.el("button", props, kids); };
  SD.el = function (tag, props, kids) {
    var node = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (key) {
        var value = props[key];
        if (value === undefined || value === null || value === false) { return; }
        if (key === "cls") { node.className = value; }
        else if (key === "text") { node.textContent = String(value); }
        else if (key === "on") { Object.keys(value).forEach(function (ev) { node.addEventListener(ev, value[ev]); }); }
        else { node.setAttribute(key, value === true ? "" : String(value)); }
      });
    }
    SD.add(node, kids);
    return node;
  };
  SD.add = function (node, kids) {
    (Array.isArray(kids) ? kids : kids === undefined || kids === null ? [] : [kids]).forEach(function (kid) {
      if (kid === undefined || kid === null || kid === false) { return; }
      if (Array.isArray(kid)) { SD.add(node, kid); return; }
      node.appendChild(typeof kid === "object" ? kid : document.createTextNode(String(kid)));
    });
    return node;
  };
  SD.clear = function (node) {
    while (node.firstChild) { node.removeChild(node.firstChild); }
    return node;
  };
  SD.icon = function (name, cls) {
    var svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("class", "ico" + (cls ? " " + cls : ""));
    svg.setAttribute("aria-hidden", "true");
    var use = document.createElementNS(SVG, "use");
    use.setAttribute("href", "icons.svg#" + (name || "device"));
    svg.appendChild(use);
    return svg;
  };

  // the states the page shows, worst last; "node" = unknown because the device's PROFINET node failed
  SD.STATES = ["ok", "stale", "unknown", "node", "warning", "alarm"];
  SD.STATE_TEXT = { ok: "OK", warning: "Warning", alarm: "Alarm", unknown: "Unknown", node: "Unknown - node failed",
    stale: "No data", info: "Info" };
  // why an entity is marked not installed (ev.ni): its own flag, or its node's
  SD.NI = { own: "not installed", node: "node not installed" };
  // the overview's icon (user 2026-11-26, ev.look): its interior is what the device is, its ring what diagnosis says
  SD.FILL_TEXT = { ok: "OK", nok: "NOK", unknown: "Unknown", stale: "No data" };
  SD.RING_TEXT = { alarm: "alarm active", warning: "warning active", node: "node error" };
  SD.lookLabel = function (ev, id) {
    var look = ev.look[id], ring = look.ring === "ni" || look.ring === "niown" ? SD.NI[ev.ni[id]] : SD.RING_TEXT[look.ring];
    return SD.FILL_TEXT[look.fill] + (ev.field[id] ? " (field input)" : "") + (ring ? ", " + ring : "");
  };
  // OK for "Only not OK" and the OK count: an OK interior, no ring or only the violet one (not installed is no fault)
  SD.lookClean = function (look) { return look.fill === "ok" && ["", "ni", "niown"].indexOf(look.ring) >= 0; };
  SD.lookClass = function (look) { return "lk f-" + look.fill + (look.ring ? " r-" + look.ring : ""); };
  // the icon's shapes, centred on 0,0 in units of the icon: the focus halo, the ring, the interior (a gap between
  // ring and interior, so a red ring stays visible around a red interior); the glyph goes on top
  SD.lookShapes = function (shape) {
    function make(cls, r) {
      var s = document.createElementNS(SVG, shape === "square" ? "rect" : "circle");
      s.setAttribute("class", cls);
      if (shape === "square") {
        [["x", -r], ["y", -r], ["width", 2 * r], ["height", 2 * r], ["rx", r * 0.3]].forEach(function (a) { s.setAttribute(a[0], a[1]); });
      } else { s.setAttribute("r", r); }
      return s;
    }
    return [make("halo", 1.42), make("ring", 1.13), make("body", 0.82)];
  };
  // the same icon as an inline svg (the schematic's tiles, the legend); its states are classes on a parent
  SD.lookIcon = function (icon, shape) {
    var svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("class", "lkico");
    svg.setAttribute("viewBox", "-1.5 -1.5 3 3");
    svg.setAttribute("aria-hidden", "true");
    SD.lookShapes(shape).forEach(function (s) { svg.appendChild(s); });
    var use = document.createElementNS(SVG, "use");
    use.setAttribute("class", "glyph");
    use.setAttribute("href", "icons.svg#" + (icon || "device"));
    [["x", -0.5], ["y", -0.5], ["width", 1], ["height", 1]].forEach(function (a) { use.setAttribute(a[0], a[1]); });
    svg.appendChild(use);
    return svg;
  };
  // a device's state as the map shows it (user 2026-12-16: "the states in the list view should match the map
  // colors"): the kind's icon in the look's interior and ring, then SD.lookLabel - the Devices list, the detail panel
  SD.lookBadge = function (kind) {
    var text = SD.el("span", { text: SD.FILL_TEXT.stale });
    var node = SD.el("span", { cls: "lkbadge lk f-stale" }, [SD.lookIcon((kind || {}).icon, (kind || {}).shape), text]);
    return { node: node, text: text, set: function (ev, id) {
      node.className = "lkbadge " + SD.lookClass(ev.look[id]);
      text.textContent = SD.lookLabel(ev, id);
    } };
  };
  // the look filter of a state choice: all, not OK (SD.lookClean false), an interior or a ring
  SD.LOOK_CHOICES = [["all", "All states"], ["bad", "Not OK"], ["nok", "NOK"], ["alarm", "Alarm"], ["warning", "Warning"],
    ["node", "Node error"], ["ni", "Not installed"], ["unknown", "Unknown"], ["ok", "OK"]];
  SD.lookPicked = function (want, look) {
    return want === "all" || (want === "bad" ? !SD.lookClean(look) : want === "ok" ? SD.lookClean(look)
      : want === "nok" ? look.fill === "nok" : want === "unknown" ? look.fill === "unknown" || look.fill === "stale"
        : want === "ni" ? look.ring === "ni" || look.ring === "niown" : look.ring === want);
  };
  SD.worse = function (a, b) { return SD.STATES.indexOf(b) > SD.STATES.indexOf(a) ? b : a; };
  SD.chip = function (state, text, title) {
    return SD.el("span", { cls: "chip s-" + state, text: text || SD.STATE_TEXT[state] || state, title: title });
  };
  SD.setState = function (node, state) {
    node.className = node.className.replace(/\bs-[a-z]+\b/g, "").trim() + " s-" + state;
    return node;
  };

  SD.quote = function (name) { return "\"" + String(name).replace(/"/g, "\\\"") + "\""; };
  SD.byText = function (key) {
    return function (a, b) { return String(a[key] || "").localeCompare(String(b[key] || ""), "en", { numeric: true }); };
  };
  // the layout filter: regular expressions, one per line (CRLF or LF), case-insensitive. A line that does not
  // compile is reported, not applied; no pattern = everything passes.
  SD.patterns = function (text) {
    var out = { res: [], bad: [] };
    String(text || "").split(/\r?\n/).forEach(function (line, i) {
      var source = line.trim();
      if (!source) { return; }
      try { out.res.push(new RegExp(source, "i")); } catch (e) { out.bad.push("line " + (i + 1) + ": " + e.message); }
    });
    return out;
  };
  SD.matchesAny = function (res, fields) {
    return !res.length || res.some(function (re) { return fields.some(function (f) { return !!f && re.test(f); }); });
  };
  SD.clock = function (date) {
    return date ? date.toLocaleTimeString("en-GB", { hour12: false }) : "";
  };
  // one csv row (csv quoting where a cell needs it) and a file handed to the browser to save
  SD.csvRow = function (cells) {
    return cells.map(function (v) {
      v = String(v);
      return /[",\r\n]/.test(v) ? "\"" + v.replace(/"/g, "\"\"") + "\"" : v;
    }).join(",");
  };
  SD.download = function (name, text, type) {
    var url = URL.createObjectURL(new Blob([text], { type: type }));
    var link = SD.el("a", { href: url, download: name });
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
  };
  // a list's filter (user 2026-11-19): one regular expression, case-insensitive, kept in this browser per list.
  // A pattern that does not compile is reported and not applied. -> {node, test(fields), on(fn)}
  SD.regexFilter = function (ctx, key, what) {
    var store = "pl5-filter-v1:" + (ctx.plant.meta.project || ctx.plant.app.name) + ":" + key, re = null, fns = [];
    var input = SD.el("input", { type: "search", spellcheck: "false", placeholder: "Filter - regular expression",
      "aria-label": "Filter, a regular expression", title: "A regular expression over " + what + ", case-insensitive: "
      + "e.g. ES-00(1|2) or ^=TRIC or wire break|failure" });
    var bad = SD.el("span", { cls: "note err", hidden: true });
    try { input.value = localStorage.getItem(store) || ""; } catch (e) { input.value = ""; }
    function compile() {
      var source = input.value.trim();
      re = null;
      bad.hidden = true;
      if (!source) { return; }
      try { re = new RegExp(source, "i"); } catch (e) { bad.textContent = "Filter not applied: " + e.message; bad.hidden = false; }
    }
    compile();
    input.addEventListener("input", SD.debounce(function () {
      compile();
      try { localStorage.setItem(store, input.value); } catch (e) { /* this browser keeps no filter */ }
      fns.forEach(function (fn) { fn(); });
    }, 150));
    return { node: SD.el("span", { cls: "rxbox" }, [input, bad]), active: function () { return !!re; },
      test: function (fields) { return !re || fields.some(function (f) { return f !== undefined && f !== null && f !== "" && re.test(String(f)); }); },
      on: function (fn) { fns.push(fn); } };
  };
  // the exports (user 2026-11-19): table() -> {head, rows} of texts, saved as an Excel workbook (every cell a text,
  // so an FLD's leading "=" is never a formula, whatever Excel's list separator) or as csv (UTF-8 + BOM, CRLF)
  SD.exportButtons = function (ctx, what, table) {
    function save(ext) {
      var t = table(), d = new Date(), p = function (n) { return (n < 10 ? "0" : "") + n; };
      var name = [ctx.plant.meta.project || ctx.plant.app.name, what, "" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-"
        + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds())].join("_").replace(/[^\w.-]+/g, "-") + "." + ext;
      var rows = [t.head].concat(t.rows).map(function (r) { return r.map(function (v) { return v === undefined || v === null ? "" : String(v); }); });
      if (ext === "csv") { SD.download(name, "﻿" + rows.map(SD.csvRow).join("\r\n") + "\r\n", "text/csv;charset=utf-8"); }
      else { SD.download(name, SD.xlsx(what, rows[0], rows.slice(1)), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"); }
    }
    return [SD.btn({ title: "Save what the filter shows as an Excel workbook", on: { click: function () { save("xlsx"); } } }, "Excel"),
      SD.btn({ title: "Save what the filter shows as csv", on: { click: function () { save("csv"); } } }, "CSV")];
  };
  // an ISO 8601 time stamp (UTC, up to nanoseconds) -> local "YYYY-MM-DD HH:MM:SS.mmm"; not a date -> as given
  SD.stamp = function (iso) {
    var d = new Date(String(iso || "").replace(/(\.\d{3})\d+/, "$1")), p = function (n, w) { return ("000" + n).slice(-(w || 2)); };
    return isNaN(d) ? String(iso || "") : d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":"
      + p(d.getMinutes()) + ":" + p(d.getSeconds()) + "." + p(d.getMilliseconds(), 3);
  };
  SD.debounce = function (fn, ms) {
    var timer = null;
    return function () {
      var args = arguments, self = this;
      clearTimeout(timer);
      timer = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  };
})(SD);
