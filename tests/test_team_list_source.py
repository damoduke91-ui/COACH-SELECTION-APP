"""Exercise the team-list importer with no network access or database writes."""
import sys
from pathlib import Path
from unittest import TestCase, main
from unittest.mock import patch, MagicMock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import sync_weekly_team_lists as sync


class ImportTest(TestCase):
    def test_source_season_and_round(self):
        for year, week in [(2026, 1), (2027, 2), (2027, 1)]:
            workbook = MagicMock()
            workbook.sheetnames = ["Summary", "Players_Flat"]
            summary = [("source_url", f"https://example.org/CD_R{year}014{week:02d}")]
            players = [("player_name", "team", "section", "line_group", "raw_position")]
            players.extend((f"Player {i}", "Sydney" if i < 26 else "Geelong", "", "", "INT")
                           for i in range(52))
            workbook.__getitem__.side_effect = lambda key: MagicMock(
                iter_rows=MagicMock(return_value=iter(summary if key == "Summary" else players)))
            with patch.object(sync, "load_workbook", return_value=workbook):
                y, r, rows = sync.read_workbook(Path("sample.xlsx"))
            self.assertEqual((y, r, len(rows)), (year, week, 52))
            client = sync.SupabaseRest("https://example.org", "mock")
            with patch.object(client, "request", side_effect=[
                [{"season_year": 2027, "current_afl_round": 1}], [{"status": "active"}]
            ]) as request:
                if (year, week) != (2027, 1):
                    with self.assertRaisesRegex(RuntimeError, "No changes made"):
                        client.controlled_season("production", y, r)
                else:
                    self.assertEqual(client.controlled_season("production", y, r), 2027)
                self.assertTrue(all(c.args[1] == "GET" for c in request.call_args_list))


if __name__ == "__main__":
    main()