// Active faults: every active cabinet channel, the cabinets whose STATE reports a fault no decoded bit explains,
// the areas' tripped states and causes, the sorters' info members. Rebuilt after every poll; filtered by a
// regular expression and exported as filtered (user 2026-11-19).
(function (SD) {
  "use strict";
  SD.view("faults", { label: "Active faults", short: "Faults", icon: "faults", order: 50, nav: true, render: function (ctx) {
    var model = ctx.model, node = SD.el("div"), list = SD.el("div", { cls: "card" }), count = SD.el("span", { cls: "muted" });
    var note = SD.el("p", { cls: "note" }), shown = [], last = "";
    var filter = SD.regexFilter(ctx, "faults", "a fault's severity, text, place, device, cabinet and area");
    // a fault's export row, which is also what the filter searches
    function fields(f) {
      var owner = f.owner && model.byId[f.owner], cab = f.cabinet && model.cabinet[f.cabinet];
      return [SD.STATE_TEXT[f.severity] || f.severity, f.text, f.where, owner ? owner.fld : "", cab ? cab.fld : f.cabinet || "", f.area || ""];
    }
    var exports = SD.exportButtons(ctx, "active faults", function () {
      return { head: ["Severity", "Fault", "Where", "Device", "Cabinet", "Area"], rows: shown.map(fields) };
    });
    SD.add(node, [SD.el("div", { cls: "head" }, [SD.el("h2", { text: "Active faults" }), count]),
      SD.el("div", { cls: "toolbar" }, [filter.node].concat(exports)), list, note]);
    filter.on(function () { last = ""; if (ctx.ev) { update(ctx.ev); } });
    function update(ev) {
      var faults = ev.faults, key = JSON.stringify(faults) + ev.snap.fresh;
      if (key === last) { return; }
      last = key;
      shown = faults.filter(function (f) { return filter.test(fields(f)); });
      SD.clear(list);
      count.textContent = ev.snap.fresh ? (filter.active() ? shown.length + " of " : "") + faults.length + " active" : "no data";
      if (!ev.snap.fresh) {
        list.appendChild(SD.el("div", { cls: "empty", text: "No data from the CPU - the fault list is not known." }));
      } else if (!faults.length) {
        list.appendChild(SD.el("div", { cls: "empty", text: "No active fault." }));
      } else if (!shown.length) {
        list.appendChild(SD.el("div", { cls: "empty", text: "No active fault matches the filter." }));
      }
      shown.forEach(function (f) {
        var owner = f.owner && model.byId[f.owner];
        var where = [f.where];
        if (f.cabinet) { where.push(" · "); where.push(SD.el("a", { href: SD.href("cabinets", String(f.cabinet)), text: "cabinet" })); }
        if (owner) { where.push(" · "); where.push(SD.el("a", { href: SD.detailHref(owner.id), text: owner.fld })); }
        if (f.area) { where.push(" · "); where.push(SD.el("a", { href: SD.href("areas"), text: f.area })); }
        list.appendChild(SD.el("div", { cls: "fault" }, [SD.chip(f.severity),
          SD.el("div", { cls: "what" }, [SD.el("div", { text: f.text }), SD.el("div", { cls: "where" }, where)])]));
      });
      note.textContent = model.polarityKnown ? "" : "The diagnosis bits' polarity is not confirmed yet: a cabinet whose STATE "
        + "reports a fault is listed, its channels are not decoded.";
    }
    return { node: node, update: update };
  } });
})(SD);
