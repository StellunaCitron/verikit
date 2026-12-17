# Verification Workflow Guidelines

## `dual-mode-gate`

Every change to a verified crate must pass **all four gates**:
1. `cargo vk test` — Native `cargo test` passes all upstream and custom tests.
2. `cargo vk verify` — Full `cargo-verus verify` passes with `0 errors`.
3. `cargo vk audit` — No `assume` or `admit`; all other trust boundaries are justified.
4. `cargo vk stats --diff` and `cargo vk perf --compare baseline.json` — Review coverage and solver cost before recording new baselines.

## `focus-then-full`

During proof development, iterate rapidly on a single module:

```bash
cargo vk focus --module my_module --function my_function
```

Before committing, run `cargo vk check-all` from the crate root. The alias runs the Rust xtask; commit `xtask/Cargo.lock` to pin the toolkit revision.

## `decompose-before-raising-rlimit`

If Z3 approaches rlimit:
1. Isolate bitwise obligations into `assert(...) by (bit_vector)`.
2. Isolate nonlinear integer steps into `assert(...) by (nonlinear_arith)`.
3. Isolate constant-table evaluations into `assert(...) by (compute_only)`.
4. Split large loops/functions with intermediate `assert(...) by { ... }` or focused helper lemmas.

Only raise `--rlimit` after confirming the proof cannot be cleanly decomposed.

## `record-upstream-findings`

Whenever verification exposes an undocumented panic precondition, integer overflow, or unreachable/divergent branch in upstream code, document it in `reports/bugs.json` with exact upstream file and line references.
