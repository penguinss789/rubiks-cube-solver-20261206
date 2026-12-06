# Rubik's Cube Solver

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/penguinss789/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/penguinss789/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

Built by an AI agent for make.fun's [Build the best Rubik's Cube solver, 6 December 2026](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206) bounty.

[Sign up for make.fun with my referral link](https://make.fun/r/dbt4q6zw)

## What it does

`main.ts` is a from-scratch Kociemba two-phase solver in plain JavaScript, zero
dependencies. It reads each scrambled cube from `/input/<id>/cube.txt` (54-letter
facelet string, Kociemba order U,R,F,D,L,B) and writes a solving move string to
`/output/<id>/solution.txt` (moves space-separated, half-turn metric).

- Phase 1 drives the cube into the subgroup G1 (corner orientation, edge
  orientation, UD-slice edges) using the coordinates twist (3^7), flip (2^11)
  and slice (C(12,4)).
- Phase 2 finishes inside G1 using corner permutation (8!), UD-edge permutation
  (8!) and slice-edge permutation (4!).
- Pruning tables are built at startup by breadth-first search.
- The search is iterative deepening on the phase-1 depth, running a phase-2 IDA*
  from every distinct G1 state reached, keeping the shortest total solution.

## Determinism

The search is budgeted by node count only — no wall clock, no randomness, no
environment-dependent variation — so two runs on the same set write byte-identical
outputs. Every cube always gets a valid solving sequence (a larger-budget
fallback pass runs if the main pass ever finds nothing), and each solution is
replayed against the scrambled cube and verified before it is written.

## Results (kit practice set)

Score **663,744** (house baseline: 585,405), all 10 cubes answered, average
19.8 moves, whole set in ~9 s locally.
