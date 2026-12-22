# Landing Shadow

**GRID tells you where utility was cast. Landing Shadow shows where it probably landed — and whether your clear route survives it.**

Category 1 (VALORANT Tactical Scouting / Utility Placement) prototype for the
Cloud9 × JetBrains "Sky's The Limit" 2026 hackathon.

**Live demo:** https://cakraegg.github.io/landing-shadow/

## Run it

Zero dependencies. Serve the folder (ES modules need http, not file://):

```bash
cd landing-shadow
python3 -m http.server 8000
# open http://localhost:8000
```

Tests:

```bash
node --test logic.test.js
```

## How it works

- The GRID feed records *that* an ability was used; the official ability
  supplement adds the caster's 3D position, aim direction, and velocity at
  the cast moment, joinable on `grid_event_id`, with map/round/agent/side in
  the feed's full state.
- **Landing locations are not provided by any feed.** Landing Shadow models
  each ability class with an explicit throw/placement prior (range + cone
  half-angle, stretched by aim pitch) and renders a probability cone with
  visible uncertainty — never a claimed exact landing point.
- Casts are aggregated into anonymized clusters (class + spatial bin). The
  coach picks a cluster, sees its landing shadow, draws a clear route, and
  gets a 0–100 risk score with a factor breakdown: route exposure inside
  the cone, closest approach to the inferred landing centre, and evidence
  count behind the cluster.

## Data & license

Match data comes from the official starter repository
`cloud9esports/stl-hackathon-2026-grid-starter` (GRID event feeds + ability
supplements), which is **proprietary hackathon data**: usable only to build,
test, demonstrate, submit, and have judged a hackathon project; no
redistribution, no commercial use, never commit the data files to a project
repository.

This demo therefore bundles **no raw GRID records** — no player names, team
names, timestamps, or map assets. `data.js` contains only aggregated,
anonymized cast-cluster statistics (48 clusters representing 733 casts,
derived from 2,905 classified casts across 5 sampled series, 4,001 casts
in total) as a small excerpt to demonstrate the project. The full build
should aggregate across more series and load GRID data from the official
starter repository rather than bundling it. These aggregated statistics are
included solely as the small excerpt reasonably necessary to demonstrate
the project (Section 4(b) of the data license in the
[starter repository](https://github.com/cloud9esports/stl-hackathon-2026-grid-starter));
cluster means over spatial bins cannot reconstruct any individual cast,
player, or match record.

The map is an original schematic, not a recreation of any game map. No
Riot, Cloud9, or JetBrains logos or assets are used. VALORANT is a
trademark of Riot Games, Inc. Match data is provided by GRID. This project
is not affiliated with or endorsed by Riot Games, Cloud9, or JetBrains.

## Status / honesty box

- Prototype MVP: five sampled series aggregated; class priors are hand-set
  starting points, not fitted throw models yet.
- No ground-truth landing data exists to claim accuracy against; validation
  path is cluster consistency plus fitting per-ability models to GRID
  damage events.
- JetBrains tool pass still to come (participant code pending); no claim of
  JetBrains usage is made yet.
- Public repository and GitHub Pages demo are live; Devpost project page,
  demo video, and final submission are still to come.

## License

MIT — see [LICENSE](LICENSE). The MIT license covers this project's code
only; the underlying GRID match data remains proprietary hackathon data
under its own terms (see Data & license above).
