// The exports' Excel workbook (user 2026-11-19), with no library: one sheet of text cells (inline strings, so
// nothing is ever read as a formula or a number), the header row bold, frozen and with an autofilter, the columns
// sized to their texts; the parts stored uncompressed in a zip. The schemas.openxmlformats.org names are the
// format's identifiers, never fetched.
(function (SD) {
  "use strict";
  var NS = "http://schemas.openxmlformats.org/", MAIN = NS + "spreadsheetml/2006/main", REL = NS + "officeDocument/2006/relationships";
  var XML = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>", CRC = [];
  for (var n = 0; n < 256; n += 1) {
    var c = n;
    for (var k = 0; k < 8; k += 1) { c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; }
    CRC[n] = c >>> 0;
  }
  function crc32(bytes) {
    var c = -1;
    for (var i = 0; i < bytes.length; i += 1) { c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8); }
    return (c ^ -1) >>> 0;
  }
  // XML text: the five entities, and the control characters XML 1.0 forbids dropped
  function esc(s) {
    return String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "").replace(/[&<>"]/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[ch];
    });
  }
  function col(i) {
    var s = "";
    for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) { s = String.fromCharCode(65 + (i - 1) % 26) + s; }
    return s;
  }
  function u16(v) { return [v & 255, (v >>> 8) & 255]; }
  function u32(v) { return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]; }
  // [[name, text]] -> the zip's bytes: stored entries, UTF-8 names, dated 1980-01-01
  function zip(files) {
    var enc = new TextEncoder(), parts = [], central = [], offset = 0, size = 0;
    files.forEach(function (f) {
      var name = enc.encode(f[0]), data = enc.encode(f[1]);
      var common = [].concat(u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc32(data)), u32(data.length), u32(data.length),
        u16(name.length), u16(0));
      var local = new Uint8Array([].concat(u32(0x04034b50), common));
      var head = new Uint8Array([].concat(u32(0x02014b50), u16(20), common, u16(0), u16(0), u16(0), u32(0), u32(offset)));
      parts.push(local, name, data);
      central.push(head, name);
      offset += local.length + name.length + data.length;
      size += head.length + name.length;
    });
    parts = parts.concat(central, [new Uint8Array([].concat(u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length),
      u32(size), u32(offset), u16(0)))]);
    var out = new Uint8Array(offset + size + 22), at = 0;
    parts.forEach(function (p) { out.set(p, at); at += p.length; });
    return out;
  }

  // title, head [text], rows [[text]] -> the .xlsx bytes
  SD.xlsx = function (title, head, rows) {
    var sheet = String(title).replace(/[\[\]:*?\/\\']/g, " ").slice(0, 31).trim() || "Export";
    var width = head.map(function (h, i) {
      return Math.min(80, 2 + rows.reduce(function (w, r) { return Math.max(w, String(r[i]).length); }, Math.max(8, String(h).length)));
    });
    function row(cells, r, style) {
      return "<row r=\"" + r + "\">" + cells.map(function (v, i) {
        return "<c r=\"" + col(i) + r + "\" t=\"inlineStr\"" + style + "><is><t xml:space=\"preserve\">" + esc(v) + "</t></is></c>";
      }).join("") + "</row>";
    }
    var range = "A1:" + col(Math.max(0, head.length - 1)) + (rows.length + 1);
    return zip([
      ["[Content_Types].xml", XML + "<Types xmlns=\"" + NS + "package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/"
        + "vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/"
        + "workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/><Override PartName=\"/xl/"
        + "worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/><Override "
        + "PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/></Types>"],
      ["_rels/.rels", XML + "<Relationships xmlns=\"" + NS + "package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"" + REL
        + "/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>"],
      ["xl/workbook.xml", XML + "<workbook xmlns=\"" + MAIN + "\" xmlns:r=\"" + REL + "\"><sheets><sheet name=\"" + esc(sheet)
        + "\" sheetId=\"1\" r:id=\"rId1\"/></sheets><definedNames><definedName name=\"_xlnm._FilterDatabase\" localSheetId=\"0\" hidden=\"1\">'"
        + esc(sheet) + "'!" + range.replace(/([A-Z]+)(\d+)/g, "$$$1$$$2") + "</definedName></definedNames></workbook>"],
      ["xl/_rels/workbook.xml.rels", XML + "<Relationships xmlns=\"" + NS + "package/2006/relationships\"><Relationship Id=\"rId1\" Type=\""
        + REL + "/worksheet\" Target=\"worksheets/sheet1.xml\"/><Relationship Id=\"rId2\" Type=\"" + REL + "/styles\" Target=\"styles.xml\"/>"
        + "</Relationships>"],
      ["xl/styles.xml", XML + "<styleSheet xmlns=\"" + MAIN + "\"><fonts count=\"2\"><font><sz val=\"11\"/><name val=\"Calibri\"/></font><font>"
        + "<b/><sz val=\"11\"/><name val=\"Calibri\"/></font></fonts><fills count=\"2\"><fill><patternFill patternType=\"none\"/></fill><fill>"
        + "<patternFill patternType=\"gray125\"/></fill></fills><borders count=\"1\"><border><left/><right/><top/><bottom/><diagonal/></border>"
        + "</borders><cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs><cellXfs count=\"2\">"
        + "<xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/><xf numFmtId=\"0\" fontId=\"1\" fillId=\"0\" borderId=\"0\" "
        + "xfId=\"0\" applyFont=\"1\"/></cellXfs><cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles>"
        + "</styleSheet>"],
      ["xl/worksheets/sheet1.xml", XML + "<worksheet xmlns=\"" + MAIN + "\"><sheetViews><sheetView workbookViewId=\"0\"><pane ySplit=\"1\" "
        + "topLeftCell=\"A2\" activePane=\"bottomLeft\" state=\"frozen\"/></sheetView></sheetViews><cols>" + width.map(function (w, i) {
          return "<col min=\"" + (i + 1) + "\" max=\"" + (i + 1) + "\" width=\"" + w + "\" customWidth=\"1\"/>";
        }).join("") + "</cols><sheetData>" + row(head, 1, " s=\"1\"") + rows.map(function (r, i) { return row(r, i + 2, ""); }).join("")
        + "</sheetData><autoFilter ref=\"" + range + "\"/></worksheet>"]
    ]);
  };
})(SD);
