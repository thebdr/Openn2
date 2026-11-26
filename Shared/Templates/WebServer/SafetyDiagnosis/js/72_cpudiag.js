// CPU diagnostics (user 2026-11-19, after the 1518F's update to FW V3.1): the CPU's active alarms (Alarms.Browse)
// and its diagnostics buffer (DiagnosticBuffer.Browse), both from V3.1, both needing the anonymous user's
// read_diagnostics right. Read when the view opens and on Refresh, never polled: first the counts (count 0), then
// the entries - every active alarm, the newest buffer entries up to the number chosen. Each list has a
// regular-expression filter, and exports what the filter shows (Excel or csv).
(function (SD) {
  "use strict";
  var SIZES = ["100", "200", "500", "1000", "3200"], SIZE_KEY = "pl5-buffer-size-v1";
  var TABS = { alarms: { label: "Active alarms", method: "Alarms.Browse", file: "cpu alarms" },
    buffer: { label: "Diagnostics buffer", method: "DiagnosticBuffer.Browse", file: "diagnostics buffer" } };
  var BUFFER_HEAD = ["Time", "Time (UTC)", "Status", "Short text", "Long text", "Help text", "Text list ID", "Text ID"];

  // a buffer entry's export row, which is also what the filter searches
  function bufferFields(b) {
    var ev = b.event || {};
    return [SD.stamp(b.timestamp), b.timestamp, b.status, b.short_text, b.long_text, b.help_text, ev.textlist_id, ev.text_id];
  }
  function td(cls, kids) { return SD.el("td", { cls: cls }, kids); }

  SD.view("cpudiag", { label: "CPU diagnostics", short: "CPU", icon: "cpu", order: 55, nav: true, render: function (ctx, route) {
    var tab = TABS[route.arg] ? route.arg : "alarms", def = TABS[tab], alarms = tab === "alarms", rpc = ctx.rpc, alive = true, data = null;
    var fields = alarms ? SD.alarmFields : bufferFields;
    var node = SD.el("div"), count = SD.el("span", { cls: "muted" }), host = SD.el("div"), info = SD.el("p", { cls: "note" });
    var filter = SD.regexFilter(ctx, "cpu-" + tab, alarms ? "the alarms' time, status, producer, number and texts"
      : "the entries' time, status, texts and event IDs");
    var refresh = SD.btn({ title: "Read again from the CPU" }, [SD.icon("refresh"), "Refresh"]);
    var size = SD.el("select", { "aria-label": "Buffer entries to read" }, SIZES.map(function (n) {
      return SD.el("option", { value: n, text: "Newest " + n }); }));
    try { size.value = localStorage.getItem(SIZE_KEY) || "200"; } catch (e) { size.value = "200"; }
    if (!size.value) { size.value = "200"; }
    function shown() { return data && data.entries ? data.entries.filter(function (x) { return filter.test(fields(x)); }) : []; }
    var tabs = SD.el("div", { cls: "tabs", role: "tablist" }, Object.keys(TABS).map(function (k) {
      return SD.el("a", { href: SD.href("cpudiag", k === "alarms" ? "" : k), cls: k === tab ? "on" : "", text: TABS[k].label });
    }));
    SD.add(node, [SD.el("div", { cls: "head" }, [SD.el("h2", { text: "CPU diagnostics" }), count]), tabs,
      SD.el("div", { cls: "toolbar" }, [filter.node, alarms ? null : size, refresh].concat(SD.exportButtons(ctx, def.file, function () {
        var list = shown();
        return alarms ? SD.alarmTable(list) : { head: BUFFER_HEAD, rows: list.map(bufferFields) };
      }))), host, info]);

    function row(x) {
      if (alarms) {
        var ack = x.acknowledgement && x.acknowledgement.state === "not_acknowledged" ? ", not acknowledged" : "";
        return SD.el("tr", null, [td("", SD.chip(x.status === "outgoing" ? "ok" : "alarm", (x.status === "outgoing" ? "Outgoing" : "Incoming") + ack)),
          td("mono stamp", SD.stamp(x.timestamp)), td("", [SD.el("div", { text: x.alarm_text || "" }),
            x.info_text ? SD.el("div", { cls: "muted", text: x.info_text }) : null]),
          td("wide", String(x.producer || "").replace(/_/g, " ")), td("wide num", x.alarm_number === undefined ? "" : String(x.alarm_number))]);
      }
      var detail = x.long_text && x.long_text !== x.short_text ? x.long_text : "";
      return SD.el("tr", { title: x.help_text || null }, [td("", SD.chip(x.status === "outgoing" ? "ok" : "info", x.status === "outgoing"
        ? "Outgoing" : "Incoming")), td("mono stamp", SD.stamp(x.timestamp)), td("", [SD.el("div", { text: x.short_text || "" }),
          detail ? SD.el("div", { cls: "muted", text: detail }) : null])]);
    }
    function draw() {
      SD.clear(host);
      if (!data) { return; }
      if (data.note) {
        count.textContent = "";
        info.textContent = "";
        host.appendChild(SD.el("div", { cls: "empty", text: data.note }));
        return;
      }
      var list = shown(), all = data.entries.length;
      count.textContent = (filter.active() ? list.length + " of " : "") + all + (alarms ? " active" : " read");
      if (!list.length) {
        host.appendChild(SD.el("div", { cls: "empty", text: all ? "No entry matches the filter."
          : alarms ? "No active alarm on the CPU." : "The diagnostics buffer is empty." }));
      } else {
        var head = alarms ? ["State", "Time", "Alarm", "Producer", "No."] : ["Event", "Time", "Text"];
        host.appendChild(SD.el("div", { cls: "scroll" }, SD.el("table", { cls: "grid" }, [SD.el("thead", null, SD.el("tr", null,
          head.map(function (h, i) { return SD.el("th", { cls: alarms && i > 2 ? "wide" : "", text: h }); }))),
          SD.el("tbody", null, list.map(row))])));
      }
      info.textContent = "Read at " + SD.clock(data.at) + ", not refreshed automatically. " + (data.current === null ? ""
        : alarms ? "The CPU has " + data.current + " active alarm(s) (at most " + data.max + ")."
        : "The buffer holds " + data.current + " entries (at most " + data.max + "); the newest " + all + " read.");
    }
    function load() {
      refresh.disabled = size.disabled = true;
      data = null;
      SD.clear(host).appendChild(SD.el("p", { cls: "muted", text: "Reading from the CPU..." }));
      rpc.methods().then(function (has) {
        if (!has[def.method]) { return { note: "This CPU's Web API has no " + def.method + ": it needs S7-1500 firmware V3.1 or later." }; }
        return SD.diagLanguage(rpc, has).then(function (lang) {
          return SD.diagCall(rpc, def.method, { language: lang, count: 0 }).catch(function () { return {}; }).then(function (head) {
            var current = typeof head.count_current === "number" ? head.count_current : null;
            var want = alarms ? (current === null ? 1000 : current) : Math.min(+size.value, current === null ? +size.value : current);
            return (want > 0 ? SD.diagCall(rpc, def.method, { language: lang, count: want }) : Promise.resolve({})).then(function (r) {
              return { entries: r.entries || [], current: current, max: head.count_max, at: new Date() };
            });
          });
        });
      }).then(function (result) { data = result; }, function (error) {
        data = { note: "The CPU's diagnostics cannot be read: " + error.message };
      }).then(function () {
        refresh.disabled = size.disabled = false;
        if (alive) { draw(); }
      });
    }
    filter.on(draw);
    refresh.addEventListener("click", load);
    size.addEventListener("change", function () {
      try { localStorage.setItem(SIZE_KEY, size.value); } catch (e) { /* this browser keeps no choice */ }
      load();
    });
    load();
    return { node: node, leave: function () { alive = false; } };
  } });
})(SD);
