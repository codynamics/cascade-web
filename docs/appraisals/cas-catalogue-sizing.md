# Catalogue sizing — TMDB discover total_results (CAS-354, CAS-522)

Measured 2026-12-24 by `scripts/catalogue_sizing.py`, run in CI (`.github/workflows/daily.yml`) where the TMDB key exists.

## Current scope (pipeline-identical: with_release_type=2|3, region=AU, 2023-12-25..2026-12-24, sort_by=popularity.desc)

- total_results: 2025
- total_pages: 102

## Widened scope, unbounded (everything watchable in AU across all of film history: watch_region=AU, with_watch_monetization_types=flatrate|free|ads|rent|buy, no release_type restriction, no date bound)

- total_results: 20001
- total_pages: 1001

## Widened scope, 3yr-bounded (same AU-watchable query as above, but bounded to the same 2023-12-25..2026-12-24 window as current-scope — extra non-cinema-release titles within the 3 years we already cover)

- total_results: 17485
- total_pages: 875

## Quality-gated pool (AU-watchable, watch_region=AU, with_watch_monetization_types=flatrate|free|ads|rent|buy, sort_by=popularity.desc — CAS-548)

| # | Window | vote_average.gte | vote_count.gte | total_results | total_pages |
| --- | --- | --- | --- | --- | --- |
| 1 | in-window (2023-12-25..2026-12-24) | 5.9 | 0 | 9475 | 474 |
| 2 | in-window (2023-12-25..2026-12-24) | 5.9 | 50 | 5266 | 264 |
| 3 | in-window (2023-12-25..2026-12-24) | 5.9 | 250 | 3570 | 179 |
| 4 | pre-window (release_date.lte=2023-12-24, no lower bound) | 5.9 | 50 | 15177 | 759 |

