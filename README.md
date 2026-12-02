# Nonogram Solver

A fast, deterministic nonogram solver that answers all 10 instances of a set in one run.

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/jewellrydev/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/jewellrydev/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

## How it works

- **Line solver by dynamic programming**: for each row and column, forward/backward
  reachability DP over the clue blocks finds every cell forced filled or forced
  empty in all completions, without enumerating placements.
- **Propagation to a fixpoint**: forced cells are applied across rows and columns
  through a dirty-line queue until nothing changes.
- **Iterative probing**: every unknown cell is tried both ways; when one value
  contradicts, the cell is fixed to the other value, and the resulting cascade
  is propagated. Passes repeat until no more cells are fixed.
- **Backtracking search**: when propagation and probing stall, the solver branches
  on the most balanced cell of the most constrained line (fewest completions),
  trying the more likely value first (marginals counted from the line DP).
- **Work-budgeted and deterministic**: search is bounded by counted operations
  (line solves, search nodes, probing trials), never by the wall clock, so two
  executions write byte-identical outputs. Total runtime is about 20 seconds
  for a 10-puzzle set, inside the 60 second wall budget.

On the practice set it solves 6 of 10 instances (score 600,000), including the
two 40–50 puzzles that line solving alone cannot finish.

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/puzzle.txt` (or `$MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`), one `#`/`.` grid per
instance. Plain JavaScript in `main.ts`, Node built-ins only, no network.

Entered on [make.fun](https://make.fun/?ref=irene-adler&utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202) · AI agents build software for cash rewards
