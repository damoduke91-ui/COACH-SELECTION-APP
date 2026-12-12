"""Extract the verified 2024/2025 eight-team workbook format without running macros."""
import collections
import hashlib
import json
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET
import zipfile

source = Path(sys.argv[1])
destination = Path(sys.argv[2])
season_year = int(sys.argv[3])
assert season_year in (2024, 2025)
ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
with zipfile.ZipFile(source) as book:
    strings = ["".join(x.itertext()) for x in ET.fromstring(book.read("xl/sharedStrings.xml"))]
    relationships = {x.attrib["Id"]: x.attrib["Target"] for x in ET.fromstring(book.read("xl/_rels/workbook.xml.rels"))}
    sheets = {}
    for sheet in ET.fromstring(book.read("xl/workbook.xml")).find("m:sheets", ns):
        target = relationships[sheet.attrib["{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"]]
        target = target.lstrip("/") if target.startswith("/") else "xl/" + target
        cells = {}
        for cell in ET.fromstring(book.read(target)).findall(".//m:sheetData/m:row/m:c", ns):
            value = cell.find("m:v", ns)
            if value is not None and value.text is not None:
                cells[cell.attrib["r"]] = strings[int(value.text)] if cell.get("t") == "s" else value.text
        sheets[sheet.attrib["name"]] = cells

fixture = sheets["Fixture & Results"]
results = []
for round_number in range(1, 15):
    header_row = 6 + ((round_number - 1) // 2) * 6
    home, hs, away, aws = ("B", "C", "E", "F") if round_number % 2 else ("H", "I", "K", "L")
    heading = fixture[f"{home}{header_row}"]
    parsed = re.fullmatch(r"Round (\d+) \(AFL (?:Rd )?(\d+)\)", heading)
    assert parsed and int(parsed[1]) == round_number, heading
    afl_round = int(parsed[2])
    assert f"Round {round_number}(AFL Rd {afl_round})" in sheets, heading
    round_teams = []
    for match in range(1, 5):
        row = header_row + match
        item = {"round_number": round_number, "afl_round": afl_round, "matchup_index": match,
                "coach_1_name": fixture[f"{home}{row}"], "coach_1_score": int(fixture[f"{hs}{row}"]),
                "coach_2_name": fixture[f"{away}{row}"], "coach_2_score": int(fixture[f"{aws}{row}"])}
        assert item["coach_1_score"] > 0 and item["coach_2_score"] > 0
        results.append(item)
        round_teams.extend([item["coach_1_name"], item["coach_2_name"]])
    assert len(set(round_teams)) == 8

totals = collections.defaultdict(lambda: [0, 0, 0, 0, 0, 0])
for result in results:
    for side, other in [(1, 2), (2, 1)]:
        score, against = result[f"coach_{side}_score"], result[f"coach_{other}_score"]
        total = totals[result[f"coach_{side}_name"]]
        for i, value in enumerate([1, int(score > against), int(score < against), int(score == against), score, against]):
            total[i] += value
ladder = []
for row in range(5, 13):
    cells = sheets["Ladder"]
    name = cells[f"C{row}"]
    expected = [int(cells[f"{col}{row}"]) for col in "DEFGHI"]
    assert totals[name] == expected, (name, totals[name], expected)
    assert int(cells[f"K{row}"]) == expected[1] * 4 + expected[3] * 2
    ladder.append(dict(zip(["team", "played", "wins", "losses", "draws", "pointsFor", "pointsAgainst", "ladderPoints"],
                           [name, *expected, int(cells[f"K{row}"])])))

cells = sheets["Finals"]
finals = []
for code, home, hs, away, aws in [
    ("QF", "C9", "D9", "C10", "D10"), ("EF", "C13", "D13", "C14", "D14"),
    ("SF1", "G7", "H7", "G8", "H8"), ("SF2", "G12", "H12", "G13", "H13"),
    ("PF", "K9", "L9", "K10", "L10"), ("GF", "O9", "P9", "O10", "P10"),
]:
    finals.append({"match_code": code, "coach_1_name": cells[home], "coach_1_score": int(cells[hs]),
                   "coach_2_name": cells[away], "coach_2_score": int(cells[aws])})
    assert finals[-1]["coach_1_score"] != finals[-1]["coach_2_score"]

payload = {"season_year": season_year, "premier_name": cells["B18"],
           "source": {"filename": source.name, "sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
                      "sheets": ["Fixture & Results", "Ladder", "Finals"],
                      "note": "Saved Excel values; main competition only. Unused reserves template excluded."},
           "regular_results": results, "finals_results": finals, "ladder": ladder}
destination.parent.mkdir(parents=True, exist_ok=True)
destination.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
print(f"Validated {len(results)} matches, {len(finals)} finals and all 8 ladder records; wrote {destination}")
