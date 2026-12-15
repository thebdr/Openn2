"""The Schmersal SFB-PN fault acknowledgement (user 2026-12-15, C-056): the project chain reaction
`schmersal_sfb_ack` (FVT's reactions.csv - the builtin ships no rule) over the SHIPPED row template spawns, per SFB-PN V2 box (103040357), its acknowledgement request (SFR, Functional data
I n+1.7) and acknowledge pulse (SFA, Functional data Q n+0.0) tags - n = the station base + 12 (C-028) - into
SAFETY_SchmersalDiagnosis; 09_Schmersal Acknowledge (a ready F-FC) wires "ACK_GL"."ACK_GLOB" -> ONE shared TP
T#500ms, then per box TP.Q AND SFR -> SFA."""
import os
import tempfile
import xml.dom.minidom

from _harness import run, eq, ok
from pipeline5 import config
from pipeline5.config import paths
from pipeline5.phases.chain_reactions import engine as rx
from pipeline5.phases.staging import iolist as staging
from pipeline5.phases.software_blocks.block_table import Table
from pipeline5.phases.software_blocks.signals_view import Database as View
from pipeline5.systems.plc_based.siemens_s7 import fc_xml_emitter as xml_emit
from pipeline5.systems.plc_based.siemens_s7 import template_scanner
from pipeline5.systems.plc_based.siemens_s7.safety import block_builders as builders
from pipeline5.systems.plc_based.siemens_s7.safety.system import SYSTEM
from pipeline5.truth import identity
from pipeline5.truth.database import Database
from pipeline5.truth.signals import signals_table

paths.use_system(SYSTEM)

_COLS = ["functional_unit", "location", "device", "slot", "script_type", "bit", "part_no", "profinet_name",
         "I_startByte", "Q_startByte", "index"]


def _staged():
    """Two SFB V2 heads (n0085 at I/Q 1484, n0086 at I 1500 / Q 1510), a box of another model, an SFB head
    whose I/O-List rows have no output (no Q base) and one of its pin rows."""
    sig = signals_table(_COLS)
    sig.add(functional_unit="=ES", slot="-K1", script_type="PA", part_no="103040357", profinet_name="n0085-es-k1",
            I_startByte=1484, Q_startByte=1484, source_cell="NET!O985")
    sig.add(functional_unit="=ES", slot="-K2", script_type="PA", part_no="103040357", profinet_name="n0086-es-k2",
            I_startByte=1500, Q_startByte=1510, source_cell="NET!O995")
    sig.add(functional_unit="=MC", slot="-K3", script_type="PA", part_no="6ES7155-6AU01", profinet_name="n0087",
            I_startByte=10, Q_startByte=10, source_cell="NET!O1005")
    sig.add(functional_unit="=ES", slot="-K4", script_type="PA", part_no="103040357", profinet_name="n0088-es-k4",
            I_startByte=1520, Q_startByte="", source_cell="NET!O1015")
    sig.add(functional_unit="=ES", device="-S1", script_type="E", bit="I1484.0", part_no="103040357",
            source_cell="NET!O986")
    return Database([sig])


# the rule a project adds to its own reactions.csv (FVT's copy) - the builtin ships none
RULE = {"name": "schmersal_sfb_ack", "fire_when": "after_300", "source_table": "signals",
        "condition": "$part_no = '103040357' and present($profinet_name) and present($I_startByte) "
                     "and present($Q_startByte)",
        "action": "add_rows", "target": "signals", "template": "SchmersalSfbAck", "comment": ""}


def _fire(database):
    def body():
        return rx.fire("after_300", database, rules=[RULE],
                       templates=config.load_reaction_templates(), params={}, persist=False)
    original = config.database_dir
    with tempfile.TemporaryDirectory() as sandbox:
        config.database_dir = lambda: sandbox
        try:
            return body()
        finally:
            config.database_dir = original


def test_shipped_reaction_spawns_the_two_tags_per_box():
    database, findings = _fire(_staged())
    eq([f for f in findings if getattr(f, "severity", "") in ("FAIL", "ERRR")], [], "the rule over the shipped template fires clean")
    staging.absorb_spawned(database, params={})
    spawned = [r for r in database["signals"].rows if r.get("spawned_by") == "schmersal_sfb_ack"]
    got = [(r["script_type"], r["bit"], r["name_in_tagtable"], r["tagtable"]) for r in spawned]
    eq(got, [("SFR", "I1497.7", "Schmersal Fault Ack Request [ =ES-K1 ]", "SAFETY_SchmersalDiagnosis"),
             ("SFA", "Q1496.0", "Schmersal Fault Ack Pulse [ =ES-K1 ]", "SAFETY_SchmersalDiagnosis"),
             ("SFR", "I1513.7", "Schmersal Fault Ack Request [ =ES-K2 ]", "SAFETY_SchmersalDiagnosis"),
             ("SFA", "Q1522.0", "Schmersal Fault Ack Pulse [ =ES-K2 ]", "SAFETY_SchmersalDiagnosis")],
       "per SFB box: I<base+13>.7 + Q<base+12>.0, the device part from the head's slot; another model and a box "
       "without a Q base spawn nothing")
    ok(all(identity.is_io_signal(r) for r in spawned), "both are I/O tag signals (510 tags them)")
    ok(all(not r.get("profinet_name") for r in spawned), "a spawn never opens a node (no profinet_name)")
    eq({r["profinet_ref"] for r in spawned}, {"n0085-es-k1", "n0086-es-k2"}, "the station name rides along")
    eq(len({r["source_uid"] for r in spawned}), 2, "each pair keeps its head as source_uid")
    return spawned


def test_builder_pairs_request_and_pulse_per_box():
    spawned = test_shipped_reaction_spawns_the_two_tags_per_box()
    t = builders.build_09_schmersal_acknowledge(View(spawned))
    eq(t.findings, [], "every request has its pulse output")
    eq(len(t), 2, "one row per box")
    r = t.rows[0]
    eq((r["tagName:AckRequest"], r["tagName:AckPulse"]),
       ("Schmersal Fault Ack Request [ =ES-K1 ]", "Schmersal Fault Ack Pulse [ =ES-K1 ]"), "the box's own pair")
    eq((r["AckGlobalDB"], r["AckGlobalMember"], r["PulseTime"]), ("ACK_GL", "ACK_GLOB", "T#500ms"),
       "the shipped generation_params: ACK_GL.ACK_GLOB, 500 ms")
    eq({row["TimerInstance"] for row in t.rows}, {"TP_SchmersalAck"}, "ONE shared TP instance for every box")
    ok(not any(c.startswith("instanceOf-") for c in t.columns), "no InstanceDBs.csv row (CreateInstanceDB refuses TP)")
    lone = [s for s in spawned if s["script_type"] == "SFR"][:1]
    t2 = builders.build_09_schmersal_acknowledge(View(lone))
    eq((len(t2), [f.type for f in t2.findings]), (0, ["blk_schmersal_ack_unpaired"]),
       "a request without its pulse output: no network, a WARN")
    eq(len(builders.build_09_schmersal_acknowledge(View([]))), 0, "no Schmersal box: no network, no finding")


def test_missing_params_section_is_a_finding_not_a_crash():
    spawned = test_shipped_reaction_spawns_the_two_tags_per_box()
    saved = config.load_generation_params
    config.load_generation_params = lambda: {"datablocks": {}}
    try:
        t = builders.build_09_schmersal_acknowledge(View(spawned))
    finally:
        config.load_generation_params = saved
    eq(([f.type for f in t.findings], [f.severity for f in t.findings], len(t)),
       (["blk_schmersal_ack_config"], ["FAIL"], 0), "a project copy without schmersal_ack: a located FAIL")


def _row(t, req, pulse, comment):
    t.add(template_type="01", **{"tagName:AckRequest": req, "tagName:AckPulse": pulse},
          AckGlobalDB="ACK_GL", AckGlobalMember="ACK_GLOB", PulseTime="T#500ms", TimerInstance="TP_S",
          NetworkComment=comment)


def _wires(unit):
    out = []
    for w in unit.getElementsByTagName("Wire"):
        out.append(tuple((n.tagName, n.getAttribute("UId"), n.getAttribute("Name")) for n in w.childNodes
                         if n.nodeType == n.ELEMENT_NODE))
    return out


def test_emitter_one_shared_tp_then_one_network_per_box():
    stem, ref = template_scanner.stem_ref_by_name()["09_Schmersal Acknowledge"]
    eq(stem, "TEMPLATE--v1.0--09_Schmersal Acknowledge", "the shipped template is found by the block name")
    t = Table("09_Schmersal Acknowledge")
    _row(t, "REQ A", "PULSE A", "BOX A")
    _row(t, "REQ B", "", "BOX B")                      # incomplete: left out everywhere
    _row(t, "REQ C", "PULSE C", "BOX C")
    out = xml_emit.schmersal_ack_fc(t, ref, "09_Schmersal Acknowledge")
    dom = xml.dom.minidom.parseString(out.encode("utf-8"))
    eq(dom.getElementsByTagName("Name")[0].firstChild.data, "09_Schmersal Acknowledge", "the block name")
    units = dom.getElementsByTagName("SW.Blocks.CompileUnit")
    eq(len(units), 3, "the TP network + one per complete box (B has no pulse output)")
    tp_net = units[0]
    parts = {p.getAttribute("UId"): (p.getAttribute("Name"), p.getAttribute("Version"))
             for p in tp_net.getElementsByTagName("Part")}
    eq(parts, {"23": ("TP", "1.4")}, "the TP alone - no OR of the requests")
    syms = [[c.getAttribute("Name") for c in a.getElementsByTagName("Component")]
            for a in tp_net.getElementsByTagName("Access") if a.getElementsByTagName("Symbol")]
    eq(syms, [["ACK_GL", "ACK_GLOB"]], "the global acknowledge only")
    inst = tp_net.getElementsByTagName("Instance")[0]
    eq((inst.getAttribute("UId"), inst.getElementsByTagName("Component")[0].getAttribute("Name")), ("24", "TP_S"),
       "the shared single instance")
    eq(_wires(tp_net), [(("IdentCon", "21", ""), ("NameCon", "23", "IN")),
                        (("IdentCon", "22", ""), ("NameCon", "23", "PT")),
                        (("NameCon", "23", "Q"), ("OpenCon", "25", "")),
                        (("NameCon", "23", "ET"), ("OpenCon", "26", ""))],
       "the global ack -> TP.IN, PT 500 ms, Q / ET open")
    ok("<ConstantValue>T#500ms</ConstantValue>" in out, "PT = 500 ms")
    box = units[2]
    syms = [[c.getAttribute("Name") for c in a.getElementsByTagName("Component")]
            for a in box.getElementsByTagName("Access")]
    eq(syms, [["TP_S", "Q"], ["REQ C"], ["PULSE C"]], "the TP's Q, the box's request, its pulse output")
    eq(_wires(box), [(("IdentCon", "21", ""), ("NameCon", "24", "in1")),
                     (("IdentCon", "22", ""), ("NameCon", "24", "in2")),
                     (("NameCon", "24", "out"), ("NameCon", "25", "in")),
                     (("IdentCon", "23", ""), ("NameCon", "25", "operand"))],
       "TP.Q AND the request -> the coil on the box's pulse output")


def test_emits_only_the_fc():
    emit = SYSTEM.emitters["schmersal_ack_xml"]
    _stem, ref = template_scanner.stem_ref_by_name()["09_Schmersal Acknowledge"]
    block = {"name": "09_Schmersal Acknowledge", "template_ref": ref}
    with tempfile.TemporaryDirectory() as d:
        stale = os.path.join(d, "09_Schmersal Acknowledge.xml")
        open(stale, "w").close()
        eq(emit(block, Table("09_Schmersal Acknowledge"), {"import_dir": d}), "", "no network: nothing shipped")
        ok(not os.path.exists(stale), "an earlier run's XML is removed")
        t = Table("09_Schmersal Acknowledge")
        _row(t, "R", "P", "X")
        path = emit(block, t, {"import_dir": d})
        ok(path and os.path.exists(path), "a box: the F-FC is written")
        ok(open(path, "rb").read().startswith(b"\xef\xbb\xbf"), "BOM, like a TIA export")
        eq(sorted(os.listdir(d)), ["09_Schmersal Acknowledge.xml"], "the FC only - no TP instance DB XML")
    eq(SYSTEM.builders.emit_kind("09_Schmersal Acknowledge"), "schmersal_ack_xml", "registered as a ready F-FC")


if __name__ == "__main__":
    import sys
    sys.exit(run("schmersal_ack", [
        ("shipped_reaction_spawns_the_two_tags_per_box", test_shipped_reaction_spawns_the_two_tags_per_box),
        ("builder_pairs_request_and_pulse_per_box", test_builder_pairs_request_and_pulse_per_box),
        ("missing_params_section_is_a_finding_not_a_crash", test_missing_params_section_is_a_finding_not_a_crash),
        ("emitter_one_shared_tp_then_one_network_per_box", test_emitter_one_shared_tp_then_one_network_per_box),
        ("emits_only_the_fc", test_emits_only_the_fc),
    ]))
