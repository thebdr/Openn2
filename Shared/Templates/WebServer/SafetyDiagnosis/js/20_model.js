// The plant at runtime: plant.json (PL5 650, schema 1) indexed once, and every state the page shows derived
// from one snapshot of values ({v: {var: value}, fresh, at}). Pure - no DOM, no request.
//
// - A cabinet channel (cabinet, bit): its DiagnosticTags word is ALARM1 / WARNING1 for bits 0-31 and ALARM2 /
//   WARNING2 for 32-63, the bit inside it bit % 32. plant.diag.alarm_bit / warning_bit say which value means
//   active (null = not confirmed yet: the channel is "unknown", its raw bit still shown). A tristate cabinet's
//   alarm channel also carries a warning, in the same bit of the paired warning word.
// - A cabinet's own summary is its STATE word: bit state_alarm_bit / state_warning_bit set = any alarm / warning.
// - A device = the worst of its channels; while one of its PROFINET nodes is failed it is "node" (unknown - node
//   failed), never OK. A member (area, sorter, device detail) compares its value with its `healthy` polarity.
// - A node whose `not_installed` member is active is marked not installed (ev.ni = "own"), and so is every device
//   on it (ev.ni = "node"); a device with its own active `not_installed` member (the per-e-stop flag) is marked
//   alone ("own"). The bypass then simulates the device's DB member and channel, so such a device (its node not
//   failed) takes its state from its field I/O instead (ev.field): its kind's `field` rule - {type, healthy} = that
//   tag at that value, {a, b} = each a-tag differing from the b-tag of its channel (KI != KQ) - Unknown without a
//   rule or a value.
// - The overview's icon (user 2026-11-26), ev.look = {fill, ring}, keeps apart what the device is and what diagnosis
//   says. fill: its `state` member (member_states.csv - an e-stop's 01_Pushbutton, TRUE = released) healthy = ok,
//   not = nok; while bypassed (not installed: the member is simulated) its field input by the kind's rule instead;
//   unknown without a value (the overview reads the state members of its tab), stale without data. ring: ni (a node
//   not installed, or a device on one), niown (a device's own not-installed flag), else node (its PROFINET node
//   failed), else alarm / warning (an active channel), else none.
(function (SD) {
  "use strict";

  function parts(entity) {
    if (entity.functional_unit !== undefined) {
      return { functional_unit: entity.functional_unit || "", location: entity.location || "", device: entity.device || "" };
    }
    var m = /^(=[^-+]*)?(\+[^-]*)?(-[^-]*)?(.*)$/.exec(entity.fld || "") || [];
    return { functional_unit: m[1] || "", location: (m[2] || "") + (m[3] || ""), device: m[4] || "" };
  }

  function Model(plant) {
    var self = this;
    this.plant = plant;
    this.diag = plant.diag;
    this.kinds = plant.kinds.slice().sort(function (a, b) { return a.order - b.order; });
    this.kind = {};
    this.kinds.forEach(function (k) { self.kind[k.kind] = k; });
    this.entities = plant.devices.concat(plant.nodes);
    this.byId = {};
    this.byKind = {};
    this.onNode = {};
    this.entities.forEach(function (e) {
      e.parts = parts(e);
      self.byId[e.id] = e;
      (self.byKind[e.kind] = self.byKind[e.kind] || []).push(e);
      (e.nodes || []).forEach(function (n) { (self.onNode[n] = self.onNode[n] || []).push(e); });
    });
    Object.keys(this.byKind).forEach(function (k) { self.byKind[k].sort(SD.byText("fld")); });
    this.cabinet = {};
    plant.cabinets.forEach(function (c) {
      self.cabinet[c.id] = c;
      c.bitAt = {};
      c.bits.forEach(function (b) { c.bitAt[(b.warning ? "w" : "a") + b.bit] = b; });
    });
    this.area = {};
    this.children = {};
    plant.areas.forEach(function (a) {
      self.area[a.id] = a;
      (self.children[a.parent || ""] = self.children[a.parent || ""] || []).push(a);
    });
    this.sorter = {};
    plant.sorters.forEach(function (s) { self.sorter[s.id] = s; });
    this.iface = {};
    plant.interfaces.forEach(function (i) { self.iface[i.id] = i; });
    this.polarityKnown = plant.diag.alarm_bit !== null && plant.diag.alarm_bit !== undefined;
  }

  Model.prototype.word = function (cab, warning, bit) {
    var names = warning ? cab.warning_words : cab.alarm_words;
    var name = names[bit < 32 ? 0 : 1];
    return name ? cab.words[name] || null : null;
  };

  // the raw bit (0 / 1) or null when its word was not read
  Model.prototype.raw = function (snap, cab, warning, bit) {
    var name = this.word(cab, warning, bit);
    var value = name ? snap.v[name] : undefined;
    return typeof value === "number" ? (value >>> (bit % 32)) & 1 : null;
  };

  Model.prototype.channel = function (snap, cab, bit, warning) {
    if (!snap.fresh) { return { state: "stale", raw: null }; }
    var raw = this.raw(snap, cab, warning, bit);
    var polarity = warning ? this.diag.warning_bit : this.diag.alarm_bit;
    var state = raw === null || polarity === null || polarity === undefined ? "unknown"
      : raw === polarity ? (warning ? "warning" : "alarm") : "ok";
    if (!warning && cab.tristate && state === "ok") {
      var paired = this.raw(snap, cab, true, bit), wp = this.diag.warning_bit;
      state = paired === null || wp === null || wp === undefined ? "unknown" : paired === wp ? "warning" : "ok";
    }
    return { state: state, raw: raw };
  };

  Model.prototype.cabinetSummary = function (snap, cab) {
    if (!snap.fresh) { return { state: "stale", alarm: null, warning: null }; }
    var value = cab.words.STATE ? snap.v[cab.words.STATE] : undefined;
    if (typeof value !== "number") { return { state: "unknown", alarm: null, warning: null }; }
    var alarm = ((value >>> this.diag.state_alarm_bit) & 1) === 1;
    var warning = ((value >>> this.diag.state_warning_bit) & 1) === 1;
    return { state: alarm ? "alarm" : warning ? "warning" : "ok", alarm: alarm, warning: warning };
  };

  // a member {var, healthy, severity}: ok / its severity / unknown (+ the raw value)
  Model.prototype.member = function (snap, m) {
    var value = snap.v[m.var];
    if (!snap.fresh) { return { state: "stale", value: value }; }
    if (value === undefined) { return { state: "unknown", value: value }; }
    if (m.healthy === null || m.healthy === undefined || typeof value !== "boolean") { return { state: "unknown", value: value }; }
    return { state: value === m.healthy ? "ok" : m.severity === "info" ? "info" : m.severity, value: value };
  };

  function worstOf(states, none) {
    return states.length ? states.reduce(SD.worse, "ok") : none;
  }

  // the field tags a kind's rule reads on a device: [[tag]] (one) or [[a, b]] (pairs by channel)
  Model.prototype.fieldTags = function (d) {
    var rule = (this.kind[d.kind] || {}).field, tags = d.tags || [];
    if (!rule) { return []; }
    if (rule.type) { return tags.filter(function (t) { return t.type === rule.type; }).map(function (t) { return [t]; }); }
    return tags.filter(function (t) { return t.type.indexOf(rule.a) === 0; }).map(function (t) {
      var partner = tags.filter(function (u) { return u.type === rule.b + t.type.slice(rule.a.length); })[0];
      return partner ? [t, partner] : null;
    }).filter(Boolean);
  };
  Model.prototype.fieldState = function (snap, d) {
    var rule = (this.kind[d.kind] || {}).field, groups = this.fieldTags(d), state = groups.length ? "ok" : "unknown";
    groups.forEach(function (g) {
      var a = snap.v[g[0].var], b = g[1] ? snap.v[g[1].var] : undefined;
      if (typeof a !== "boolean" || (g[1] && typeof b !== "boolean")) { state = SD.worse(state, "unknown"); return; }
      if (g[1] ? a === b : a !== rule.healthy) { state = "alarm"; }
    });
    return state;
  };
  // the field tags to read now: those of the devices whose node is not installed (and not failed)
  Model.prototype.fieldVars = function (ev) {
    var self = this, out = [];
    this.plant.devices.forEach(function (d) {
      if (ev.field[d.id]) { self.fieldTags(d).forEach(function (g) { g.forEach(function (t) { out.push(t.var); }); }); }
    });
    return out;
  };

  // everything the views show for one snapshot
  Model.prototype.evaluate = function (snap) {
    var self = this, ev = { snap: snap, entity: {}, cabinet: {}, area: {}, sorter: {}, faults: [], ni: {}, field: {}, look: {} };
    this.plant.cabinets.forEach(function (cab) {
      var channels = {};
      cab.bits.forEach(function (b) { channels[(b.warning ? "w" : "a") + b.bit] = self.channel(snap, cab, b.bit, b.warning); });
      ev.cabinet[cab.id] = { summary: self.cabinetSummary(snap, cab), channels: channels };
    });
    function own(e) {
      return worstOf((e.diag || []).map(function (d) {
        var c = ev.cabinet[d.cabinet];
        var ch = c && c.channels[(d.warning ? "w" : "a") + d.bit];
        return ch ? ch.state : snap.fresh ? "unknown" : "stale";
      }), snap.fresh ? "unknown" : "stale");
    }
    function flagged(e) {
      return (e.members || []).some(function (m) {
        return m.role === "not_installed" && ["ok", "unknown", "stale"].indexOf(self.member(snap, m).state) < 0;
      }) && "own";
    }
    // the look's interior from the `state` members: all healthy = ok, one not = nok, else unknown
    function fill(e) {
      if (!snap.fresh) { return "stale"; }
      var states = (e.members || []).filter(function (m) { return m.role === "state"; }).map(function (m) { return self.member(snap, m).state; });
      return states.some(function (s) { return ["ok", "unknown", "stale"].indexOf(s) < 0; }) ? "nok"
        : states.length && states.every(function (s) { return s === "ok"; }) ? "ok" : "unknown";
    }
    function ring(state) { return state === "alarm" || state === "warning" ? state : ""; }
    this.plant.nodes.forEach(function (n) {
      ev.entity[n.id] = own(n);
      ev.ni[n.id] = flagged(n);
      ev.look[n.id] = { fill: fill(n), ring: ev.ni[n.id] ? "ni" : ring(ev.entity[n.id]) };
    });
    this.plant.devices.forEach(function (d) {
      var failed = (d.nodes || []).some(function (n) { return ev.entity[n] === "alarm"; });
      ev.ni[d.id] = flagged(d) || (d.nodes || []).some(function (n) { return ev.ni[n]; }) && "node";
      ev.field[d.id] = ev.ni[d.id] && !failed;
      ev.entity[d.id] = failed && snap.fresh ? "node" : !snap.fresh ? "stale" : ev.field[d.id] ? self.fieldState(snap, d) : own(d);
      ev.look[d.id] = { fill: !snap.fresh ? "stale" : !ev.ni[d.id] ? fill(d) : !ev.field[d.id] ? "unknown"
        : { ok: "ok", alarm: "nok" }[ev.entity[d.id]] || "unknown",
        ring: ev.ni[d.id] === "own" ? "niown" : ev.ni[d.id] ? "ni" : failed && snap.fresh ? "node" : ring(own(d)) };
    });
    this.plant.areas.forEach(function (a) {
      var members = a.members.map(function (m) { return self.member(snap, m); });
      var states = members.filter(function (r, i) { return a.members[i].role === "state"; })
        .map(function (r) { return r.state; });
      ev.area[a.id] = { state: worstOf(states, snap.fresh ? "unknown" : "stale"), members: members };
    });
    this.plant.sorters.forEach(function (s) {
      ev.sorter[s.id] = s.members.map(function (m) { return self.member(snap, m); });
    });
    if (snap.fresh) { this.collectFaults(ev); }
    return ev;
  };

  Model.prototype.collectFaults = function (ev) {
    var self = this, faults = ev.faults;
    this.plant.cabinets.forEach(function (cab) {
      var c = ev.cabinet[cab.id], decoded = 0;
      cab.bits.forEach(function (b) {
        var state = c.channels[(b.warning ? "w" : "a") + b.bit].state;
        if (state === "alarm" || state === "warning") {
          decoded += 1;
          faults.push({ severity: state, group: 0, text: b.text, where: cab.fld + " bit " + b.bit, cabinet: cab.id, bit: b.bit,
            owner: b.owner });
        }
      });
      if (!decoded && (c.summary.alarm || c.summary.warning)) {
        faults.push({ severity: c.summary.alarm ? "alarm" : "warning", group: 1, cabinet: cab.id, owner: null,
          text: "Cabinet " + cab.fld + " reports " + (c.summary.alarm ? "an alarm" : "a warning"),
          where: self.polarityKnown ? "no channel bit decoded" : "bit polarity not confirmed - see the cabinet's bits" });
      }
    });
    this.plant.devices.forEach(function (d) {
      if (ev.field[d.id] && ev.entity[d.id] === "alarm") {
        faults.push({ severity: "alarm", group: 0, text: (self.kind[d.kind] || {}).label + " " + d.fld + ": field input",
          where: SD.NI[ev.ni[d.id]] + " - read from the field I/O", owner: d.id });
      }
    });
    this.plant.areas.forEach(function (a) {
      ev.area[a.id].members.forEach(function (r, i) {
        var m = a.members[i];
        if ((r.state === "alarm" || r.state === "warning") && (m.role === "state" || m.role === "cause")) {
          faults.push({ severity: r.state, group: 2, text: a.name + ": " + m.label, where: m.role === "cause" ? "area cause" : "area state",
            area: a.id });
        }
      });
    });
    this.plant.sorters.forEach(function (s) {
      ev.sorter[s.id].forEach(function (r, i) {
        if (r.state === "info" || r.state === "alarm" || r.state === "warning") {
          faults.push({ severity: r.state, group: 3, text: "Sorter " + s.index + ": " + s.members[i].label, where: s.area || "", area: s.area });
        }
      });
    });
    // the devices' channels (the causes) before the cabinets, the areas they trip and the sorters
    var rank = { alarm: 0, warning: 1, info: 2 };
    faults.sort(function (a, b) {
      return rank[a.severity] - rank[b.severity] || a.group - b.group || String(a.text).localeCompare(String(b.text), "en", { numeric: true });
    });
  };

  SD.Model = Model;
})(SD);
