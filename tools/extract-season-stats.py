"""Extract verified player snapshots for the 2024/2025 workbook format."""
import hashlib
import json
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET
import zipfile

source = Path(sys.argv[1])
season_year = int(sys.argv[2])
assert season_year in (2024, 2025)
output = Path("data/history")
history = json.loads((output / f"{season_year}.json").read_text(encoding="utf-8"))
ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
coaches = {"The Cattery": "Adrian", "Kalamata Pythons": "Chris", "Damos Magpies": "Damo",
           "Spread Eagle": "Dane", "Push Up Kings": "Josh", "Western Warriors": "Mark",
           "Pogers Bombers": "Rick", "Snow Coast": "Troy"}
stat_columns = dict(zip(["k", "hb", "d", "m", "g", "b", "t", "ho", "ff", "fa"], "HIJKLMNOPQ"))
source_info = {"filename": source.name, "sha256": hashlib.sha256(source.read_bytes()).hexdigest()}
sheets = {}
with zipfile.ZipFile(source) as book:
    strings = ["".join(x.itertext()) for x in ET.fromstring(book.read("xl/sharedStrings.xml"))]
    relationships = {x.get("Id"): x.get("Target") for x in ET.fromstring(book.read("xl/_rels/workbook.xml.rels"))}
    for sheet in ET.fromstring(book.read("xl/workbook.xml")).find("m:sheets", ns):
        name = sheet.get("name")
        if not name.startswith(("Round ", "Final ")):
            continue
        target = relationships[sheet.attrib["{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"]]
        target = target.lstrip("/") if target.startswith("/") else "xl/" + target
        cells = {}
        for cell in ET.fromstring(book.read(target)).findall(".//m:sheetData/m:row/m:c", ns):
            value = cell.find("m:v", ns)
            if value is not None and value.text is not None:
                cells[cell.get("r")] = strings[int(value.text)] if cell.get("t") == "s" else value.text
        sheets[name] = cells

def extract_team(sheet_name, name, expected):
    cells = sheets[sheet_name]
    for key, label in {"H1": "K", "I1": "H", "J1": "D", "R1": "Points", "G1": "Selected"}.items():
        assert cells[key] == label, (sheet_name, key)

    def number(address):
        value = cells.get(address)
        if value in (None, "", "#N/A"):
            return None
        try:
            return int(value)
        except ValueError as error:
            raise ValueError(f"{sheet_name}!{address}: {value}") from error

    summary_rows = [row for row in range(3, 11) if cells.get(f"T{row}") == name]
    assert len(summary_rows) == 1, (sheet_name, name, "Missing or duplicate team summary")
    assert number(f"U{summary_rows[0]}") == expected, (sheet_name, name, "Team summary differs from results")
    rows = sorted(int(re.search(r"\d+$", address)[0]) for address, value in cells.items()
                  if re.fullmatch(r"B\d+", address) and value == coaches[name])
    players = []
    for row in rows:
        if cells.get(f"D{row}") not in ("KD", "DEF", "MID", "FOR", "KF", "RUC"):
            continue
        marker = cells.get(f"G{row}", "").strip()
        assert marker in ("X", "I", "Z", ""), (sheet_name, row, marker)
        stats = {key: number(f"{col}{row}") for key, col in stat_columns.items()}
        points, contribution = number(f"R{row}"), number(f"S{row}")
        counted = marker == "X"
        if all(value is not None for value in stats.values()):
            assert stats["d"] == stats["k"] + stats["hb"], (sheet_name, row, "Disposals mismatch")
            calculated = stats["d"] * 3 + stats["m"] * 4 + stats["g"] * 6 + stats["b"] + stats["t"] * 4 + stats["ho"] + stats["ff"] - stats["fa"]
            if points is not None:
                assert calculated == points, (sheet_name, row, "Player points mismatch", calculated, points)
        if counted:
            assert points is not None and all(v is not None for v in stats.values()), (sheet_name, row, "Scoring player has missing stats")
        assert contribution == (points if counted else 0), (sheet_name, row, "Contribution mismatch")
        players.append({"name": cells[f"F{row}"], "position": cells[f"D{row}"], "club": cells[f"E{row}"],
                        "selection_marker": marker, "counts_to_total": counted, "stats": stats,
                        "points": points, "contribution": contribution, "source_row": row})
    assert len(players) == 46 and len({p["name"] for p in players}) == 46, (sheet_name, name, "Roster mismatch")
    assert sum(p["contribution"] for p in players) == expected, (sheet_name, name, "Player total differs from result")
    return {"name": name, "score": expected, "players": players}

matches, exceptions, notes = {}, [], []
final_weeks = {"QF": 1, "EF": 1, "SF1": 2, "SF2": 2, "PF": 3, "GF": 4}
specifications = []
for result in history["regular_results"]:
    rnd, afl, matchup = result["round_number"], result["afl_round"], result["matchup_index"]
    specifications.append((f"round-{rnd}-match-{matchup}", f"Round {rnd}(AFL Rd {afl})", result,
                           {"round_number": rnd, "afl_round": afl, "matchup_index": matchup}))
for result in history["finals_results"]:
    code = result["match_code"]
    week = final_weeks[code]
    specifications.append((f"final-{code}", f"Final {week}(AFL Rd {20 + week})", result,
                           {"round_number": 14 + week, "afl_round": 20 + week, "matchup_index": None, "match_code": code}))
for key, sheet, result, identity in specifications:
    try:
        teams = [extract_team(sheet, result[f"coach_{side}_name"], result[f"coach_{side}_score"]) for side in (1, 2)]
        matches[key] = {"season_year": season_year, **identity, "source": {**source_info, "sheet": sheet}, "teams": teams}
        for team in teams:
            count = sum(player["counts_to_total"] for player in team["players"])
            if count != 18:
                notes.append({"match": key, "team": team["name"], "scoring_players": count,
                              "note": "Original workbook lineup retained; team score reconciles exactly."})
    except (AssertionError, ValueError, KeyError) as error:
        exceptions.append({"match": key, "sheet": sheet, "error": str(error)})

assert len(matches) + len(exceptions) == 62
report = {"source": source_info, "imported_games": len(matches), "expected_games": 62,
          "squad_rows": sum(len(team["players"]) for match in matches.values() for team in match["teams"]),
          "scoring_rows": sum(p["counts_to_total"] for match in matches.values() for team in match["teams"] for p in team["players"]),
          "exceptions": exceptions, "notes": notes}
for filename, payload in [(f"{season_year}-player-stats.json", matches), 
                          (f"{season_year}-player-stats-report.json", report)]:
    (output / filename).write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
manifest_path = output / "player-stats-availability.json"
manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {}
manifest[str(season_year)] = list(matches)
manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
print(json.dumps(report, indent=2))
