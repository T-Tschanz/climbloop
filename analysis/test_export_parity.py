"""Cross-language regression: champion-filtered exports retain reference counts."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from analyze import analyze, load_dataset

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(shutil.which("node") and (ROOT / "node_modules/tsx").exists(),
                     "Cross-language checks require Node and npm ci; the analysis script itself does not")
class ExportParityTests(unittest.TestCase):
    def test_filtered_export_matches_browser_for_each_selection(self):
        javascript = r'''
import fs from 'node:fs';
import { buildAnalysisExport, championComparisons, EMPTY_FILTERS } from './lib/performance-analysis.ts';
const {matches} = JSON.parse(fs.readFileSync('analysis/demo-matches.json','utf8'));
const selections = [{}, {champion:'Ahri',role:'MID',patch:'26.14'},
  {champion:'Ahri',from:'2026-07-23',to:'2026-07-24'},
  {role:'SUPPORT'}, {patch:'26.15'}, {from:'2027-01-01'}];
console.log(JSON.stringify(selections.map(selection => {
  const filters = {...EMPTY_FILTERS,...selection};
  return {payload:buildAnalysisExport(matches,filters,'demo'), expected:championComparisons(matches,filters)};
})));
'''
        cases = json.loads(subprocess.check_output(
            ["node", "--import", "tsx", "--input-type=module", "-e", javascript], cwd=ROOT, text=True))
        for case in cases:
            with self.subTest(filters=case["payload"]["filters"]), tempfile.TemporaryDirectory() as folder:
                path = Path(folder) / "export.json"
                path.write_text(json.dumps(case["payload"]), encoding="utf-8")
                _, rows, baselines = load_dataset(path)
                actual = analyze(rows, baselines)["champions"]
                self.assertEqual(len(actual), len(case["expected"]))
                for expected in case["expected"]:
                    row = next(row for row in actual if row["role"] == expected["role"] and row["champion"] == expected["champion"])
                    self.assertEqual(row["games"], expected["games"])
                    self.assertAlmostEqual(row["adjusted_rate"], expected["adjustedRate"], places=12)
                    self.assertAlmostEqual(row["role_baseline"], expected["baseline"], places=12)
                    for left, right in zip(row["wilson_95"], expected["interval"]):
                        self.assertAlmostEqual(left, right, places=12)

    def test_invalid_reference_metadata_is_rejected(self):
        fixture = json.loads((ROOT / "analysis/demo-matches.json").read_text(encoding="utf-8"))
        fixture.update(schemaVersion=2, filters={key: "" for key in ("champion", "role", "patch", "from", "to")},
                       roleBaselines=[{"role": "MID", "games": 1, "wins": 1}])
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "bad.json"
            path.write_text(json.dumps(fixture), encoding="utf-8")
            with self.assertRaises(ValueError):
                load_dataset(path)
