# `verikit` Verus Coding Guidelines

These guidelines adapt the battle-tested review conventions of [Asterinas VOSTD](https://github.com/asterinas/vostd/tree/main/docs/coding-guidelines) for reusable general-purpose Rust crates. Reference rules in reviews by their stable kebab-case IDs.

## Proof Engineering (`proof-engineering.md`)

- `tie-panic-permission-to-concrete-conditions` — Rule out panics via explicit preconditions or total error returns rather than unchecked assumptions.
- `centralize-trusted-boundaries` — Place unavoidable `assume_specification` contracts in `verikit-ext` (or a dedicated `external` module) and register every TCB item in `verikit.toml`.
- `complete-external-contracts` — Model preconditions, postconditions, frame conditions, and panic behavior faithfully at every external boundary.
- `canonical-spec-models` — Model stateful data structures with the simplest standard mathematical objects (`Seq<T>`, `Map<K, V>`, `Set<T>`, `int`, `Seq::fold_left`).
- `quantifiers-and-triggers` — Avoid trigger loops; prefer explicit `#[trigger]` annotations and focused quantifier scopes.
- `distinguish-spec-and-exec-indexing` — Use total spec indexing in specifications while preserving runtime bounds checks in executable code.

## Maintainability (`maintainability.md`)

- `preserve-exec-code` — Preserve upstream executable APIs, signatures, and runtime behavior; keep edits minimal and reviewable against `upstream/`.
- `separate-verus-modes` — Keep executable implementations, specifications (`specs/`), and proof lemmas visually distinct; place pure math specs in `specs/` whenever reused across modules.
- `group-imports-by-crate` — Stack verification imports (`vstd::prelude::*`, `verikit_ext::*`, `crate::specs::*`) above inherited upstream imports separated by a blank line.
- `use-returns-for-exact-results` — Use `returns` when a function computes an exact deterministic spec expression.
- `keep-internal-spec-helpers-closed` — Keep representation-dependent helper specs `closed` or private; export only clean `open` behavioral specs needed by callers.
- `defer-auxiliary-proof-functions` — Keep public APIs and primary contracts near the top of a file; place private auxiliary `proof fn` lemmas at the bottom.
- `inline-single-use-proof-helpers` — Keep tiny single-use proof steps inline inside `proof { ... }` blocks instead of polluting module scope.

## Workflow (`workflow.md`)

- `dual-mode-gate` — Both native `cargo test` and full `verikit verify` MUST pass before merging.
- `focus-then-full` — Use `verikit focus --module <mod>` during proof iteration, then always run full `verikit verify` + `verikit audit`.
- `decompose-before-raising-rlimit` — Split complex proofs into focused lemmas (`by (bit_vector)`, `by (nonlinear_arith)`, `by (compute_only)`, `assert(...) by { ... }`) before raising `--rlimit`.
- `record-upstream-findings` — Log any upstream panic/overflow/non-termination bugs exposed by verification in `reports/bugs.json`.
