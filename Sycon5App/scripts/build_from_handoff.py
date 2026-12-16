"""Build a SYCON.net project from a PL5 handoff folder and verify it by read-back.

Usage:  C:\\Source\\Repos\\_Openn5\\.venv\\Scripts\\python -I Sycon5App\\scripts\\build_from_handoff.py
            --handoff <SyconNetProjectInterface folder> --out <project.spj> [--base <base.spj>] [--resume]
Writes <project>.spj (+ its folder) and <project>.verification.txt beside it. Exit code 0 = every check passed.
"""
import argparse
import os
import signal
import sys
import time

APP = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, APP)
from sycon5 import consumer, SyconDriver  # noqa: E402
from sycon5.readback import describe, read_project  # noqa: E402
from sycon5.session import log  # noqa: E402

p = argparse.ArgumentParser()
p.add_argument("--handoff", required=True)
p.add_argument("--out", required=True)
p.add_argument("--base", default=os.path.join(APP, "spike", "scratch", "AutomateSyconProj_BaseProj.spj"),
               help="a project to launch SYCON.net on before File > New (default: the scratch base project)")
p.add_argument("--resume", action="store_true", help="an interrupted build of this handoff goes on in its saved project")
p.add_argument("--update", action="store_true", help="bring the existing project up to the table: the new stations are added, "
               "the existing ones (by PROFINET name) keep their name and IP and get the table's modules, ports and parameters "
               "where they differ, the project's other nodes are kept")
p.add_argument("--nodes", default=None, help="update only these stations (comma-separated PROFINET names or fnmatch patterns, "
               "e.g. 'n0056-lh01-k2,*-lh0?-k1'): the rest of the table is neither added nor changed")
p.add_argument("--no-reconfigure", action="store_true", help="an update leaves the existing stations whole (OP5's rule): "
               "only the new ones are added")
p.add_argument("--report", default="", help="the verification report path (default: <project>.verification.txt beside it)")
a = p.parse_args()
# the GUI's Stop sends a CTRL_BREAK (sycon5.gui.Runner.stop): a KeyboardInterrupt here, so the `finally` below
# still closes SYCON.net instead of leaving it open with the half-built project
signal.signal(signal.SIGBREAK, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
t0 = time.time()
driver = SyconDriver()
code = 1
try:
    nodes = [n.strip() for n in a.nodes.split(",") if n.strip()] if a.nodes else None
    v, xml, plugged, driver = consumer.build(a.handoff, a.out, a.base, resume=a.resume, driver=driver, update=a.update,
                                             nodes=nodes, reconfigure=not a.no_reconfigure)
    report = v.report() + "\n\n" + describe(read_project(xml))
    rpath = a.report or (a.out[:-4] + ".verification.txt")
    os.makedirs(os.path.dirname(os.path.abspath(rpath)), exist_ok=True)
    with open(rpath, "w", encoding="utf-8") as f:
        f.write(report + "\n")
    print(report)
    log("report:", rpath, "| elapsed %.0f s" % (time.time() - t0))
    code = 0 if v.failed == 0 else 1
finally:
    if driver is not None:
        log("close:", driver.close())
sys.exit(code)
