import json
import math
import unittest

from draft.evaluate import evaluate, metrics
from draft.ingest import ingest
from draft.example import row, corpus, pilot


class EvaluationTests(unittest.TestCase):
    def test_metrics_known_values_and_endpoints(self):
        score = metrics([(0.25, False), (0.75, True)])
        self.assertEqual(score["brier"], 0.0625)
        self.assertAlmostEqual(score["logLoss"], -math.log(0.75))
        self.assertEqual(score["ece10"], 0.25)
        self.assertTrue(math.isfinite(metrics([(0, True), (1, False)])["logLoss"]))

    def test_predictions_use_earlier_completed_matches_only(self):
        cut = row(401)["start"]
        def run(*extra):
            data = ingest(corpus(*pilot(), row(401, won=False), row(402, candidateId="survival"),
                                 row(403, candidateId=None), row(404, patch="fixture-2"), *extra))
            return evaluate(data, cut)
        result = run()
        report = result["patches"]["fixture-1"]
        self.assertEqual(report["eligible"], 3)
        self.assertEqual(report["coverage"], 2 / 3)
        self.assertEqual(report["abstained"], 1)
        self.assertEqual(report["matches"], 2)
        p = (100 + 20 * 100 / 201) / 220  # First held-out game finished before the second.
        self.assertAlmostEqual(report["baseline"]["brier"], (0.5**2 + (1 - p)**2) / 2)
        self.assertLess(report["composition"]["brier"], report["baseline"]["brier"])
        self.assertEqual(len(report["brierDifference95"]), 2)
        self.assertEqual(report["status"], "fixture-only")
        self.assertIsNone(result["patches"]["fixture-2"]["baseline"])
        # Labels that become available at/after the last prediction cannot change either forecast.
        self.assertEqual(result, run(row(3999, start=cut-10, end=row(402)["start"], won=False),
                                     row(4000, start=cut-15, end=row(403)["end"])))
        self.assertNotIn("local-key", json.dumps(result))

    def test_grouped_uncertainty_counts_whole_matches(self):
        other = [row(i, slot=2, championId=77, candidateId=r["candidateId"], won=r["won"],
                     enemies=r["enemies"]) for i, r in enumerate(pilot())]
        data = ingest(corpus(*pilot(), *other, row(401), row(401, slot=2, championId=77)))
        report = evaluate(data, row(401)["start"])["patches"]["fixture-1"]
        self.assertEqual(report["eligible"], 2)
        self.assertEqual(report["matches"], 1)
        self.assertIsNone(report["brierDifference95"])
