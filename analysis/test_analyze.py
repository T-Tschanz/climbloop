import json
from pathlib import Path
import tempfile
import unittest
from analyze import analyze, load_dataset, summarize, wilson


class AnalysisTests(unittest.TestCase):
    def row(self, **changes):
        return {"playedAt": "2026-07-20T12:00:00Z", "champion": "Ahri", "role": "MID",
                "patch": "26.14", "won": True, "goldDiffAt10": 100, "deathsBefore10": 0, **changes}

    def test_missing_evidence_uses_available_denominators(self):
        result = summarize([self.row(), self.row(won=False, goldDiffAt10=None, deathsBefore10=None)])
        self.assertEqual(result["win_rate"], .5)
        self.assertEqual(result["gold_games"], 1)
        self.assertEqual(result["mean_gold_at_10"], 100)
        self.assertEqual(result["timing_games"], 1)
        self.assertEqual(result["early_death_rate"], 0)
        self.assertIsNone(summarize([])["win_rate"])
        self.assertIsNone(summarize([self.row(deathsBefore10=None)])["early_death_rate"])

    def test_intervals_stay_uncertain_at_extremes(self):
        self.assertIsNone(wilson(0, 0))
        self.assertAlmostEqual(wilson(0, 1)[1], .7934506856)
        self.assertAlmostEqual(wilson(1, 1)[0], .2065493144)

    def test_role_baseline(self):
        rows = [self.row(won=False), self.row(champion="Vex"), self.row(role="SUPPORT", champion="Lux")]
        result = analyze(rows)
        ahri = next(row for row in result["champions"] if row["champion"] == "Ahri")
        self.assertEqual(ahri["role_baseline"], .5)
        self.assertAlmostEqual(ahri["adjusted_rate"], 5 / 11)

    def test_fixture_and_validation(self):
        source, rows, _ = load_dataset(Path(__file__).with_name("demo-matches.json"))
        self.assertEqual(source, "demo")
        self.assertEqual(len(rows), 12)
        self.assertTrue(all(set(row) == {"playedAt", "champion", "role", "patch", "won", "goldDiffAt10", "deathsBefore10"} for row in rows))
        for bad in (self.row(won="false"), self.row(goldDiffAt10=float("nan")), self.row(deathsBefore10=-1), self.row(playedAt="2026-07-20")):
            with tempfile.TemporaryDirectory() as folder:
                path = Path(folder) / "bad.json"
                path.write_text(json.dumps({"schemaVersion": 1, "source": "demo", "matches": [bad]}), encoding="utf-8")
                with self.assertRaises(ValueError):
                    load_dataset(path)


if __name__ == "__main__":
    unittest.main()
