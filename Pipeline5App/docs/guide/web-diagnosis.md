# The web diagnosis app

A read-only diagnosis page that the safety CPU's own web server serves at `https://<cpu>/~pl5/`. It shows
e-stops, safety breakers, doors, contactors, encoders, PROFINET nodes, diagnosis cabinets, areas, machine
interfaces and the users' own custom data, live, on desktop, tablet and phone. It never writes to the PLC
and is not a safety function.

## Generating it

- **650 Generate Web Application** (in phase 600, part of Run Pipeline) writes
  `Output/TiaPortalProjectInterface/BuilderData/<PLC>/Web applications/pl5/` (the folder and the page's
  address follow `app.name` in `webui_params.yaml`):
  - the fixed page, the same on every project (`index.html`, `app.js`, `app.css`, `icons.svg`, and
    `mock.js` for the local preview), from
    [Shared/Templates/WebServer/SafetyDiagnosis](src://../Shared/Templates/WebServer/SafetyDiagnosis);
  - `plant.json`, this project's devices, cabinets, areas and the exact variable names the page reads;
  - `webapp.manifest.csv`, the one headered file, which binds every file by its size and SHA-256.
- **660 Open Web Application Folder** opens that folder.
- What the page shows comes from the webui config, not from code: `device_kinds.csv` (one row per kind,
  its marker shape and its field I/O rule), `member_states.csv` (labels, healthy polarity and roles),
  `program_members.csv` (members the CPU's program has but PL5 does not generate, below),
  `webui_params.yaml` (polling, the overview's tabs, the files below) and `webui_notes.csv` (the device
  notes), in the safety system's `config_project/webui/` folder.
- **`program_members.csv`** declares members added to the program in TIA by hand, which PL5's database
  therefore lacks: `kind,db_name,member` gives each device of the kind the member, `{fld}` being its FLD
  (`<struct>.<name>` for a member in a struct). `member_states.csv` then labels them like any member. The
  shipped rows are the per-e-stop not-installed flags, `"99_Commissioning".ESTOPSNotInstalled."Emergency Push
  Button [ <FLD> ]"`, and the two safety breakers' flags in the same struct. The CPU's program must have them,
  or the page lists them under **Configuration problems**. Once PL5 generates such a member, remove its row.
- OP5 uploads the folder to the CPU (Workspace tab). The upload needs no TIA download and leaves the
  F-signature untouched.

## TIA checklist, once per safety CPU

- CPU properties, **Web server**: activate the web server and permit access with **HTTPS only**.
- **User management**, the anonymous user ("Everybody" on firmware V2.9, "Anonymous" from V3.1): tick
  **Read tags** and **Open user-defined web pages** only. The page logs in as this user with its empty
  password, so it carries no secret. On firmware V3.1 or later, also tick **Query diagnostics** for a node's
  diagnostics and the CPU diagnostics view (below). Leave every other right unticked: anyone who can reach the CPU
  holds the anonymous user's rights, with or without the page. Check again after a firmware update. After the FVT
  1518F's update to V3.1 (2026-11-19), its anonymous user also had **Change operating mode** (STOP without a password),
  **Back up PLC**, read files and read watch tables.
- A **deploy user** for OP5's upload, with **Manage user-defined web pages**. Its password is typed at
  each upload and never stored.
- Download the hardware configuration, then check that the collective F-signature is unchanged.
- **PL5_CustomData** (optional, the Custom data view): create a **standard** global DB, not a fail-safe
  one, named `PL5_CustomData`. Keep **Accessible from HMI/OPC UA/Web API** ticked on every member you
  want to see. Build and change it freely in TIA: PL5 never generates or touches it, and the page
  discovers its structure when the view opens (Refresh structure after a download).

## Reading the page

- Green OK, amber Warning, red Alarm. A dashed grey chip is **Unknown**; "Unknown - node failed" means
  the device's PROFINET node is down, so its own state cannot be known.
- A device's own state is drawn as on the map, wherever it is shown: the Devices list's State column and the detail
  panel's header carry the map's icon (interior + ring) and its words, e.g. "NOK, node error" or "OK (field
  input), node not installed". The list's state choice picks by that look (Not OK, NOK, Alarm, Warning, Node
  error, Not installed, Unknown, OK), and the list reads its kind's state members while it is open.
- The polarity of the diagnosis bits (`diag.alarm_bit` / `diag.warning_bit` in `webui_params.yaml`) and of
  each member (`healthy` in `member_states.csv`) is config. The shipped values were confirmed live on the FVT
  1518F; a blank one shows Unknown, the raw value still shown.
- A violet border marks a PROFINET node flagged not installed in the program (`99_Commissioning`), and every
  device on it ("node not installed"). It also marks an e-stop or safety breaker flagged not installed on its own
  (`99_Commissioning.ESTOPSNotInstalled`, "not installed"). The program then simulates those devices' members, so
  the page reads their field I/O instead (the kind's `field` rule) and the detail panel labels their members
  "(simulated)". The flag itself shows its real value. On the overview that border is the icon's violet ring, dotted
  for a device's own flag (below).
- A lost connection greys every state and retries. "No read right" means the anonymous user lacks
  **Read tags** on the CPU.
- **Configuration problems** lists the variables of `plant.json` the CPU does not know: the CPU runs
  another program than the one PL5 generated the page from. Run 650 again and upload.

## The overview

- Every device and PROFINET node is one icon, on the drawing and in the schematic, with a legend above. The icon
  keeps apart what the device is and what diagnosis says:
  - **Interior: what it is.** Green when its `state` member in `member_states.csv` is healthy, red when it is not,
    grey while unknown. For an e-stop that member is `01_Pushbutton` (TRUE = released), for a door `07_DOOR` …
    Door Closed SAFE_STATE, and for a node `PROFINET_NODES_ALARM`. While the device is not installed (bypassed), the
    program simulates that member, so the interior shows its field input instead, by the kind's `field` rule
    (an e-stop's E input TRUE = green).
  - **Ring: what diagnosis says.** It shows one ring, the first that applies:
    - violet, solid: the node is not installed, or the device is on such a node;
    - violet, dotted: the device's own not-installed flag;
    - grey: the device's PROFINET node has failed;
    - red: an alarm channel is active;
    - orange: a warning channel is active.

    No ring means none of these.
- The overview reads the `state` members of its tab's devices every refresh while it is open: 283 more names on
  FVT's Causes tab. The other views do not read them.
- **Only not OK** hides the icons with a green interior and no ring, or only a violet one. The kind summaries count
  the same way: NOK interiors, each ring, unknown, OK.
- One tab per entry of `layout.overview_tabs`. The shipped **Causes** tab shows the e-stops, doors, encoders
  and safety breakers, and only the PROFINET nodes they are wired to (`nodes: wired`); **Other devices** shows
  the rest and every node. A kind no tab names joins the last tab.
- **Filter** under the plant: regular expressions, one per line, matched without case against a device's FLD,
  PROFINET name, IP and description. The drawing and the schematic show only what matches one of them; the filter is kept in
  this browser.
- In the **Devices** lists, the locate button (**Show on layout**) opens the device's tab, zooms the drawing
  onto it and makes it pulse; a device without a position is shown in the schematic.

## Filters and exports

- The **Devices** lists, **Active faults**, both tabs of **CPU diagnostics** and a node's alarms each have a
  **Filter**: one regular expression, matched without case against what the row shows. On a device that means its
  state, FLD, name, IP, description, areas, diagnosis bits and node; on an alarm its time, status, producer, number and
  texts. Examples: `^=ES-00(1|2)`, `wire break|failure`, `n00(29|30)-`. A pattern that does not compile is reported
  under the box and not applied. Each list remembers its filter in this browser.
- **Excel** and **CSV** save what the filter shows: the rows in view, with the live state at that moment. **Custom
  data** saves the cells on screen. The file is named `<project>_<list>_<date>-<time>`.
  - **Excel** (.xlsx): every cell is text, so an FLD's leading `=` is never read as a formula. The header row is
    frozen and has Excel's filter buttons.
  - **CSV**: UTF-8 with a BOM, comma-separated, CRLF line ends, for scripts and tools. Excel opens a CSV with its own
    list separator, which is `;` in an Italian locale, and reads a cell starting with `=` as a formula, so open the
    Excel file in Excel instead.

## CPU diagnostics

- The **CPU** view reads the CPU's own diagnostics, from firmware V3.1 with the anonymous user's **Query diagnostics**
  right:
  - **Active alarms** (`Alarms.Browse`): every active alarm, with its time, status, acknowledgement, producer and
    texts.
  - **Diagnostics buffer** (`DiagnosticBuffer.Browse`): the newest 100 to 3200 entries, as chosen, with their
    short and long texts. The help text shows on hover.
- Both are read when the view opens and on **Refresh**, never polled. A larger buffer read takes longer and holds up
  the page's own reads while it runs.
- Times are this browser's local time. The exports also carry the CPU's UTC time stamp.
- On a CPU without the methods (the FVT 1518F before 2026-11-19, at V2.9.4), the view says what is needed.

## Notes

- A device's detail panel has a **Note**. It is kept in this browser as it is typed.
- The **Notes** view lists every note and downloads them as `webui_notes.csv`. Save it over the project's
  `webui_notes.csv`, run **650** again and upload: the notes then show in every browser. The page itself writes
  nothing to the CPU.

## Node diagnostics from the CPU

- A PROFINET node's detail panel reads the node's diagnostics from the CPU when it opens, and again on
  **Refresh**; it is not polled.
- What it shows depends on the CPU's firmware (the Web API methods it has):
  - **V4.1 or later:** the node's status (good, error, not reachable, maintenance, deactivated), its diagnostic
    texts, its modules with their status, and its active alarms. The node is found by its device name in TIA.
  - **V3.1** (the FVT 1518F since 2026-11-19): the node's active alarms only, matched by its name in the alarm text,
    with the filter and the exports above.
  - **Older:** a note saying what is needed.

## The plant drawing

- A project can give the page a drawing of the plant: `webui_plant.svg`, `.png` or `.jpg` in the project's
  webui config (`config_project/systems/siemens_s7_safety/webui/`). The icon positions are
  `webui_positions.csv` beside it (`kind,fld,x,y`, in the drawing's own units).
- The overview then shows the drawing with one live icon per device. Drag to pan; zoom with the wheel, two
  fingers or the buttons; click an icon for its details. **Schematic** shows the automatic grouping instead.
- **Rotate** turns the drawing a quarter turn clockwise. The icons stay upright, and panning, zooming, Show on layout
  and Edit positions work the same. The turn is kept in this browser for the project, so each screen can keep its
  own. It changes nothing in the positions file.
- **Edit positions** moves icons: drag one, or pick a device under **Not placed** and tap the drawing. **Unplace
  selected** takes an icon off, **Discard changes** goes back. **Download webui_positions.csv** gives the file;
  save it over the project's `webui_positions.csv`, run **650** again and upload the application. The page
  itself changes nothing on the CPU.
- **Post-its** put free text on the drawing, for everyone who opens the page. In **Edit positions**, press **Add post-it**,
  tap the drawing where it goes and type the text (up to 300 characters, line breaks kept) under **Selected post-it**.
  Drag a post-it to move it, tap it to edit it, **Delete post-it** removes it; one left empty is dropped. A post-it
  stays upright and readable at any zoom and turn, under the icons. **Download webui_postits.csv** gives the file
  (`x,y,text`, the post-it's top-left corner in the drawing's units); save it beside `webui_positions.csv` in the
  project's webui config, run **650** again and upload. Until then the post-its are kept in this browser like the moves.
  PL5 ships an empty `webui_postits.csv`; a project that has no copy of its own uses that one.
- Moves not downloaded yet are kept in this browser, like the notes, so a reload or a closed browser keeps them.
  The toolbar counts them ("2 position change(s), 1 post-it change(s) not downloaded"). They are stored as edits over the project's positions,
  so once the project's file holds the same position after 650 and the upload, the edit drops away (the post-its
  likewise, as a whole). **Discard changes** removes them, the post-its' too. A browser that blocks storage keeps them only while the page is open, and asks before
  leaving.
- Phase 650 warns about a position that names no device of the plant, and notes the devices without a position
  (the edit mode lists them).

## Local preview

The page runs against a simulator, without a CPU. In the app folder:

```
python -m http.server 8765 --bind 127.0.0.1
```

Then open `http://127.0.0.1:8765/index.html?mock=1`. A striped banner says SIMULATED DATA on every view.
The simulator works only on a local address; on a CPU `?mock=1` is ignored. Options:

- `&polarity=plant` - the page as the CPU shows it before the polarity is confirmed;
- `&unknown=1` - one variable unknown to the CPU (Configuration problems);
- `&fail=lost` - the link drops from 6 s to 16 s;
- `&fail=rights` - every read refused (No read right);
- `&fw=3.1` / `&fw=2.9` - a CPU with the alarms and the diagnostics buffer only / with no diagnostics methods, for
  the node diagnostics and the CPU view (the default is V4.1).
