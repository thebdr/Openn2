// Lists: one table per device kind (#/list/<kind>), filtered by a regular expression and a state choice, and
// exported as filtered with the live states (user 2026-11-19).
(function (SD) {
  "use strict";
  SD.view("list", { label: "Devices", icon: "list", order: 20, nav: true, render: function (ctx, route) {
    var model = ctx.model, kind = model.kind[route.arg] || model.kinds[0], rows = {}, cells = {}, texts = {}, shown = [];
    var entities = model.byKind[kind.kind] || [], isNode = kind.kind === "pn_node";
    var node = SD.el("div"), tabs = SD.el("div", { cls: "tabs", role: "tablist" });
    model.kinds.forEach(function (k) {
      tabs.appendChild(SD.el("a", { href: SD.href("list", k.kind), cls: k.kind === kind.kind ? "on" : "" },
        [SD.icon(k.icon), SD.el("span", { text: k.plural + " (" + (model.byKind[k.kind] || []).length + ")" })]));
    });
    var filter = SD.regexFilter(ctx, "list", "a device's state, FLD, name, IP, description, areas, diagnosis and node");
    var pick = SD.el("select", { "aria-label": "State" }, [["all", "All states"], ["bad", "Not OK"], ["alarm", "Alarm"],
      ["warning", "Warning"], ["unknown", "Unknown"], ["ok", "OK"]].map(function (o) { return SD.el("option", { value: o[0], text: o[1] }); }));
    var count = SD.el("span", { cls: "muted" });
    var head = isNode ? ["State", "Layout", "PROFINET name", "IP", "FLD", "Description", "Diagnosis", "Devices"]
      : ["State", "Layout", "FLD", "Description", "Areas", "Diagnosis", "PROFINET node"];
    var wide = isNode ? [false, false, false, false, true, true, true, true] : [false, false, false, false, true, true, true];
    var tbody = SD.el("tbody");
    var table = SD.el("table", { cls: "grid" }, [SD.el("thead", null, SD.el("tr", null, head.map(function (h, i) {
      return SD.el("th", { cls: wide[i] ? "wide" : "", text: h });
    }))), tbody]);

    function diagText(e) {
      return (e.diag || []).map(function (d) {
        var cab = model.cabinet[d.cabinet];
        return (cab ? cab.fld : "cabinet " + d.cabinet) + "." + d.bit + (d.warning ? "w" : "");
      }).join(", ");
    }
    entities.forEach(function (e) {
      var chip = SD.chip("stale");
      var locate = SD.el("button", { cls: "iconbtn", type: "button", title: "Show on layout",
        "aria-label": "Show " + e.fld + " on the layout", on: {
          click: function (ev) { ev.stopPropagation(); location.hash = SD.layoutHref(ctx, e); },
          keydown: function (ev) { ev.stopPropagation(); } } }, SD.icon("locate"));
      var values = isNode
        ? [chip, locate, e.name, e.ip, e.fld, e.description, diagText(e), String((model.onNode[e.id] || []).length)]
        : [chip, locate, e.fld, e.description, (e.areas || []).join(", "), diagText(e), (e.nodes || []).map(function (n) {
          return model.byId[n] ? model.byId[n].name : n; }).join(", ")];
      var tr = SD.el("tr", { cls: "click", tabindex: "0", on: {
        click: function () { SD.open(e.id); },
        keydown: function (ev) { if (ev.key === "Enter") { SD.open(e.id); } } } }, values.map(function (v, i) {
        return SD.el("td", { cls: (wide[i] ? "wide " : "") + (i === 2 ? "mono" : "") }, v);
      }));
      texts[e.id] = values.slice(2);
      rows[e.id] = tr;
      cells[e.id] = chip;
      tbody.appendChild(tr);
    });
    var exports = SD.exportButtons(ctx, kind.plural, function () {
      return { head: ["State"].concat(head.slice(2)), rows: shown.map(function (e) { return [cells[e.id].textContent].concat(texts[e.id]); }) };
    });
    SD.add(node, [SD.el("div", { cls: "head" }, [SD.el("h2", { text: kind.plural }), count]), tabs,
      SD.el("div", { cls: "toolbar" }, [filter.node, pick].concat(exports)), SD.el("div", { cls: "scroll" }, table)]);

    function update(ev) {
      var want = pick.value;
      shown = [];
      entities.forEach(function (e) {
        var state = ev.entity[e.id], chip = cells[e.id];
        chip.textContent = SD.STATE_TEXT[state] + (ev.ni[e.id] ? " - not installed" : "");
        SD.setState(chip, state);
        chip.classList.toggle("ni", !!ev.ni[e.id]);
        var visible = filter.test([chip.textContent].concat(texts[e.id])) && (want === "all" || (want === "bad" ? state !== "ok"
          : state === want || (want === "unknown" && (state === "node" || state === "stale"))));
        rows[e.id].hidden = !visible;
        rows[e.id].className = "click" + (e.id === ctx.route.detail ? " sel" : "");
        if (visible) { shown.push(e); }
      });
      count.textContent = shown.length + " of " + entities.length;
    }
    var again = SD.debounce(function () { if (ctx.ev) { update(ctx.ev); } }, 120);
    filter.on(again);
    pick.addEventListener("change", again);
    return { node: node, update: update };
  } });
})(SD);
