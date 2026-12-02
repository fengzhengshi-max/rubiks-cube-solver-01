# Rubik's Cube solver — make.fun rubiks-cube-solver-01-run-20261129

A Kociemba two-phase solver with an improvement search, written from scratch
in TypeScript (Node 22, no dependencies).

- `main.ts` — entry: reads `$MAKEFUN_INPUT_DIR/<id>/cube.txt`, writes
  `$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` for every instance.
- `solver.ts` — the solver: a cubie cube model derived from 3D facelet
  geometry, Kociemba coordinates (twist, flip, slice, corner/edge
  permutations), move and pruning tables computed at startup by BFS
  (including the combined slice×twist, slice×flip, corner×slice and
  edge×slice tables), and a two-phase IDA* search that keeps tightening
  its length limit while the per-cube node budget lasts.

Scoring: an instance earns 200 + 800·min(1, par/moves)², par being the
scramble length less two (14–16), so shorter solutions score strictly more
and there is nothing to gain below par. The search is deterministic: all
budgets are node counts, never the wall clock, so two runs write identical
bytes.

## Local verification (practice set)

```
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
MAKEFUN_OUTPUT_DIR=out MAKEFUN_REFERENCE_DIR=<kit>/practice/reference \
  MAKEFUN_SCORES_DIR=scores node <kit>/program/scorer/score.ts
```

Practice-set score: **658,015** (house baseline two-phase 1.0.0: 564,967).
Mean solution length 19.7 moves; every instance solved; two runs
byte-identical; runtime ~12 s of the 60 s wall.

## License

MIT. See LICENSE.
