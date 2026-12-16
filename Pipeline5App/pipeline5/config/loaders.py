"""The config-CSV readers: rulesets, type registries, and the device-types database.

Everything here reads a hand-editable CSV - through `read_config_csv` (the SAME JSON-cell codec as the
SSOT tables, tolerant of hand edits), the rule index through `load_reactions` (which refuses a header naming
no rule columns) - its header the first line that is not blank (`_config_header`), and returns plain
dicts/lists. Grouped by the phase that consumes
them: ph200 classification rules · the signal-type registry · diagnosis · chain-reactions/interfaces ·
the ph520 data-block registry · the ph700 DeviceTypesDatabase.
"""
from __future__ import annotations

import csv
import math
import os
import re

from pipeline5.config.paths import DEVICE_TYPES_DB_DEFAULT
from pipeline5.config.resolver import find


def _as_bool(value, default: bool = False) -> bool:
    text = str(value if value is not None else "").strip().lower()
    if text in ("true", "yes", "y", "1", "on"):
        return True
    if text in ("false", "no", "n", "0", "off", ""):
        return False
    return default


def _config_header(handle):
    """A hand-edited config CSV's header: its first line that is NOT blank - a blank line before it is skipped
    like any other, never read as an EMPTY header (every row would then be lost, silently - C-024 refute round
    22 and its implications check). None: no header at all (an empty file, or blank lines only)."""
    return next((cells for cells in csv.reader(handle) if any(cell.strip() for cell in cells)), None)


def read_config_csv(path: str, json_columns=()) -> list:
    """Read a config CSV to a list of dict rows. The declared `json_columns` are JSON-decoded with the
    SAME codec as the SSOT tables (`core.table.decode_cell`), so a `|`-free list/object cell round-trips;
    every other column stays a string. Blank rows are skipped - before the header too (`_config_header`;
    config files are hand-edited). Missing file -> []."""
    from pipeline5.truth.table import decode_cell
    if not path or not os.path.exists(path):
        return []
    wanted = set(json_columns)
    rows = []
    with open(path, newline="", encoding="utf-8-sig") as handle:
        header = _config_header(handle)
        if header is None:                                    # an empty file, or blank lines only
            return []
        for raw in csv.DictReader(handle, fieldnames=header):
            if not any((v or "").strip() for v in raw.values() if isinstance(v, str)):
                continue
            rows.append({key: (decode_cell(value) if key in wanted else value)
                         for key, value in raw.items()})
    return rows


def load_column_map(document: str) -> list:
    """Column-map rows for one document (IoList / CE): {column, canonical, expected_header, required,
    preliminary_check_exclude, mandatory_in}. `preliminary_check_exclude` marks the pipeline-written columns
    (AA-AG) that the phase-100 standalone validation ignores. `mandatory_in` lists the project types (system
    ids or taxonomy words, `|`-separated) in which a PROFINET node row must fill the column - the phase-110
    `mandatory_missing` check (user 2026-10-24: name, model and IP for the generic-hardware types)."""
    return [{
        "column": (r.get("column") or "").strip(),
        "canonical": (r.get("canonical") or "").strip(),
        "expected_header": (r.get("expected_header") or "").strip(),
        "required": _as_bool(r.get("required")),
        "preliminary_check_exclude": _as_bool(r.get("preliminary_check_exclude")),
        "mandatory_in": tuple(t.strip() for t in (r.get("mandatory_in") or "").split("|") if t.strip()),
    } for r in read_config_csv(find("documents/column_map.csv"))
        if (r.get("document") or "").strip() == document]


def load_change_weights() -> dict:
    """The ph100 before/after report weight model (`change_weights.csv`): {document -> {field -> tier}},
    tier in {critical, major, minor, exclude, effect}. `exclude` drops the column from the comparison
    entirely (a dead/never-authored column); `effect` marks a C&E effect column (X/blank, handled
    specially - a lost effect is a regression, a new one an upgrade roll-out). A present field absent from
    the file defaults to `minor` at compare time. Missing file -> {} (everything defaults to minor)."""
    out: dict = {}
    for r in read_config_csv(find("documents/change_report_weights.csv")):
        document = (r.get("document") or "").strip()
        field = (r.get("field") or "").strip()
        if not document or not field:
            continue
        out.setdefault(document, {})[field] = (r.get("tier") or "minor").strip().lower() or "minor"
    return out


def _load_rules(filename: str) -> list:
    """Load a priority-ordered ruleset CSV (ph200 classification): rows of {priority, when, type/gate, ...}
    sorted ascending by `priority` (first-match-wins). Cells stay raw strings - the `when`/`type` cells are
    expressions evaluated by `core.expr`. Missing file -> []."""
    rows = read_config_csv(find("classification/" + filename))
    rows.sort(key=lambda r: int((r.get("priority") or "0").strip() or 0))
    return rows


def load_gate_rules() -> list:
    """The In/Out/Node gate ruleset (`gate_rules.csv`): rows {priority, when, gate} - first match sets the
    row's gate (the ph200 §6 classification partitions by it)."""
    return _load_rules("gate_rules.csv")


def load_script_type_rules() -> list:
    """The script-type classification ruleset (`script_type_rules.csv`): rows {priority, gate, when, type} -
    first matching rule (within the row's gate, or `any`) yields the script_type (ph200 §6 / sub-phase 210)."""
    return _load_rules("script_type_rules.csv")


def load_signal_types() -> dict:
    """type_id (upper) -> the type record (the stripped PL4 schema: identity + tag + ce_mandatory; the
    DB / diagnosis / interface attributes now live in their own registries). A paired channel-2 type
    inherits the sibling's tagtable_name (linked by pair_key)."""
    types = {}
    for r in read_config_csv(find("signal_types.csv")):
        tid = (r.get("type_id") or "").strip()
        if not tid:
            continue
        types[tid.upper()] = {
            "type_id": tid,
            "type_id_desc": (r.get("type_id_desc") or "").strip(),
            "category": (r.get("category") or "").strip(),
            "pair_key": (r.get("pair_key") or "").strip(),
            "channel": (r.get("channel") or "").strip(),
            "is_pattern": _as_bool(r.get("is_pattern")),
            "tagtable_name": (r.get("tagtable_name") or "").strip(),
            "tag_name": (r.get("tag_name") or "").strip(),
            "io_comment": (r.get("io_comment") or "").strip(),
            "ce_mandatory": (r.get("ce_mandatory") or "").strip().lower(),
        }
    inherited = {}
    for t in types.values():
        if t["pair_key"] and t["tagtable_name"]:
            inherited.setdefault(t["pair_key"], t["tagtable_name"])
    for t in types.values():
        if not t["tagtable_name"] and t["pair_key"] in inherited:
            t["tagtable_name"] = inherited[t["pair_key"]]
    return types


def resolve_type(types: dict, raw_type) -> dict | None:
    """Resolve a raw script-type cell to a signal_types record, honoring pattern types (`Z#` matches
    Z1, Z2, ...). Returns None when unknown/blank."""
    clean = str(raw_type if raw_type is not None else "").strip()
    if not clean:
        return None
    exact = types.get(clean.upper())
    if exact:
        return exact
    for record in types.values():
        if not record["is_pattern"]:
            continue
        prefix = record["type_id"].split("#")[0].upper()
        rest = clean.upper()[len(prefix):] if clean.upper().startswith(prefix) else ""
        if rest and rest.isdigit():
            return record
    return None


# Phase 400 interface mirroring: free bytes between the template's last used I/O Offset Byte and the start
# of the mirrored "custom data" block (per direction).
INTERFACE_CUSTOM_GAP = 8


def _split_required_types(value) -> list:
    return [t.strip() for t in str(value or "").split("|") if t.strip()]


def load_diagnosis_logic_rules() -> list:
    """The trigger-driven follower rules (phase 400 mirroring + phase 610). Columns: name, required_types
    ('|'-OR trigger script_types), dev_type, db_name, member (a `{canonical}` template), interface_tagname,
    diag_desc. A rule fires once per row whose script_type is ANY of `required_types`."""
    out = []
    for r in read_config_csv(find("diagnosis/logic_rules.csv")):
        if not (r.get("name") or "").strip():
            continue
        out.append({
            "name": (r.get("name") or "").strip(),
            "required_types": _split_required_types(r.get("required_types")),
            "dev_type": (r.get("dev_type") or "").strip(),
            "db_name": (r.get("db_name") or "").strip(),
            "member": (r.get("member") or "").strip(),
            "interface_tagname": (r.get("interface_tagname") or "").strip(),
            "diag_desc": (r.get("diag_desc") or "").strip(),
        })
    return out


def load_signal_diagnosis() -> dict:
    """type_id (upper) -> {in_diag:bool, diag_logic, diag_desc(template), tristate:bool, tristate_desc}.
    The per-type diagnosis attributes relocated from PL3's `signal_types.csv` (cols in_diag/diag_logic/
    diag_desc/tristate_desc), PLUS a new explicit per-type `tristate` enable flag (the user's addition).
    Merged onto the staged `type` object (in_diag/diag_logic/tristate/tristate_desc) + resolved onto the
    row (`diag_desc`). A type absent from the CSV defaults to in_diag=False (not a diagnosis signal)."""
    out = {}
    for r in read_config_csv(find("diagnosis/type_diagnosis.csv")):
        tid = (r.get("type_id") or "").strip()
        if not tid:
            continue
        out[tid.upper()] = {
            "in_diag": _as_bool(r.get("in_diag")),
            "diag_logic": (r.get("diag_logic") or "").strip(),
            "diag_desc": (r.get("diag_desc") or "").strip(),
            "tristate": _as_bool(r.get("tristate")),
            "tristate_desc": (r.get("tristate_desc") or "").strip(),
        }
    return out


def load_diagnosis_columns() -> list:
    """The DiagList column model (phase 610): [{header, expression}] in order, where each expression is a
    `{canonical}` template (the one sentinel `$PLC_Binding$` resolves to the signal's plc_binding). Drives
    BOTH DiagList_IO.csv and DiagList_Logic.csv."""
    return [{"header": (r.get("header") or "").strip(), "expression": (r.get("expression") or "")}
            for r in read_config_csv(find("diagnosis/diaglist_columns.csv"))
            if (r.get("header") or "").strip()]


def parse_params_by_type(blob: str) -> dict:
    """'<B1/2>p=1 | q=0<B1/2><DI1/2>r=0<DI1/2>' -> {'B1/2': 'p=1 | q=0', 'DI1/2': 'r=0'} (DTD col-6, the
    per-signal-type module parameter blocks; phase 700)."""
    out = {}
    for st, block in re.findall(r"<([^>]+)>(.*?)<\1>", blob or ""):
        out[st.strip().upper()] = block.strip()
    return out


def load_device_types_db(params: dict | None = None) -> dict:
    """The global DeviceTypesDatabase (phase 700; delim-sniffed, manually maintained). Returns
    {by_id: {ID_upper -> rec}, default_cards: {parent_upper -> [card_id, ...]}}. A `<PARENT>:SUFFIX`
    identifier is a default card of PARENT. Columns: model_id, dev_type, order, comment, params (col-5,
    Open2App-applied - NEVER written), params_by_type (col-6), io_addr_params (col-7)."""
    path = (params or {}).get("device_types_db") or DEVICE_TYPES_DB_DEFAULT
    by_id, default_cards = {}, {}
    with open(path, encoding="utf-8-sig") as f:
        text = f.read()
    first = next((ln for ln in text.splitlines() if ln.strip() and not ln.lstrip().startswith("#")), "")
    delim = ";" if first.count(";") > first.count(",") else ","
    for c in csv.reader(text.splitlines(), delimiter=delim):
        if not c or not c[0].strip() or c[0].lstrip().startswith("#"):
            continue
        ident = c[0].strip()
        rec = {
            "model_id": ident,
            "dev_type": c[1].strip() if len(c) > 1 else "",
            "order": c[2].strip() if len(c) > 2 else "",
            "comment": c[3].strip() if len(c) > 3 else "",
            "params": c[4].strip() if len(c) > 4 else "",
            "params_by_type": parse_params_by_type(c[5] if len(c) > 5 else ""),
            "io_addr_params": c[6].strip() if len(c) > 6 else "",
            "parent": None,
        }
        m = re.match(r"^<(.+?)>:(.+)$", ident)
        if m:
            rec["parent"] = m.group(1).strip()
            default_cards.setdefault(m.group(1).strip().upper(), []).append(ident)
        by_id[ident.upper()] = rec
    return {"by_id": by_id, "default_cards": default_cards}


def load_interface_elements() -> list:
    """The interface-element follower rules (phase 400): a mirrored signal of a matching script_type spawns
    an extra coupler element. Columns: name, required_types ('|'-OR), dev_type, direction (I/Q - the ONLY
    source that may add an INPUT row), data_type (BOOL/WORD), script_type (byte-grouping label; defaults to
    name), member (mirror-name `{canonical}` template), interface_tagname."""
    out = []
    for r in read_config_csv(find("interfaces/follower_elements.csv")):
        if not (r.get("name") or "").strip():
            continue
        out.append({
            "name": (r.get("name") or "").strip(),
            "required_types": _split_required_types(r.get("required_types")),
            "dev_type": (r.get("dev_type") or "").strip(),
            "direction": "I" if (r.get("direction") or "").strip().upper() == "I" else "Q",
            "data_type": "WORD" if (r.get("data_type") or "").strip().upper() == "WORD" else "BOOL",
            "script_type": (r.get("script_type") or "").strip() or (r.get("name") or "").strip(),
            "member": (r.get("member") or "").strip(),
            "interface_tagname": (r.get("interface_tagname") or "").strip(),
        })
    return out


def load_interface_tagnames() -> dict:
    """type_id (upper) -> the interface_tagname template (Signal Name Side 1 base), relocated from PL3's
    `signal_types.csv` col 18. Keeps `{interface_name}`/`{interface_id}` for the phase-400 generator; in
    PL4 `{tag_name}`/`{db_element}` resolve to the staged `name_in_tagtable` / 520 `name_in_db`."""
    out = {}
    for r in read_config_csv(find("interfaces/tagname_templates.csv")):
        tid = (r.get("type_id") or "").strip()
        if tid:
            out[tid.upper()] = (r.get("interface_tagname") or "").strip()
    return out


def _bool_default(value, default: bool) -> bool:
    """`_as_bool`, but a BLANK cell falls back to `default` (the DB-config bool columns; PL3's `_b`).
    PL4's `_as_bool` reads a blank as False, so the DB loaders need this to honor a column's real default."""
    text = str(value if value is not None else "").strip()
    return _as_bool(text) if text else default


def load_db_definitions() -> list:
    """The AUTHORITATIVE DB registry (phase 520): every data block, Global or an Instance family. Columns:
    db_name (literal, or a PEP-3101 template for a family), db_type (Global|Instance), db_programming_language
    (DB|F_DB), instance_of (the FB, for an Instance), for_each (the iteration DSL), memory_layout
    (Optimized|Standard), opc_ua/webserver/only_load_memory/write_protected/retain_reserve (bool),
    memory_reserve, seed (bool), create_when (always|if_elements|never), comment. Missing file -> []."""
    out = []
    for r in read_config_csv(find("datablocks/datablock_definitions.csv")):
        if not (r.get("db_name") or "").strip():
            continue
        pl = (r.get("db_programming_language") or "DB").strip() or "DB"
        out.append({
            "db_name": (r.get("db_name") or "").strip(),
            "db_type": (r.get("db_type") or "Global").strip() or "Global",
            "db_programming_language": pl,
            "instance_of": (r.get("instance_of") or "").strip(),
            "for_each": (r.get("for_each") or "").strip(),
            "memory_layout": (r.get("memory_layout") or "Optimized").strip() or "Optimized",
            "opc_ua": _bool_default(r.get("opc_ua"), pl.upper() != "F_DB"),  # blank defaults OFF for a fail-safe DB
            "webserver": _bool_default(r.get("webserver"), True),
            "only_load_memory": _bool_default(r.get("only_load_memory"), False),
            "write_protected": _bool_default(r.get("write_protected"), False),
            "retain_reserve": _bool_default(r.get("retain_reserve"), False),
            "memory_reserve": (r.get("memory_reserve") or "").strip(),
            "seed": _bool_default(r.get("seed"), False),
            "create_when": (r.get("create_when") or "if_elements").strip().lower() or "if_elements",
            "comment": (r.get("comment") or "").strip(),
        })
    return out


def load_db_elements() -> list:
    """The Global-DB members (phase 520). Columns: db_name, member (PEP-3101 template), for_each (the
    iteration DSL), datatype, start_value, retain (bool), ext_accessible/ext_visible/ext_writable (bool),
    setpoint (bool), comment, struct (the Struct of the DB the member sits in - blank or absent = a
    top-level member; [[C-042]]). Missing file -> []."""
    out = []
    for r in read_config_csv(find("datablocks/datablock_members.csv")):
        if not (r.get("db_name") or "").strip():
            continue
        out.append({
            "db_name": (r.get("db_name") or "").strip(),
            "member": (r.get("member") or "").strip(),
            "for_each": (r.get("for_each") or "").strip(),
            "datatype": (r.get("datatype") or "").strip() or "Bool",
            "start_value": (r.get("start_value") or "").strip(),
            "retain": _bool_default(r.get("retain"), False),
            "ext_accessible": _bool_default(r.get("ext_accessible"), True),
            "ext_visible": _bool_default(r.get("ext_visible"), True),
            "ext_writable": _bool_default(r.get("ext_writable"), True),
            "setpoint": _bool_default(r.get("setpoint"), False),
            "comment": (r.get("comment") or "").strip(),
            "struct": (r.get("struct") or "").strip(),
        })
    return out


def load_db_types() -> list:
    """The valid member data types (phase 520 validation). Columns: name, kind (Elementary|UDT), comment.
    Missing file -> []."""
    out = []
    for r in read_config_csv(find("datablocks/datablock_datatypes.csv")):
        if not (r.get("name") or "").strip():
            continue
        out.append({"name": (r.get("name") or "").strip(),
                    "kind": (r.get("kind") or "Elementary").strip() or "Elementary",
                    "comment": (r.get("comment") or "").strip()})
    return out


def load_seed_members() -> list:
    """generation_params.yaml `datablocks.seed_members` - the Bool seed members every `seed: true`
    DB starts with. STRICT: a missing key is a located error, never an in-code default (the
    config-completeness rule). Consumed by the 520 generator AND the 900 coverage pads."""
    from pipeline5.config.params import load_generation_params
    section = (load_generation_params() or {}).get("datablocks") or {}
    try:
        return [str(x) for x in section["seed_members"]]
    except (KeyError, TypeError):
        raise RuntimeError("generation_params.yaml: datablocks.seed_members is missing") from None


# --- chain reactions (the rule engine's config pair - see phases/chain_reactions/engine.py) ------- #
_RULE_COLUMNS = ("name", "fire_when", "source_table", "condition", "action", "target", "template")  # a header
                                      # names every one, once (the comment column is optional - it changes nothing)


def load_reactions() -> list:
    """The chain-reaction RULE rows (`chain_reactions/reactions.csv`, 4-tier resolved): one dict per
    rule - {name, fire_when, source_table, condition, action, target, template, comment}, strings
    verbatim (the engine compiles + validates them into located findings, never a crash here). A
    system that ships no reactions file simply has no rules ([] - absence of rules is not an error).
    Only fully BLANK lines are skipped - judged on every raw cell (C-024 refute round 26: judged on the row
    as read, a column named twice - Excel's empty-named padding - showed only its last copy, and a rule typed
    into the padding vanished); a row with content but no `name` is passed through so the
    compiler reports it (refuter round 6: it used to vanish here, silently) - so is one whose only
    content sits PAST the header's columns (C-024 refute round 21). The header is the first line that is
    not blank (`_config_header` - C-024 refute round 22: a blank first line read as an EMPTY header, every
    rule lost to unnamed rx_bad_rule findings); one that does not name EVERY rule column but the comment, or
    names a rule column twice, raises (a headerless file would read its first rule AS the header - lost, silently; a
    misspelt `Condition` / `source table` column read every rule's condition / source as EMPTY - every row
    matched, or one fire - C-024 refute round 24): the engine reports rx_rules_unreadable. A column the
    rules do not read - an author's own notes, the comment, the empty-named ones Excel pads a wider used range
    with - is left alone, named twice too (round 25)."""
    path = find("chain_reactions/reactions.csv")
    if not path or not os.path.exists(path):
        return []
    rows = []
    with open(path, newline="", encoding="utf-8-sig") as handle:
        header = _config_header(handle)
        if header is None:                                    # an empty file, or blank lines only: no rules
            return []
        missing = [column for column in _RULE_COLUMNS if column not in header]
        if missing:
            raise ValueError(f"{path}: its header row names no {', '.join(missing)} column - got "
                             f"{header} (a headerless file reads its first rule as the header; a "
                             f"misspelt column reads as empty in every rule)")
        doubled = [column for column in _RULE_COLUMNS if header.count(column) > 1]
        if doubled:
            raise ValueError(f"{path}: its header row names the {', '.join(doubled)} column more than once - "
                             f"got {header} (a rule would read only the last one)")
        for cells in csv.reader(handle):
            if not any(cell.strip() for cell in cells):        # blank only when EVERY raw cell is - a column named
                continue                                        # twice counts in each copy (round 26: Excel's ''
            raw = dict.fromkeys(header)                         # padding hid a rule typed into it)
            raw.update(zip(header, cells))                      # (a doubled ignored column: its last copy; content
            rows.append(raw)                                    # past the header is no column - it names no rule)
    return rows


TEMPLATES_NOT_A_MAPPING = "templates.yaml must be a mapping of named templates"   # (the builder's document too)


def load_reaction_templates() -> dict:
    """The UNIFIED named-template mapping (`chain_reactions/templates.yaml`, 4-tier resolved):
    name -> a multi-line STRING (a Tempemplator text template - the `file` action) or a LIST of
    {field: expr-template} dicts (a ROW template - the `add_rows` action). {} when no file ships
    (or an EMPTY one - no document: blank lines, comments only). A top level that is no mapping - a list, a
    number, a text: an indent short; an empty list, 0, false or '' (round 28), a null document - `null`, `~`,
    a bare `---` (round 29) - names no template: unreadable, raised here (the fire's ONE
    rx_templates_unreadable - C-024 refute round 27: each rule crashed, or was told its template is missing,
    one record per rule)."""
    from pipeline5.config.params import _load_yaml
    path = find("chain_reactions/templates.yaml")
    present, data = _load_yaml(path) if path else (False, None)
    if not present:
        return {}
    if not isinstance(data, dict):
        raise ValueError(TEMPLATES_NOT_A_MAPPING)
    return data


# --- the web diagnosis app (sub-phase 650, C-050) - the system tier's webui/ files ---------------- #
WEBUI_KINDS_REL = "webui/device_kinds.csv"
WEBUI_MEMBER_STATES_REL = "webui/member_states.csv"
WEBUI_PARAMS_REL = "webui/webui_params.yaml"
WEBUI_PROGRAM_MEMBERS_REL = "webui/program_members.csv"
WEBUI_POSTITS_REL = "webui/webui_postits.csv"
WEBUI_KIND_COLUMNS = ("kind", "label", "plural", "icon", "shape", "order", "family", "types", "anchor_types", "state",
                      "field", "group_by", "enabled", "comment")
WEBUI_MEMBER_COLUMNS = ("scope", "db_name", "member", "label", "healthy", "severity", "role", "order", "comment")
WEBUI_PROGRAM_MEMBER_COLUMNS = ("kind", "db_name", "member", "comment")
WEBUI_POSITION_COLUMNS = ("kind", "fld", "x", "y")
WEBUI_NOTE_COLUMNS = ("kind", "fld", "note", "updated")
WEBUI_POSTIT_COLUMNS = ("x", "y", "text")
WEBUI_STATES = ("diag", "node")                      # how a kind's state is read: its cabinet bits, its node alarm
WEBUI_SCOPES = ("area", "sorter", "node", "device")
WEBUI_SEVERITIES = ("alarm", "warning", "info")
WEBUI_ROLES = ("state", "cause", "reset", "detail", "ignore", "not_installed")
WEBUI_SHAPES = ("circle", "square")   # a kind's marker on the plant drawing
WEBUI_TAB_NODES = ("all", "wired")    # an overview tab's PROFINET nodes: every one, or those its devices are wired to
WEBUI_PARAM_KEYS = {
    "app": ("name", "title", "default_page", "visibility"),
    "polling": ("interval_ms", "chunk", "timeout_ms", "detail_interval_ms", "backoff_ms", "field_per_cycle"),
    "login": ("users",),
    "diag": ("alarm_bit", "warning_bit", "state_alarm_bit", "state_warning_bit"),
    "layout": ("drawing", "positions", "group_by", "overview_tabs"),
    "notes": ("file",),
    "custom_data": ("enabled", "db", "max_depth", "max_cells", "page_rows", "interval_ms"),
}
WEBUI_DRAWING_EXTENSIONS = (".svg", ".png", ".jpg", ".jpeg")
_WEBAPP_NAME_RX = re.compile(r"^[A-Za-z0-9_-]+$")


def _webui_rows(rel: str, columns: tuple, path: str | None) -> list:
    """The rows of a STRICT webui csv: the file must exist in a tier (resolve - config is config) and its header
    must name every column; a missing one is an error naming it and the file."""
    from pipeline5.config.resolver import resolve
    path = path or resolve(rel)
    with open(path, newline="", encoding="utf-8-sig") as handle:
        header = [cell.strip() for cell in (_config_header(handle) or [])]
    missing = [c for c in columns if c not in header]
    if missing:
        raise ValueError(f"{rel}: the header lacks the column(s) {', '.join(missing)} ({path})")
    return read_config_csv(path)


def _cell(row: dict, key: str) -> str:
    return str(row.get(key) or "").strip()


def _int_cell(row: dict, key: str, where: str) -> int:
    try:
        return int(_cell(row, key))
    except ValueError:
        raise ValueError(f"{where}: {key} must be a whole number, got {_cell(row, key)!r}") from None


def _choice(row: dict, key: str, allowed: tuple, where: str) -> str:
    value = _cell(row, key).lower()
    if value not in allowed:
        raise ValueError(f"{where}: {key} must be one of {', '.join(allowed)}, got {_cell(row, key)!r}")
    return value


_FIELD_RX = re.compile(r"^\s*(?P<a>[A-Za-z0-9/]+?)\s*(?:(?P<op>!=)\s*(?P<b>[A-Za-z0-9/]+)|=\s*(?P<v>true|false))\s*$",
                       re.I)


def _field_rule(row: dict, where: str):
    """A kind's `field` cell -> None (blank: Unknown while the node is not installed), {"type", "healthy"} (`E=true`:
    the tag of that type, healthy at that value) or {"a", "b"} (`KI!=KQ`: OK while each a-tag differs from the b-tag
    of the same channel - KI1/2 with KQ1/2)."""
    text = _cell(row, "field")
    if not text:
        return None
    m = _FIELD_RX.match(text)
    if not m:
        raise ValueError(f"{where}: field must be blank, TYPE=true|false or TYPE!=TYPE, got {text!r}")
    if m.group("op"):
        return {"a": m.group("a"), "b": m.group("b")}
    return {"type": m.group("a"), "healthy": m.group("v").lower() == "true"}


def _bars(value) -> list:
    return [part.strip() for part in str(value or "").split("|") if part.strip()]


def load_webui_kinds(path: str | None = None) -> list:
    """webui/device_kinds.csv - the device kinds the page shows, one row each (a new kind is one row, no code):
    {kind, label, plural, icon, shape, order, family, types, anchor_types, state, field, group_by, enabled,
    comment}, sorted by order; `shape` is the kind's marker on the plant drawing (circle | square); `field` the
    state from the field I/O while the device's node is flagged not installed (`_field_rule`). `family` names a
    classification/object_families.csv family ('' = none, e.g. the PROFINET nodes);
    `types` / `anchor_types` narrow it ([] = the family's own); `state` is diag | node. STRICT: a missing file or
    column, a duplicate kind or a bad cell is an error naming the row."""
    rel = WEBUI_KINDS_REL
    out, seen = [], set()
    for number, row in enumerate(_webui_rows(rel, WEBUI_KIND_COLUMNS, path), 1):
        where = f"{rel} row {number}"
        kind = _cell(row, "kind")
        if not kind:
            raise ValueError(f"{where}: kind is empty")
        if kind in seen:
            raise ValueError(f"{where}: kind {kind!r} appears twice")
        seen.add(kind)
        enabled = _cell(row, "enabled").lower()
        if enabled not in ("yes", "no", "true", "false", "1", "0"):
            raise ValueError(f"{where}: enabled must be yes or no, got {_cell(row, 'enabled')!r}")
        out.append({"kind": kind, "label": _cell(row, "label") or kind, "plural": _cell(row, "plural") or kind,
                    "icon": _cell(row, "icon"), "shape": _choice(row, "shape", WEBUI_SHAPES, where),
                    "order": _int_cell(row, "order", where),
                    "family": _cell(row, "family"), "types": _bars(row.get("types")),
                    "anchor_types": _bars(row.get("anchor_types")),
                    "state": _choice(row, "state", WEBUI_STATES, where), "field": _field_rule(row, where),
                    "group_by": _bars(row.get("group_by")), "enabled": _as_bool(enabled),
                    "comment": _cell(row, "comment")})
    return sorted(out, key=lambda k: (k["order"], k["kind"]))


def load_webui_member_states(path: str | None = None) -> list:
    """webui/member_states.csv - the area / sorter / node / device members the page reads, with their polarity
    as data: {scope, db_name, member, label, healthy, severity, role, order, comment}. `member` is a name pattern
    ({area} {index} {node} {fld} {n} placeholders, matched against the project's db_members - a row no member
    matches is simply unused); `healthy` is True / False, or None = unknown (shown neutral); role `ignore` keeps
    the members it matches off the page (not shown, not read - a command pulse, say); role `not_installed` (a node's
    or a device's member) is read every refresh, and while it is not `healthy` the node and the devices on it, or
    the device alone, are marked not installed. STRICT like the kinds."""
    rel = WEBUI_MEMBER_STATES_REL
    out = []
    for number, row in enumerate(_webui_rows(rel, WEBUI_MEMBER_COLUMNS, path), 1):
        where = f"{rel} row {number}"
        for key in ("db_name", "member"):
            if not _cell(row, key):
                raise ValueError(f"{where}: {key} is empty")
        healthy = _cell(row, "healthy").lower()
        if healthy not in ("", "true", "false", "1", "0"):
            raise ValueError(f"{where}: healthy must be true, false or blank (unknown), "
                             f"got {_cell(row, 'healthy')!r}")
        out.append({"scope": _choice(row, "scope", WEBUI_SCOPES, where), "db_name": _cell(row, "db_name"),
                    "member": _cell(row, "member"), "label": _cell(row, "label") or _cell(row, "member"),
                    "healthy": None if healthy == "" else healthy in ("true", "1"),
                    "severity": _choice(row, "severity", WEBUI_SEVERITIES, where),
                    "role": _choice(row, "role", WEBUI_ROLES, where), "order": _int_cell(row, "order", where),
                    "comment": _cell(row, "comment")})
    return out


def load_webui_program_members(path: str | None = None) -> list:
    """webui/program_members.csv - members the CPU's program has but PL5 does not generate (added in TIA by
    hand), so the Database's db_members lacks them: {kind, db_name, member, comment}. Each device or node of the
    kind gets the member, `member` = `<struct>.<name>` or `<name>` with {fld} = its FLD (the only placeholder,
    required - one member per entity); member_states.csv then labels it like any member. STRICT like the kinds; a
    row twice is an error."""
    rel = WEBUI_PROGRAM_MEMBERS_REL
    out, seen = [], set()
    for number, row in enumerate(_webui_rows(rel, WEBUI_PROGRAM_MEMBER_COLUMNS, path), 1):
        where = f"{rel} row {number}"
        for key in ("kind", "db_name", "member"):
            if not _cell(row, key):
                raise ValueError(f"{where}: {key} is empty")
        member = _cell(row, "member")
        if re.findall(r"\{[^}]*\}", member) != ["{fld}"]:
            raise ValueError(f"{where}: member must hold {{fld}} once and no other placeholder, got {member!r}")
        key = (_cell(row, "kind"), _cell(row, "db_name"), member)
        if key in seen:
            raise ValueError(f"{where}: {key[0]} {key[1]}.{member} appears twice")
        seen.add(key)
        out.append({"kind": key[0], "db_name": key[1], "member": member, "comment": _cell(row, "comment")})
    return out


def _positive_int(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value > 0


def load_webui_params(path: str | None = None) -> dict:
    """webui/webui_params.yaml - the app's name, title, polling, login users, diagnosis-bit polarity, layout and
    custom-data limits. STRICT: every section of WEBUI_PARAM_KEYS and every key in it must be present (the error
    names the first missing one); the app name must be a Web API-safe [A-Za-z0-9_-]+; the polarities are 1, 0 or
    null (unknown); the STATE word's any-alarm / any-warning bits are 0-31; the overview tabs a list of {label,
    kinds, nodes: all | wired} (which kinds exist is the model's check, webui_model.build_plant)."""
    from pipeline5.config.params import _load_yaml
    from pipeline5.config.resolver import resolve
    rel = WEBUI_PARAMS_REL
    path = path or resolve(rel)
    _present, data = _load_yaml(path)
    if not isinstance(data, dict):
        raise ValueError(f"{rel}: the top level must be a mapping ({path})")
    for section, keys in WEBUI_PARAM_KEYS.items():
        block = data.get(section)
        if not isinstance(block, dict):
            raise ValueError(f"{rel}: the section {section!r} is missing ({path})")
        for key in keys:
            if key not in block:
                raise ValueError(f"{rel}: {section}.{key} is missing ({path})")
    name = str(data["app"]["name"] or "")
    if not _WEBAPP_NAME_RX.match(name):
        raise ValueError(f"{rel}: app.name must be letters, digits, '_' or '-', got {name!r}")
    for key in ("interval_ms", "chunk", "timeout_ms", "detail_interval_ms", "field_per_cycle"):
        if not _positive_int(data["polling"][key]):
            raise ValueError(f"{rel}: polling.{key} must be a positive whole number, got {data['polling'][key]!r}")
    backoff = data["polling"]["backoff_ms"]
    if not isinstance(backoff, list) or not backoff or not all(_positive_int(v) for v in backoff):
        raise ValueError(f"{rel}: polling.backoff_ms must be a list of positive whole numbers, got {backoff!r}")
    users = data["login"]["users"]
    if not isinstance(users, list) or not users or not all(isinstance(u, str) and u.strip() for u in users):
        raise ValueError(f"{rel}: login.users must be a list of user names, got {users!r}")
    for key in ("alarm_bit", "warning_bit"):
        value = data["diag"][key]
        if isinstance(value, bool) or value not in (0, 1, None):
            raise ValueError(f"{rel}: diag.{key} must be 1, 0 or null (unknown), got {value!r}")
    for key in ("state_alarm_bit", "state_warning_bit"):
        value = data["diag"][key]
        if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= 31:
            raise ValueError(f"{rel}: diag.{key} must be a bit number 0-31 of the cabinet's STATE word, got {value!r}")
    tabs = data["layout"]["overview_tabs"]
    if not isinstance(tabs, list) or not tabs or not all(
            isinstance(t, dict) and isinstance(t.get("label"), str) and t["label"].strip()
            and isinstance(t.get("kinds"), list) and all(isinstance(k, str) and k.strip() for k in t["kinds"])
            and t.get("nodes") in WEBUI_TAB_NODES
            for t in tabs):
        raise ValueError(f"{rel}: layout.overview_tabs must be a list of {{label, kinds: [kind, ...], nodes: "
                         f"{' | '.join(WEBUI_TAB_NODES)}}}, got {tabs!r}")
    custom = data["custom_data"]
    if not isinstance(custom["enabled"], bool):
        raise ValueError(f"{rel}: custom_data.enabled must be true or false, got {custom['enabled']!r}")
    for key in ("max_depth", "max_cells", "page_rows", "interval_ms"):
        if not _positive_int(custom[key]):
            raise ValueError(f"{rel}: custom_data.{key} must be a positive whole number, got {custom[key]!r}")
    return data


def load_webui_positions(rel: str, path: str | None = None) -> list:
    """The plant drawing's icon positions (`layout.positions`, header kind,fld,x,y - what the page's edit mode
    exports): [{kind, fld, x, y}] with float x / y. STRICT on the file, the header and the numbers; a row with a
    blank kind or fld is skipped."""
    out = []
    for number, row in enumerate(_webui_rows(rel, WEBUI_POSITION_COLUMNS, path), 1):
        if not (_cell(row, "kind") and _cell(row, "fld")):
            continue
        try:
            x, y = float(_cell(row, "x")), float(_cell(row, "y"))
        except ValueError:
            raise ValueError(f"{rel} row {number}: x and y must be numbers, got {_cell(row, 'x')!r}, "
                             f"{_cell(row, 'y')!r}") from None
        out.append({"kind": _cell(row, "kind"), "fld": _cell(row, "fld"), "x": x, "y": y})
    return out


def load_webui_notes(rel: str, path: str | None = None) -> list:
    """The device notes (`notes.file`, header kind,fld,note,updated - what the page's Notes view exports):
    [{kind, fld, note, updated}]. STRICT on the file and the header; a row with a blank kind, fld or note is
    skipped; a note may span lines (csv quoting)."""
    out = []
    for row in _webui_rows(rel, WEBUI_NOTE_COLUMNS, path):
        if _cell(row, "kind") and _cell(row, "fld") and _cell(row, "note"):
            out.append({"kind": _cell(row, "kind"), "fld": _cell(row, "fld"), "note": _cell(row, "note"),
                        "updated": _cell(row, "updated")})
    return out


def load_webui_postits(path: str | None = None) -> list:
    """webui/webui_postits.csv - the plant drawing's post-its (user 2026-11-26; what the page's edit mode exports,
    header x,y,text): [{x, y, text}] in file order, x / y the post-it's top-left corner in the drawing's own units,
    the text as written - it may span lines (csv quoting). STRICT on the file, the header and the numbers (finite);
    a row with a blank text is skipped."""
    rel = WEBUI_POSTITS_REL
    out = []
    for number, row in enumerate(_webui_rows(rel, WEBUI_POSTIT_COLUMNS, path), 1):
        text = str(row.get("text") or "").strip()
        if not text:
            continue
        try:
            x, y = float(_cell(row, "x")), float(_cell(row, "y"))
        except ValueError:
            x = y = float("nan")
        if not (math.isfinite(x) and math.isfinite(y)):
            raise ValueError(f"{rel} row {number}: x and y must be numbers, got {_cell(row, 'x')!r}, "
                             f"{_cell(row, 'y')!r}")
        out.append({"x": x, "y": y, "text": text})
    return out


def find_webui_drawing(stem: str):
    """The optional plant drawing (`layout.drawing` = a tier-relative stem): the first of .svg / .png / .jpg /
    .jpeg the config tiers hold, or None - a project without a drawing gets the auto schematic only."""
    for extension in WEBUI_DRAWING_EXTENSIONS:
        path = find(stem + extension)
        if path:
            return path
    return None
