# Maintainability Guidelines

## `preserve-exec-code`

Keep executable Rust code as close as possible to `upstream/` so semantic audits and upstream version upgrades remain mechanical:
- **No unverified upstream refactors or extra exec helpers**: Do not change public struct/enum/trait signatures, reorder constants/methods/modules, alter caller-facing API shapes or conversion directions, or refactor upstream runtime logic merely to ease a proof. Never introduce extra private executable helper functions or `#[allow(dead_code)]` shadow functions absent from `upstream/` (use `proof fn` lemmas and inline `proof! { ... }` blocks instead).
- **Prefer specifying the called API before rewriting**: Check `vstd` and `verikit-ext` / `src/external.rs` before replacing an executable call. Rewrite executable code (for example, replacing iterator combinators such as `bytes.iter()` or `chunks_exact` with an equivalent indexed `while` loop) only when Verus cannot verify or specify the original form; preserve edge-case behavior and verify equivalence via `cargo test`.
- **Mark Verus-forced exec edits with `Origin Rust:`**: For every executable replacement, addition, or deletion required by Verus, retain a concise adjacent `Origin Rust:` comment block showing the original upstream code and the concrete reason for the change:
  ```rust
  /* Origin Rust: Verus does not support slice iterator combinators in exec loops.
  for &b in bytes { ... }
  */
  ```
  Do not add `Origin Rust:` markers for adding specs, proofs, ghost/tracked state, Verus attributes, or temporarily wrapping unchanged out-of-scope code in plain `/* ... */`.
- **Mark literalized constants with `// Original exec:`**: When a constant referenced in specs derives from constructs specs cannot inspect, literalize it and keep an adjacent `// Original exec: <original definition>` comment documenting the equivalence.
- **Preserve upstream comments and rustdoc verbatim**: Keep existing upstream comments and rustdoc unchanged (including wording, units, and references); do not silently edit upstream prose during verification. Add comments on executable code only to state a verified property, a caller-facing trust boundary, or a required `Origin Rust:` / `// Original exec:` marker.

## `separate-verus-modes`

Align with VOSTD's attribute-mode verification style so executable Rust stays `rustfmt`-friendly with minimal upstream diff:
- Annotate executable types, `impl` blocks, constants, and functions with `#[verus_verify]` + `#[verus_spec(...)]`, using `proof! { ... }`, `proof_decl! { ... }`, and loop `#[verus_spec(invariant ..., decreases ...)]` instead of wrapping executable code in `verus! { ... }`.
- Keep small, local mathematical models (< ~200 lines) in `verus! { ... }` blocks beside their implementation (public model near the type; private auxiliary `proof fn lemma_*` deferred to a trailing `verus! { ... }` block at the bottom of the file). Create a separate `specs/` file only for substantial (> ~200 lines) or cross-module shared models.
- Never introduce unused upstream-absent executable functions (`#[allow(dead_code)]`) solely to mirror specs or inflate coverage.

## `group-imports-by-crate`

Place Verus imports at the top of the file above inherited upstream imports, separated by a blank line:

```rust
#[cfg(verus_keep_ghost)]
use vstd::prelude::*;

use core::hash::Hasher;
```

## `use-returns-for-exact-results`

When a function's postcondition states an exact deterministic value, prefer `returns <expr>` over `ensures |ret| ret == <expr>`.

## `keep-internal-spec-helpers-closed`

Export only the abstract behavioral model (`pub open spec fn`) that external callers reason about. Keep representation-specific helpers private or `closed` to prevent solver context pollution.

## `defer-auxiliary-proof-functions`

Put public types, traits, and executable methods first. Group private `proof fn lemma_*` helpers in a trailing section at the bottom of the module or in a sibling `proofs` submodule.

## `inline-single-use-proof-helpers`

If a proof hint is only needed at one call site, prove it inside an inline `proof { ... }` or `assert(...) by { ... }` block rather than adding a top-level lemma.
