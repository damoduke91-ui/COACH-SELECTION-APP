"""Extract the first historical game; do not run macros or recalculate Excel."""
import hashlib
import json
from pathlib import Path
import sys
import xml.etree.ElementTree as ET
import zipfile

source = Path(sys.argv[1])
destination = Path(sys.argv[2])
sheet_name = "Round 1(AFL Rd 1)"
ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
with zipfile.ZipFile(source) as book:
    strings = ["".join(x.itertext()) for x in ET.fromstring(book.read("xl/sharedStrings.xml"))]
    relationships = {x.attrib["Id"]: x.attrib["Target"] for x in ET.fromstring(book.read("xl/_rels/workbook.xml.rels"))}
    sheet = next(s for s in ET.fromstring(book.read("xl/workbook.xml")).find("m:sheets", ns) if s.get("name") == sheet_name)
    target = relationships[sheet.attrib["{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"]]
    target = target.lstrip("/") if target.startswith("/") else "xl/" + target
    cells = {}
    for cell in ET.fromstring(book.read(target)).findall(".//m:sheetData/m:row/m:c", ns):
        value = cell.find("m:v", ns)
        if value is not None and value.text is not None:
            cells[cell.attrib["r"]] = strings[int(value.text)] if cell.get("t") == "s" else value.text

def number(address):
    value = cells.get(address)
    if value in (None, "", "#N/A"):
        return None
    return int(value)  # Reject other errors or unexpected values.

stat_columns = dict(zip(["k", "hb", "d", "m", "g", "b", "t", "ho", "ff", "fa"], "HIJKLMNOPQ"))
for key, label in {"H1": "K", "I1": "H", "J1": "D", "R1": "Points", "G1": "Selected"}.items():
    assert cells[key] == label
teams = []
for name, coach, start, end, total_cell, name_cell in [
    ("Kalamata Pythons", "Chris", 49, 94, "U3", "T3"),
    ("Damos Magpies", "Damo", 96, 141, "U4", "T4"),
]:
    assert cells[name_cell] == name
    players = []
    for row in range(start, end + 1):
        assert cells[f"B{row}"] == coach
        marker = cells.get(f"G{row}", "")
        assert marker in ("X", "I", "")
        stats = {key: number(f"{col}{row}") for key, col in stat_columns.items()}
        points = number(f"R{row}")
        contribution = number(f"S{row}")
        if all(value is not None for value in stats.values()):
            assert stats["d"] == stats["k"] + stats["hb"]
            calculated = stats["d"] * 3 + stats["m"] * 4 + stats["g"] * 6 + stats["b"] + stats["t"] * 4 + stats["ho"] + stats["ff"] - stats["fa"]
            if points is not None:
                assert calculated == points, (row, calculated, points)
        if marker == "X":
            assert points is not None and all(v is not None for v in stats.values())
        assert contribution == (points if marker == "X" else 0)
        players.append({"name": cells[f"F{row}"], "position": cells[f"D{row}"], "club": cells[f"E{row}"],
                        "selection_marker": marker, "counts_to_total": marker == "X", "stats": stats,
                        "points": points, "contribution": contribution, "source_row": row})
    assert len({p["name"] for p in players}) == len(players)
    assert sum(p["counts_to_total"] for p in players) == 18
    total = number(total_cell)
    assert sum(p["contribution"] for p in players) == total
    teams.append({"name": name, "score": total, "players": players})

history = json.loads(Path("data/history/2025.json").read_text(encoding="utf-8"))
result = next(r for r in history["regular_results"] if r["round_number"] == 1 and r["matchup_index"] == 1)
for i, team in enumerate(teams, 1):
    assert team["name"] == result[f"coach_{i}_name"]
    assert team["score"] == result[f"coach_{i}_score"]
payload = {"season_year": 2025, "round_number": 1, "afl_round": 1, "matchup_index": 1,
           "source": {"filename": source.name, "sheet": sheet_name,
                      "sha256": hashlib.sha256(source.read_bytes()).hexdigest()}, "teams": teams}
destination.parent.mkdir(parents=True, exist_ok=True)
destination.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
print("Verified 92 squad rows, 36 scoring players, and both match totals: 1568 / 1896.")
