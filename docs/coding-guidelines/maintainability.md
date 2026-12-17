# Maintainability Guidelines

## `preserve-exec-code`

Keep executable Rust code as close as possible to `upstream/` so semantic audits and upstream version upgrades remain mechanical:
- Do not change public struct/enum/trait signatures.
- Where Verus requires replacing iterator combinators (`bytes.iter()`, `chunks_exact`), rewrite to an equivalent indexed `while` loop without changing edge-case behavior, and verify equivalence via `cargo test`.

## `separate-verus-modes`

Separate concerns cleanly:
- `specs/`: pure `spec fn` definitions, mathematical laws, and abstract refinement models.
- `src/`: executable code annotated with contracts (`requires`/`ensures`/`returns`) and compact inline `proof { ... }` blocks.
- Keep `#[cfg(verus_keep_ghost)]` cleanly scoped so native `cargo test` builds without warnings.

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
