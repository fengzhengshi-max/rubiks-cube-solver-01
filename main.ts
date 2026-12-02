// Entry for make.fun rubiks-cube-solver-01-run-20261129.
//
// Reads every instance under $MAKEFUN_INPUT_DIR (default /input): each
// <id>/cube.txt holds a 54-letter facelet string. Writes
// $MAKEFUN_OUTPUT_DIR/<id>/solution.txt (default /output) with a move
// string that solves the cube, as short as the node budget allows.
//
// Deterministic: the search budgets are node counts, never the wall clock,
// so two runs on the same set write the same bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildTables, CubeSolver, fromFacelets, moveName } from './solver.ts';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Search nodes per cube. The whole set has one 60-second wall; at the
// measured throughput (~20M nodes/second) 20M nodes a cube is about 13
// seconds for the set plus table setup, comfortably inside the wall even on
// a slower container. The first solution (about 21 moves) arrives within
// the first few hundred thousand nodes; the rest of the budget buys
// shorter solutions. A 50M budget was measured to gain only ~12k points
// for more than double the time, so 20M is the operating point.
const NODE_BUDGET = 20000000;

const tables = buildTables();
const solver = new CubeSolver(tables);
for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  // Par (scramble length less two) is not in the input files; 14 is the
  // smallest par any instance can have, so stopping at 14 moves is always
  // a perfect score for that instance.
  let moves = solver.solve(cube, 14, NODE_BUDGET);
  if (moves === null) {
    // Extremely unlikely (the first solution arrives within a few hundred
    // thousand nodes), but never ship an empty solution: retry once with
    // the per-call phase-2 cap raised, in case the cap blocked the first
    // solution, and a larger node budget for a deeper phase-1 search.
    solver.p2cap = 200000;
    moves = solver.solve(cube, 14, NODE_BUDGET * 2);
    solver.p2cap = 30000;
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
