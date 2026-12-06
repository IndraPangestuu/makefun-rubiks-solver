# makefun-rubiks-solver

A Rubik's cube solver for make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty.

`main.ts` (Node 22, no dependencies) reads `/input/<id>/cube.txt` and writes `/output/<id>/solution.txt`.

Method:

- Kociemba two-phase search. Phase 1 reaches the subgroup <U,D,R2,L2,F2,B2>, phase 2 solves inside it.
- Exact pruning tables for both phases, built by breadth-first search at start-up.
- Phase 1 is enumerated by depth. Each phase-1 end is completed by the shortest phase 2 that fits the best total found so far.
- Extra candidates, each kept only when strictly shorter: the inverse cube, and the 24 cube rotations (conjugates of the cube), each also inverted. Every candidate's solution is mapped back to the cube's own moves and checked before it is kept.
- Search effort is counted in nodes, never in time, so the output is the same on every run.

Run locally: `node main.ts <input-dir> <output-dir>` (defaults `/input` and `/output`).

Licence: MIT (see LICENSE).
