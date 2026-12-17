# `verikit` Formal Verification Standard (v1.0)

This document defines the mandatory engineering standard for all `v<crate>` repositories built with `verikit` (`vfnv`, `vpercent-encoding`, `vslab`, and future crates).

---

## 1. Repository Anatomy

Every verified crate repository MUST follow this standard directory layout:

```text
v<crate>/
├── Cargo.toml                 # Declares `[package.metadata.verus] verify = true`, dual-mode `vstd`
├── .cargo/config.toml         # `cargo vk` runs the standalone xtask
├── xtask/                     # Independent Cargo workspace using the verikit Rust library
├── verikit.toml               # Declarative metadata: upstream crate/version, source roots, TCB allowlist, unplanned paths
├── AGENTS.md                  # AI/contributor verification guardrails referencing `verikit/docs/coding-guidelines/`
├── README.md                  # Crate verification scope, proved theorems, TCB summary, reproduction commands
├── .github/workflows/ci.yml   # Reproducible CI running native tests, Verus verify, TCB audit, stats & perf
├── upstream/                  # Unmodified crates.io snapshot (mainline LoC budget & semantic-equivalence baseline)
├── src/                       # Dual-mode verified Rust source (`#[verus_verify]` + `#[verus_spec]`, plus local `verus! {}` spec/lemma blocks)
├── specs/                     # Optional: only for substantial (> ~200 lines) or cross-module shared specifications
├── tests/                     # Upstream unit & integration tests (must pass under native `cargo test`)
└── reports/                   # Generated machine-readable artifacts:
    ├── stats-snapshot.json    # Mainline-normalized `line_count` & API coverage snapshot
    ├── stats-history.json     # Commit-by-commit verification progress series
    ├── perf.json              # `--time-expanded` verified count, wall/SMT time, deterministic `rlimit`
    ├── tcb-audit.json         # Complete scan of `assume`, `admit`, `external_body`, `assume_specification`, `unsafe`
    └── bugs.json              # Upstream defects/spec-gaps uncovered during formal verification
```

---

## 2. Dual-Mode Compatibility Contract

A verified crate MUST act as a trustworthy replacement for its upstream counterpart:

1. **Native Execution (`cargo test`)**:
   - Must compile without Verus (`cfg(not(verus_keep_ghost))`) with **zero runtime overhead**.
   - Must pass **100%** of upstream unit tests, doc tests, and integration tests.
   - Public types, method names, trait implementations, and error variants MUST stay faithful to upstream.
2. **Deductive Verification (`cargo verus verify`)**:
   - Must succeed with **`0 errors`** under full crate verification (partial `--verify-only-module` / `focus` runs are for development iteration only, never a final gate).
   - Must preserve executable semantics; never weaken `ensures`, strengthen `requires` to hide valid inputs, or silently alter runtime behavior just to discharge a proof obligation.
3. **Executable Code Preservation (`preserve-exec-code`)**:
   - Keep `src/` minimally diffed against `upstream/src/` with no unverified upstream refactors, reordering, or extra private executable helper / `#[allow(dead_code)]` shadow functions.
   - Annotate every Verus-forced executable replacement, addition, or deletion with an adjacent `Origin Rust:` comment block containing the original upstream code and concrete reason, and mark literalized constants with `// Original exec: ...`.
   - Preserve existing upstream comments and rustdoc verbatim; see [`docs/coding-guidelines/maintainability.md`](coding-guidelines/maintainability.md#preserve-exec-code) for the full rule set.

---

## 3. Trusted Computing Base (TCB) & Zero-Cheat Policy

`cargo vk check-all` runs native tests, full verification, `cargo vk audit`, `stats --record` and the defect ledger gate when present. The audit covers `src/` and `specs/`:

| Construct | Default Policy | Allowed Conditions |
| --- | --- | --- |
| `assume(...)` | **FORBIDDEN** | Never permitted in verified repositories. |
| `admit()` | **FORBIDDEN** | Never permitted in verified repositories. |
| `#[verifier::external_body]` | **DENY BY DEFAULT** | Always use `#[verifier::external_body]` (not `#[verus_verify(external_body)]`) so `line_count` classifies it under `trusted`. Each `[[tcb.allow]]` entry needs `file`, `kind` and a non-empty `reason`. Use `symbol` to restrict the match to one item. |
| `assume_specification` | **CENTRALIZE ONLY** | Must live in `verikit-ext` (shared crate) or dedicated `src/external.rs` and be listed in `verikit.toml` `[[tcb.allow]]`. |
| `unsafe` | **TRACK & MINIMIZE** | Every remaining `unsafe` block must be explicitly listed in `verikit.toml` with safety invariant proof or TCB reason. |

Any unlisted occurrence causes `cargo vk audit` (and CI) to exit non-zero.

---

## 4. Mainline-Normalized Coverage Metrics (`cargo vk stats`)

To prevent artificially inflating verified line counts by refactoring or expanding code:

1. **Mainline Budget**: Strip inline test-only `#[cfg(test)]` items (including compound `all`/`any` predicates) on temporary copies without altering source files, then run Verus `line_count --json --no-external-by-default` on every file under `upstream/src/` to obtain each file's canonical executable LoC budget (`budget = exec + trusted`).
2. **Verified Classification**: Run Verus `line_count --json` on the same test-stripped temporary copy of `src/` to classify every line into `verified_exec`, `trusted`, `spec`, `proof`, and `rust_mode`.
3. **Budget Clamping**: For each file matched to `upstream/src/`, clamp `(verified_exec, trusted)` proportionally so `verified_exec + trusted <= budget`, matching VOSTD's `normalize_coverage` formula.
4. **Spec/Proof Accounting**: Count `specs/` plus inline `spec`/`proof` lines into `spec_all` and `proof_all`, reporting `proof_to_exec_ratio = (spec_all + proof_all) / max(1, verified_exec)`.
5. **API Coverage**: Match public executable functions by file, name and multiplicity against `upstream/src/`. Count only local functions inside `verus!` or marked `#[verus_spec]` / `#[verus_verify]` (including `#[verus_verify] impl` blocks), excluding external/trusted items and `[stats] unplanned` files. Never add upstream-absent private executable helper functions or `#[allow(dead_code)]` shadow functions to ease proofs or inflate coverage.

---

## 5. Deterministic SMT Performance Tracking (`cargo vk perf`)

Every full verification run passes `--time-expanded` and records:
- `verified` and `errors` counts
- `rlimit` (deterministic Z3 resource count — primary regression metric!)
- `smt_run_ms` and `wall_ms` (informational, subject to host jitter)
- Top modules ranked by `rlimit`

PRs compare `rlimit` against baseline via `cargo vk perf --compare baseline.json`. Warm cache hits preserve the last measured report.

---

## 6. Upstream Defect Ledger (`cargo vk bugs`)

When formal verification uncovers real bugs, undocumented panic preconditions, or subtle semantic traps in the upstream crate, record them in `reports/bugs.json` with:
- `id`, `crate`, `upstream_version`, `location`, `status` (`confirmed` / `reported` / `fixed` / `design-gap`), `severity`, `summary`, and `witness`.
