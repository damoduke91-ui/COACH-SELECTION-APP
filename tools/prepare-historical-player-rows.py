"""Verify cached snapshots against the XLSM and retain workbook player numbers.

Usage: python tools/prepare-historical-player-rows.py workbook.xlsm 2024
Reads only saved Excel values; never executes macros or modifies the workbook.
"""
import hashlib
import json
from pathlib import Path
import sys
import xml.etree.ElementTree as ET
import zipfile


def prepare(workbook, year, root):
    folder = root / "data" / "history"
    matches = json.loads((folder / f"{year}-player-stats.json").read_text())
    checksum = hashlib.sha256(workbook.read_bytes()).hexdigest()
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    sheets = {}
    with zipfile.ZipFile(workbook) as book:
        strings = ["".join(t.text or "" for t in x.findall(".//m:t", ns))
                   for x in ET.fromstring(book.read("xl/sharedStrings.xml"))]
        rels = {x.get("Id"): x.get("Target") for x in ET.fromstring(book.read("xl/_rels/workbook.xml.rels"))}
        needed = {m["source"]["sheet"] for m in matches.values()}
        for sheet in ET.fromstring(book.read("xl/workbook.xml")).find("m:sheets", ns):
            if sheet.get("name") not in needed:
                continue
            target = rels[sheet.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")]
            target = target.lstrip("/") if target.startswith("/") else "xl/" + target
            cells = {}
            for cell in ET.fromstring(book.read(target)).findall(".//m:sheetData/m:row/m:c", ns):
                value = cell.find("m:v", ns)
                if value is not None and value.text is not None:
                    cells[cell.get("r")] = strings[int(value.text)] if cell.get("t") == "s" else value.text
            sheets[sheet.get("name")] = cells
    ids = {"The Cattery": 1, "Kalamata Pythons": 2, "Damos Magpies": 3,
           "Spread Eagle": 4, "Push Up Kings": 5, "Western Warriors": 6,
           "Pogers Bombers": 7, "Snow Coast": 8}
    coaches = dict(zip(ids, ["Adrian", "Chris", "Damo", "Dane", "Josh", "Mark", "Rick", "Troy"]))
    numbers, names, unique, rows = {}, {}, set(), []
    stat_columns = dict(zip(["k", "hb", "d", "m", "g", "b", "t", "ho", "ff", "fa"], "HIJKLMNOPQ"))
    for match in matches.values():
        assert match["season_year"] == year
        assert match["source"]["sha256"] == checksum, "Workbook changed; regenerate and review snapshots first"
        assert match["source"]["filename"] == workbook.name
        cells = sheets[match["source"]["sheet"]]
        for address, label in {"C1": "No.", "F1": "Player Name", "G1": "Selected", "H1": "K", "R1": "Points"}.items():
            assert cells[address] == label
        final = match.get("match_code")
        key = final or f'R{match["round_number"]:02d}-M{match["matchup_index"]}'
        for side, team in enumerate(match["teams"], 1):
            for player in team["players"]:
                r = player["source_row"]
                def number(column):
                    value = cells.get(f"{column}{r}")
                    return None if value in (None, "", "#N/A") else int(value)
                assert cells[f"B{r}"] == coaches[team["name"]]
                for column, field in {"D": "position", "E": "club", "F": "name"}.items():
                    assert cells[f"{column}{r}"] == player[field]
                assert cells.get(f"G{r}", "").strip() == player["selection_marker"]
                for field, column in stat_columns.items():
                    assert number(column) == player["stats"][field], (key, r, field)
                assert number("R") == player["points"] and number("S") == player["contribution"]
                player_number = number("C")
                assert player_number is not None and player_number > 0
                identity = (player["name"], player["club"])
                numbers.setdefault(player_number, set()).add(identity)
                assert names.setdefault(identity, player_number) == player_number, "Player number changes between sheets"
                player_key = f"workbook:{player_number}"
                natural_key = (key, ids[team["name"]], player_key)
                assert natural_key not in unique
                unique.add(natural_key)
                rows.append({
                    "environment": "production", "season_year": year, "match_key": key,
                    "round_number": None if final else match["round_number"],
                    "matchup_index": None if final else match["matchup_index"], "finals_code": final,
                    "afl_round": match["afl_round"], "coach_id": ids[team["name"]], "team_side": side,
                    "player_key": player_key, "player_name": player["name"], "club_code": player["club"],
                    "position": player["position"], "selection_marker": player["selection_marker"] or None,
                    "counts_to_total": player["counts_to_total"], **player["stats"],
                    "points": player["points"], "contribution": player["contribution"],
                    "source_file": workbook.name, "source_sheet": match["source"]["sheet"],
                    "source_row": r, "source_sha256": checksum,
                })
    aliases = {key: sorted(value) for key, value in numbers.items() if len(value) > 1}
    # The 2024 workbook changes this spelling after Round 3. Keep each original
    # name, while retaining its unchanged workbook number and club as identity.
    reviewed_aliases = {140: [("Zac Williams", "CAR"), ("Zachary Williams", "CAR")]} if year == 2024 else {}
    assert aliases == reviewed_aliases, ("Review workbook player number aliases", aliases)
    destination = folder / f"{year}-player-stat-rows.json"
    destination.write_text(json.dumps(rows, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"rows": len(rows), "games": len(matches), "distinct_players": len(numbers),
                      "scoring_rows": sum(r["counts_to_total"] for r in rows), "source_sha256": checksum,
                      "output": str(destination)}))


if __name__ == "__main__":
    prepare(Path(sys.argv[1]), int(sys.argv[2]), Path(__file__).resolve().parents[1])
