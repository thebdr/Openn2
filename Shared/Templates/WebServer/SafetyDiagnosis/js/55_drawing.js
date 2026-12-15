// The plant drawing (C-050 M5): plant.layout.image with one icon per placed device or node
// (plant.layout.positions, "kind|fld" -> [x, y] in the drawing's view_box), drawn as the overview's icon (ev.look:
// the interior what it is, the ring what diagnosis says - SD.lookShapes, user 2026-11-26). Drag to pan,
// wheel, buttons or two fingers to zoom: the view is the SVG's viewBox, so nothing is styled inline, and the icons
// keep their screen size. Edit mode moves icons, places the unplaced ones (pick one in the tray, then tap the
// drawing) and downloads webui_positions.csv for the project's config - the page writes nothing to the CPU. The
// moves not downloaded yet are kept in this browser like the notes (localStorage, per project) as edits over the
// project's positions ("kind|fld" -> [x, y], null = unplaced), so a reload or a closed browser keeps them; an edit
// back to the project's position is no edit. Post-its (user 2026-11-26): free text on the drawing
// (plant.layout.postits, [{x, y, text}], the top-left corner in the drawing's units), shown upright at screen size;
// edit mode adds, edits, moves and deletes them and downloads webui_postits.csv - kept in this browser like the moves
// (the whole list, while it differs from the project's).
(function (SD) {
  "use strict";
  var NS = "http://www.w3.org/2000/svg", PIN = 11, TAP = 5;   // the icons' largest radius (screen px)
  var draft = null;                  // the edits, also when this browser cannot store them (across views only)
  var postDraft = null;              // the post-its as edited, the same way
  var POST = { MAX: 300, FONT: 12, LINE: 15, PAD: 6, WIDTH: 180 };   // the post-it's text limit and layout (screen px)
  var POSTIT = {};                   // armed: the next tap on the drawing adds a post-it

  function svg(tag, attrs) {
    var node = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    return node;
  }
  // the positions file the loader reads (config.load_webui_positions): kind,fld,x,y - CRLF, csv quoting
  SD.positionsCsv = function (positions) {
    var rows = [["kind", "fld", "x", "y"]];
    Object.keys(positions).sort().forEach(function (key) {
      var at = key.indexOf("|"), p = positions[key];
      rows.push([key.slice(0, at), key.slice(at + 1), (+p[0]).toFixed(1), (+p[1]).toFixed(1)]);
    });
    return rows.map(SD.csvRow).join("\r\n") + "\r\n";
  };
  // the post-its file the loader reads (config.load_webui_postits): x,y,text - CRLF, csv quoting (a text on several
  // lines quoted); an empty post-it left out
  SD.postitsCsv = function (postits) {
    var rows = [["x", "y", "text"]];
    postits.forEach(function (p) {
      if (String(p.text).trim()) { rows.push([(+p.x).toFixed(1), (+p.y).toFixed(1), String(p.text).trim()]); }
    });
    return rows.map(SD.csvRow).join("\r\n") + "\r\n";
  };
  // a post-it's text as lines of at most POST.WIDTH screen px: its own line breaks, then wrapped at spaces (a word
  // longer than a line cut); measured with the font the stylesheet gives .postit text
  var measurer = null;
  function wrap(text) {
    if (!measurer) {
      measurer = document.createElement("canvas").getContext("2d");
      if (measurer) { measurer.font = POST.FONT + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'; }
    }
    function width(s) { return measurer ? measurer.measureText(s).width : s.length * POST.FONT * 0.55; }
    var out = [];
    String(text).split(/\r?\n/).forEach(function (para) {
      var line = "";
      para.split(/ +/).forEach(function (word) {
        while (width(word) > POST.WIDTH) {          // a word wider than a line: cut it
          var n = word.length;
          while (n > 1 && width(word.slice(0, n)) > POST.WIDTH) { n -= 1; }
          if (line) { out.push(line); line = ""; }
          out.push(word.slice(0, n));
          word = word.slice(n);
        }
        var next = line ? line + " " + word : word;
        if (line && width(next) > POST.WIDTH) { out.push(line); line = word; } else { line = next; }
      });
      out.push(line);
    });
    return { lines: out, width: Math.max.apply(null, out.map(width).concat([24])) };
  }

  // show(e) = whether this drawing shows e's icon (an overview tab's devices and nodes); the positions file keeps
  // every device and node
  SD.drawing = function (ctx, show) {
    var model = ctx.model, image = ctx.plant.layout.image, v0 = image.view_box;
    var entities = model.entities.filter(function (e) { return !show || show(e); });
    var saved = ctx.plant.layout.positions || {}, positions = JSON.parse(JSON.stringify(saved)), kept = true;
    var store = "pl5-positions-v1:" + (ctx.plant.meta.project || ctx.plant.app.name);
    try { draft = JSON.parse(localStorage.getItem(store)) || draft; } catch (e) { kept = false; }
    var known = {};
    model.entities.forEach(function (e) { known[e.kind + "|" + e.fld] = 1; });
    Object.keys(draft || {}).forEach(function (k) {   // an edit of no device of this plant, or a damaged one, is dropped
      var p = draft[k];
      if (!known[k]) { return; }
      if (p === null) { delete positions[k]; } else if (p && p[0] === +p[0] && p[1] === +p[1]) { positions[k] = [p[0], p[1]]; }
    });
    // the drawing turned by quarter turns (user 2026-11-26), kept in this browser per project: the drawing and its
    // icons sit in a group rotated about the origin, the viewBox (pan, zoom, fit) works in that turned frame, and
    // each icon turns back so it stays upright
    var turnKey = "pl5-layout-turn-v1:" + (ctx.plant.meta.project || ctx.plant.app.name), turn = 0;
    try { turn = +localStorage.getItem(turnKey) || 0; } catch (e) { turn = 0; }
    if ([0, 90, 180, 270].indexOf(turn) < 0) { turn = 0; }
    function turned(x, y) {                // a drawing point in the turned frame (SVG rotate(turn))
      return turn === 90 ? { x: -y, y: x } : turn === 180 ? { x: -x, y: -y } : turn === 270 ? { x: y, y: -x } : { x: x, y: y };
    }
    function bounds() {                    // the drawing's view_box in the turned frame
      var a = turned(v0[0], v0[1]), b = turned(v0[0] + v0[2], v0[1] + v0[3]);
      return [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y)];
    }
    var r0 = bounds();
    var vb = { x: r0[0], y: r0[1], w: r0[2], h: r0[3] }, fitW = r0[2], pins = {}, pointers = {}, gesture = null;
    var editing = false, armed = null, selected = null, frame = 0, lastEv = null, onlyBad = false, pass = null;
    var started = false, want = null, finding = null, findTimer = 0;
    // the post-its: the project's, or this browser's edited list (each remembers its project row: o)
    function postitsOf(list) {
      return (Array.isArray(list) ? list : []).filter(function (p) {
        return p && p.x === +p.x && p.y === +p.y && typeof p.text === "string";
      }).map(function (p) {
        return { x: p.x, y: p.y, text: p.text.slice(0, POST.MAX), o: p.o === +p.o ? p.o : null };
      });
    }
    var savedPosts = postitsOf(ctx.plant.layout.postits).map(function (p, i) { p.o = i; return p; });
    var postStore = "pl5-postits-v1:" + (ctx.plant.meta.project || ctx.plant.app.name), postKept = true;
    try { postDraft = JSON.parse(localStorage.getItem(postStore)) || postDraft; } catch (e) { postKept = false; }
    var posts = postitsOf(postDraft || savedPosts), selPost = null;
    var keyOf = function (e) { return e.kind + "|" + e.fld; };

    var view = svg("svg", { class: "plantsvg", role: "group", "aria-label": "Plant drawing" });
    var world = svg("g", { class: "world" });
    if (turn) { world.setAttribute("transform", "rotate(" + turn + ")"); }
    world.appendChild(svg("image", { href: image.file, x: v0[0], y: v0[1], width: v0[2], height: v0[3], preserveAspectRatio: "none" }));
    var postLayer = svg("g", { class: "postits" });   // under the icons, so an icon stays clickable
    world.appendChild(postLayer);
    var layer = svg("g", { class: "pins" });
    world.appendChild(layer);
    view.appendChild(world);
    var box = SD.el("div", { cls: "plantbox" }, view);

    function makePin(e) {
      var kind = model.kind[e.kind] || { label: e.kind, icon: "device" };
      var g = svg("g", { class: "pin lk f-stale", tabindex: "0", role: "button" });
      SD.lookShapes(kind.shape).forEach(function (s) { g.appendChild(s); });
      g.appendChild(svg("use", { class: "glyph", href: "icons.svg#" + kind.icon, x: "-0.5", y: "-0.5", width: "1", height: "1" }));
      var title = svg("title");
      title.textContent = kind.label + " " + e.fld + (e.description ? " - " + e.description : "");
      g.appendChild(title);
      g.addEventListener("click", function (ev) {
        ev.stopPropagation();
        if (editing) { select(e.id); } else { SD.open(e.id); }
      });
      g.addEventListener("keydown", function (ev) { if (ev.key === "Enter") { SD.open(e.id); } });
      g.addEventListener("pointerdown", function (ev) {
        if (editing) { ev.stopPropagation(); startDrag(ev, e); }
      });
      pins[e.id] = { g: g, e: e, title: kind.label + " " + e.fld };
      layer.appendChild(g);
    }
    entities.forEach(function (e) { if (positions[keyOf(e)]) { makePin(e); } });

    // one post-it: a paper rect and its wrapped lines, laid out in screen px (draw() scales it to the view)
    function makePostit(p) {
      p.g = svg("g", { class: "postit", role: "note" });
      fillPostit(p);
      p.g.addEventListener("pointerdown", function (ev) {
        if (editing) { ev.stopPropagation(); startPostDrag(ev, p); }
      });
      postLayer.appendChild(p.g);
    }
    function fillPostit(p) {
      var g = p.g, text = String(p.text).trim(), w = wrap(text || "(empty)");
      while (g.firstChild) { g.removeChild(g.firstChild); }
      g.appendChild(svg("rect", { class: "paper", x: 0, y: 0, rx: 2, width: w.width + 2 * POST.PAD,
        height: w.lines.length * POST.LINE + 2 * POST.PAD - (POST.LINE - POST.FONT) }));
      var lines = svg("text", { class: "ptext" + (text ? "" : " empty") });
      w.lines.forEach(function (line, i) {
        var span = svg("tspan", { x: POST.PAD, y: POST.PAD + POST.FONT * 0.82 + i * POST.LINE });
        span.textContent = line;
        lines.appendChild(span);
      });
      g.appendChild(lines);
      var title = svg("title");
      title.textContent = text || "Empty post-it";
      g.appendChild(title);
      g.setAttribute("aria-label", "Post-it: " + (text || "empty"));
    }
    posts.forEach(makePostit);

    // --- the view ---------------------------------------------------------------------------------------- //
    function size() { return { w: box.clientWidth || 800, h: box.clientHeight || 500 }; }
    function fit() {
      var s = size(), a = s.w / s.h;
      if (r0[2] / r0[3] > a) { vb = { x: r0[0], w: r0[2], h: r0[2] / a, y: r0[1] - (r0[2] / a - r0[3]) / 2 }; }
      else { vb = { y: r0[1], h: r0[3], w: r0[3] * a, x: r0[0] - (r0[3] * a - r0[2]) / 2 }; }
      fitW = vb.w;
      draw();
    }
    function draw() {
      if (frame) { return; }
      frame = window.requestAnimationFrame(function () {
        frame = 0;
        view.setAttribute("viewBox", [vb.x, vb.y, vb.w, vb.h].join(" "));
        var w = size().w, fitted = Math.max(2.5, Math.min(4.5, w / 240));   // the radius at the fitted view
        var k = Math.min(PIN, fitted * fitW / vb.w) * vb.w / w;                 // icons grow as the view zooms in
        Object.keys(pins).forEach(function (id) {
          var p = positions[keyOf(pins[id].e)];
          if (p) {
            pins[id].g.setAttribute("transform", "translate(" + p[0] + " " + p[1] + ")" + (turn ? " rotate(" + -turn + ")" : "")
              + " scale(" + k + ")");
          }
        });
        var z = Math.min(1.25, Math.max(0.85, Math.sqrt(fitW / vb.w))) * vb.w / w;   // a post-it: 1 unit = 1 screen px
        posts.forEach(function (p) {
          p.g.setAttribute("transform", "translate(" + p.x + " " + p.y + ")" + (turn ? " rotate(" + -turn + ")" : "")
            + " scale(" + z + ")");
          p.g.setAttribute("class", "postit" + (p === selPost ? " sel" : ""));
        });
      });
    }
    // a screen point in `frameOf`'s coordinates: the view's (the turned frame the viewBox is in) or the drawing's
    function toFrame(frameOf, cx, cy) {
      var m = frameOf.getScreenCTM();
      if (!m) { return { x: 0, y: 0 }; }
      var p = new DOMPoint(cx, cy).matrixTransform(m.inverse());
      return { x: p.x, y: p.y };
    }
    function toDrawing(cx, cy) { return toFrame(world, cx, cy); }
    function zoom(factor, cx, cy) {
      var w = Math.min(r0[2] * 2, Math.max(r0[2] / 60, vb.w / factor)), f = vb.w / w;
      var at = cx === undefined ? { x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 } : toFrame(view, cx, cy);
      vb = { x: at.x - (at.x - vb.x) / f, y: at.y - (at.y - vb.y) / f, w: w, h: vb.h / f };
      draw();
    }
    function pan(dx, dy) {
      var s = size();
      vb.x -= dx * vb.w / s.w;
      vb.y -= dy * vb.h / s.h;
      draw();
    }
    view.addEventListener("wheel", function (ev) {
      ev.preventDefault();
      zoom(Math.pow(1.0015, -ev.deltaY), ev.clientX, ev.clientY);
    }, { passive: false });
    view.addEventListener("pointerdown", function (ev) {
      pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
      var ids = Object.keys(pointers);
      if (ids.length === 2) {
        var a = pointers[ids[0]], b = pointers[ids[1]];
        gesture = { pinch: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, moved: TAP + 1 };
      } else if (!gesture || !gesture.pin) {
        gesture = { x: ev.clientX, y: ev.clientY, moved: 0 };
      }
    });
    view.addEventListener("pointermove", function (ev) {
      var p = pointers[ev.pointerId];
      if (!p || !gesture) { return; }
      var dx = ev.clientX - p.x, dy = ev.clientY - p.y;
      p.x = ev.clientX;
      p.y = ev.clientY;
      var ids = Object.keys(pointers);
      if (gesture.pin) {
        var at = toDrawing(ev.clientX, ev.clientY);
        positions[gesture.pin] = [Math.round(at.x * 10) / 10, Math.round(at.y * 10) / 10];
        gesture.moved += Math.abs(dx) + Math.abs(dy);
        changed();
      } else if (gesture.post) {
        var to = toDrawing(ev.clientX, ev.clientY);
        gesture.post.x = Math.round((to.x + gesture.off.x) * 10) / 10;
        gesture.post.y = Math.round((to.y + gesture.off.y) * 10) / 10;
        gesture.moved += Math.abs(dx) + Math.abs(dy);
        changed();
      } else if (ids.length === 2 && gesture.pinch) {
        var a = pointers[ids[0]], b = pointers[ids[1]], d = Math.hypot(a.x - b.x, a.y - b.y);
        var mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        pan(mid.x - gesture.mid.x, mid.y - gesture.mid.y);
        zoom(d / gesture.pinch, mid.x, mid.y);
        gesture.pinch = d;
        gesture.mid = mid;
      } else {
        gesture.moved += Math.abs(dx) + Math.abs(dy);
        if (gesture.moved > TAP) {
          if (!view.hasPointerCapture(ev.pointerId)) { capture(ev.pointerId); view.classList.add("panning"); }
          pan(dx, dy);
        }
      }
    });
    function capture(id) {
      try { view.setPointerCapture(id); } catch (e) { /* the pointer is gone already */ }
    }
    function release(ev) {
      delete pointers[ev.pointerId];
      view.classList.remove("panning");
      if (!Object.keys(pointers).length) {
        var g = gesture;
        gesture = null;
        if (g && !g.pin && !g.post && g.moved <= TAP && editing && armed && ev.type === "pointerup") {
          if (armed === POSTIT) { addPostit(ev.clientX, ev.clientY); } else { place(armed, ev.clientX, ev.clientY); }
        }
      }
    }
    view.addEventListener("pointerup", release);
    view.addEventListener("pointercancel", release);

    // --- edit mode --------------------------------------------------------------------------------------- //
    var count = SD.el("span", { cls: "muted" });
    var save = SD.btn({ text: "Download webui_positions.csv" });
    var discard = SD.btn({ text: "Discard changes" });
    var unplace = SD.btn({ text: "Unplace selected", disabled: true });
    var addPost = SD.btn({ text: "Add post-it", "aria-pressed": "false", title: "Then tap the drawing where it goes" });
    var savePosts = SD.btn({ text: "Download webui_postits.csv" });
    var postText = SD.el("textarea", { cls: "notebox", rows: "3", maxlength: String(POST.MAX), "aria-label": "Post-it text",
      placeholder: "The post-it's text" });
    var postEdit = SD.el("div", { cls: "postedit", hidden: true }, [
      SD.el("div", { cls: "section", text: "Selected post-it" }), postText,
      SD.el("div", { cls: "toolbar" }, [SD.btn({ text: "Delete post-it", on: { click: function () { removePostit(selPost); } } }),
        SD.btn({ text: "Done", on: { click: function () { selectPost(null); } } })])]);
    var tray = SD.el("div", { cls: "tray" });
    var editBar = SD.el("div", { cls: "editbar", hidden: true }, [
      SD.el("div", { cls: "toolbar" }, [count, save, savePosts, discard, unplace, addPost]),
      postEdit,
      SD.el("p", { cls: "note", text: "Drag an icon or a post-it to move it. Pick a device below, or Add post-it, then tap "
        + "the drawing to place it. Changes stay in this browser until downloaded: save the files in the project's "
        + "config_project/systems/siemens_s7_safety/webui/ folder, run 650 again and upload the application." }),
      SD.el("div", { cls: "section", text: "Not placed" }), tray]);
    var editBtn = SD.btn({ text: "Edit positions", "aria-pressed": "false" });
    var placedText = SD.el("span", { cls: "muted", text: Object.keys(pins).length + " of " + entities.length + " placed" });

    function startDrag(ev, e) {
      pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
      gesture = { pin: keyOf(e), moved: 0 };
      select(e.id);
      capture(ev.pointerId);
    }
    function select(id) {
      selected = id;
      unplace.disabled = !id;
      if (id) { selectPost(null); }
      refresh();
    }
    // --- the post-its in edit mode ---
    function startPostDrag(ev, p) {
      var at = toDrawing(ev.clientX, ev.clientY);
      pointers[ev.pointerId] = { x: ev.clientX, y: ev.clientY };
      gesture = { post: p, off: { x: p.x - at.x, y: p.y - at.y }, moved: 0 };
      selectPost(p);
      capture(ev.pointerId);
    }
    function selectPost(p) {
      var was = selPost;
      selPost = p;
      if (was && was !== p && !String(was.text).trim()) { removePostit(was); }   // an empty post-it is dropped on leaving it
      postEdit.hidden = !p;
      if (p) {
        if (selected) { selected = null; unplace.disabled = true; refresh(); }
        postText.value = p.text;
      }
      draw();
    }
    function addPostit(cx, cy) {
      var at = toDrawing(cx, cy), p = { x: Math.round(at.x * 10) / 10, y: Math.round(at.y * 10) / 10, text: "", o: null };
      posts.push(p);
      makePostit(p);
      arm(null);
      selectPost(p);
      changed();
      try { postText.focus({ preventScroll: true }); } catch (e) { postText.focus(); }   // the drawing stays in view
    }
    function removePostit(p) {
      if (!p) { return; }
      var i = posts.indexOf(p);
      if (i >= 0) { posts.splice(i, 1); }
      if (p.g && p.g.parentNode) { p.g.parentNode.removeChild(p.g); }
      if (selPost === p) { selPost = null; postEdit.hidden = true; }
      changed();
    }
    postText.addEventListener("input", function () {
      if (!selPost) { return; }
      selPost.text = postText.value.slice(0, POST.MAX);
      fillPostit(selPost);
      changed();
    });
    function arm(what) {
      armed = what;
      addPost.className = "btn" + (armed === POSTIT ? " on" : "");
      addPost.setAttribute("aria-pressed", String(armed === POSTIT));
      fillTray();
    }
    addPost.addEventListener("click", function () { arm(armed === POSTIT ? null : POSTIT); });
    function postKey(p) { return (+p.x).toFixed(1) + " " + (+p.y).toFixed(1) + " " + String(p.text).trim(); }
    function postChanges() {             // the post-its added, edited or moved, and the project's ones deleted
      var mine = posts.filter(function (p) { return String(p.text).trim(); });
      if (mine.map(postKey).join("\n") === savedPosts.map(postKey).join("\n")) { return 0; }
      var n = 0, left = {};
      savedPosts.forEach(function (p) { left[p.o] = p; });
      mine.forEach(function (p) {
        if (p.o === null || !left[p.o]) { n += 1; return; }
        if (postKey(p) !== postKey(left[p.o])) { n += 1; }
        delete left[p.o];
      });
      return Math.max(1, n + Object.keys(left).length);
    }
    function at(p) { return p ? (+p[0]).toFixed(1) + " " + (+p[1]).toFixed(1) : ""; }   // as the file writes it
    function changed() {
      var edits = {}, n = 0;
      Object.keys(positions).concat(Object.keys(saved)).forEach(function (k) {
        if (!(k in edits) && at(positions[k]) !== at(saved[k])) { edits[k] = positions[k] || null; n += 1; }
      });
      draft = n ? edits : null;
      try {
        if (draft) { localStorage.setItem(store, JSON.stringify(draft)); } else { localStorage.removeItem(store); }
        kept = true;
      } catch (e) { kept = false; }
      var m = postChanges();
      postDraft = m ? posts.map(function (p) { return { x: p.x, y: p.y, text: p.text, o: p.o }; }) : null;
      try {
        if (postDraft) { localStorage.setItem(postStore, JSON.stringify(postDraft)); } else { localStorage.removeItem(postStore); }
        postKept = true;
      } catch (e) { postKept = false; }
      var parts = [];
      if (n) { parts.push(n + " position change(s)"); }
      if (m) { parts.push(m + " post-it change(s)"); }
      var undone = parts.join(", ") + " not downloaded";   // not kept in this browser: leaving asks
      count.textContent = parts.length ? undone + (kept && postKept ? ", kept in this browser" : "") : "No change";
      placedText.textContent = Object.keys(pins).length + " of " + entities.length + " placed" + (parts.length ? ", " + undone : "");
      draw();
    }
    function place(e, cx, cy) {
      var at = toDrawing(cx, cy);
      positions[keyOf(e)] = [Math.round(at.x * 10) / 10, Math.round(at.y * 10) / 10];
      if (!pins[e.id]) { makePin(e); }
      arm(null);
      select(e.id);
      changed();
    }
    function fillTray() {
      SD.clear(tray);
      var left = entities.filter(function (e) { return !positions[keyOf(e)]; });
      if (!left.length) { tray.appendChild(SD.el("span", { cls: "muted", text: "Every device is placed." })); }
      left.forEach(function (e) {
        var kind = model.kind[e.kind] || { icon: "device" };
        tray.appendChild(SD.el("button", { cls: "btn" + (armed === e ? " on" : ""), type: "button", on: { click: function () {
          arm(armed === e ? null : e);
        } } }, [SD.icon(kind.icon), SD.el("span", { cls: "mono", text: e.fld })]));
      });
    }
    editBtn.addEventListener("click", function () {
      editing = !editing;
      editBtn.className = "btn" + (editing ? " on" : "");
      editBtn.setAttribute("aria-pressed", String(editing));
      box.classList.toggle("editing", editing);
      editBar.hidden = !editing;
      arm(null);
      if (editing) { changed(); } else { select(null); selectPost(null); }
    });
    save.addEventListener("click", function () { SD.download("webui_positions.csv", SD.positionsCsv(positions), "text/csv"); });
    savePosts.addEventListener("click", function () { SD.download("webui_postits.csv", SD.postitsCsv(posts), "text/csv"); });
    discard.addEventListener("click", function () {
      selectPost(null);
      posts.forEach(function (p) { if (p.g && p.g.parentNode) { p.g.parentNode.removeChild(p.g); } });
      posts = postitsOf(savedPosts);
      posts.forEach(makePostit);
      positions = JSON.parse(JSON.stringify(saved));
      Object.keys(pins).forEach(function (id) {
        if (!positions[keyOf(pins[id].e)]) { layer.removeChild(pins[id].g); delete pins[id]; }
      });
      entities.forEach(function (e) { if (positions[keyOf(e)] && !pins[e.id]) { makePin(e); } });
      select(null);
      fillTray();
      changed();
    });
    unplace.addEventListener("click", function () {
      var pin = selected && pins[selected];
      if (!pin) { return; }
      delete positions[keyOf(pin.e)];
      layer.removeChild(pin.g);
      delete pins[selected];
      select(null);
      fillTray();
      changed();
    });
    function guard(ev) {                               // only edits it would lose
      if ((draft && !kept) || (postDraft && !postKept)) { ev.preventDefault(); ev.returnValue = ""; }
    }
    window.addEventListener("beforeunload", guard);
    // the box resized (a panel opened, the window turned): same centre and width, the height to the new aspect
    function resized() {
      var s = size(), cy = vb.y + vb.h / 2;
      vb.h = vb.w * s.h / s.w;
      vb.y = cy - vb.h / 2;
      draw();
    }
    var watcher = typeof ResizeObserver === "function" ? new ResizeObserver(resized) : null;
    if (watcher) { watcher.observe(box); } else { window.addEventListener("resize", resized); }

    var turnBtn = SD.btn({ on: { click: function () {
      turn = (turn + 90) % 360;
      try { localStorage.setItem(turnKey, String(turn)); } catch (e) { /* this browser keeps no turn: this view only */ }
      if (turn) { world.setAttribute("transform", "rotate(" + turn + ")"); } else { world.removeAttribute("transform"); }
      r0 = bounds();
      turnText();
      fit();
    } } }, [SD.icon("refresh"), "Rotate"]);
    function turnText() {
      turnBtn.title = "Turn the drawing a quarter turn clockwise (now " + turn + "°) - kept in this browser";
      turnBtn.setAttribute("aria-label", "Rotate the drawing, now " + turn + " degrees");
    }
    turnText();
    var zoomBar = SD.el("div", { cls: "toolbar" }, [
      SD.btn({ text: "−", title: "Zoom out", "aria-label": "Zoom out", on: { click: function () { zoom(1 / 1.4); } } }),
      SD.btn({ text: "+", title: "Zoom in", "aria-label": "Zoom in", on: { click: function () { zoom(1.4); } } }),
      SD.btn({ text: "Fit", on: { click: fit } }), turnBtn, editBtn, placedText]);
    var node = SD.el("div", { cls: "plant" }, [zoomBar, box, editBar]);
    changed();                                         // the stored edits: counted, and dropped once the project has them

    function refresh() {
      var ev = lastEv;
      Object.keys(pins).forEach(function (id) {
        var look = ev ? ev.look[id] : { fill: "stale", ring: "" }, pin = pins[id], sel = id === selected || id === ctx.route.detail;
        var hide = !editing && !sel && ((onlyBad && SD.lookClean(look)) || (pass && !pass[id]));   // the open one stays
        pin.g.setAttribute("class", "pin " + SD.lookClass(look) + (sel ? " sel" : "") + (id === finding ? " find" : "")
          + (hide ? " off" : ""));
        pin.g.setAttribute("aria-label", pin.title + ": " + (ev ? SD.lookLabel(ev, id) : SD.FILL_TEXT.stale));
      });
    }
    // "Show on layout": centre the view on the icon, zoomed in, and make it pulse for a moment
    function centre(id) {
      var p = positions[keyOf(pins[id].e)], s = size(), w = Math.max(r0[2] / 60, fitW / 5), c = turned(p[0], p[1]);
      vb = { x: c.x - w / 2, w: w, h: w * s.h / s.w, y: 0 };
      vb.y = c.y - vb.h / 2;
      draw();
      finding = id;
      clearTimeout(findTimer);
      findTimer = setTimeout(function () { finding = null; refresh(); }, 2600);
      refresh();
    }
    window.requestAnimationFrame(function () { fit(); started = true; if (want) { centre(want); } });
    return { node: node, fit: fit, box: box,
      update: function (ev, bad, passing) { lastEv = ev; onlyBad = !!bad; pass = passing || null; refresh(); },
      has: function (id) { return !!pins[id] && !!positions[keyOf(pins[id].e)]; },   // its icon is on the drawing
      show: function (id) {                            // go to its icon (once the drawing is laid out)
        want = id;
        if (started) { centre(id); }
      },
      leave: function () {
        clearTimeout(findTimer);
        window.removeEventListener("beforeunload", guard);
        if (watcher) { watcher.disconnect(); } else { window.removeEventListener("resize", resized); }
      } };
  };
})(SD);
