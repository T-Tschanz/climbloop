# ClimbLoop: exploring personal performance with limited data

Illustrative fixture; not observed player results.

Input SHA-256: `82a727bcc62db09e9c1383cda3b1cf2ab5678ee6370711c78b3a5db0ddd0bad3`
Python: 3.13.17; standard library only.

## Question and provenance

How can a player compare champion performance without mistaking a short streak for strong evidence? This case study demonstrates an exploratory workflow using the 12 illustrative match records in `lib/demo-data.ts`, projected to seven analysis fields in `demo-matches.json`. It is a fixture analysis, not a sample of real Riot responses or an empirical evaluation of the coach. No account or match identifiers are included.

Reproduce from the repository root with `python analysis/analyze.py`. The script validates schema and types, reports row counts and missingness, then computes descriptive estimates. Results are in the ignored `outputs/analysis` directory. The browser export uses the same input schema; champion/role/patch/date filters in the explorer define the exported cohort.

## Data audit

Rows: 12. Patches: {"26.14": 7, "26.15": 5}.

| Field | Type | Missing |
| --- | --- | ---: |
| playedAt | timezone-aware timestamp | 0 |
| champion | string | 0 |
| role | role category | 0 |
| patch | string | 0 |
| won | boolean | 0 |
| goldDiffAt10 | number or null | 0 |
| deathsBefore10 | nonnegative integer or null | 0 |

## Descriptive results

Observed win rate: 58.3% (7/12).
95% Wilson interval: 32.0% to 80.7%.
Mean gold difference at 10: -31.2g (n=12).
Games with an early death: 50.0% (n=12).

| Champion | Role | Games | Observed | Role baseline | Adjusted | 95% Wilson interval |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| Vi | JUNGLE | 1 | 0.0% | 0.0% | 0.0% | 0.0% to 79.3% |
| Ahri | MID | 4 | 50.0% | 60.0% | 57.1% | 15.0% to 85.0% |
| Orianna | MID | 3 | 66.7% | 60.0% | 61.5% | 20.8% to 93.9% |
| Syndra | MID | 1 | 0.0% | 60.0% | 54.5% | 0.0% to 79.3% |
| Vex | MID | 2 | 100.0% | 60.0% | 66.7% | 34.2% to 100.0% |
| Nautilus | SUPPORT | 1 | 100.0% | 100.0% | 100.0% | 20.7% to 100.0% |

## What the fixture illustrates

The aggregate 7/12 win rate is 58.3%, but its interval spans roughly 32% to 81%. This example supports displaying uncertainty rather than treating the point estimate as a reliable forecast.

Vex's two wins give a raw rate of 100%, yet its interval still extends down to about 34%. The same-role MID baseline is 60%; a 10-game prior shrinks Vex's estimate to 66.7%. That makes the prior's influence visible rather than hiding it behind a confidence badge.

The single-game JUNGLE and SUPPORT groups show another limitation: their empirical role baselines are themselves extreme (0% and 100%). Shrinkage toward such a baseline cannot manufacture broader evidence. The app therefore shows the reference rate, sample count and wide observed-rate interval together. The intervals are for observed rates, not intervals around adjusted estimates.

This fixture has no missing fields. Separate tests exercise missing timelines and lane checkpoints; a real export can have substantially less coverage. Patch and role differences should be explored before comparing champions, while recognizing that each additional filter reduces an already small sample.

## Interpretation and limits

Adjusted rate = (wins + 10 * role baseline) / (games + 10). Role baselines use this input cohort. This is descriptive shrinkage using an empirical reference, not a trained or validated win predictor.

Null gold and early-death values are excluded from their own denominators. No missing evidence is imputed as zero. Wilson intervals assume binomial trials; repeated-player dependence, patch changes and selection can violate that assumption. Subgroups and repeated comparisons can be misleading when small. No hypothesis testing or causal effect is claimed.

The chronological blocks in summary.json are descriptive. No predictive model is fitted and there is no training/test split. A future recommendation backtest must calculate all baselines and transformations from earlier games only. The fixture demonstrates reproducibility, not coaching effectiveness.

## Next evaluation step

Collect a larger, consented history before testing predictive usefulness. Predefine an evaluation metric and chronological holdout strategy, calculate all priors from the training period, and compare against simple historical-rate baselines. Even a successful backtest would not demonstrate that following the advice causes better ranked results.
