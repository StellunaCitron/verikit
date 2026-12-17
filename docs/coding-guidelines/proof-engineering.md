# Proof Engineering Guidelines

## `tie-panic-permission-to-concrete-conditions`

Do not suppress panics with `assume(false)` or unreachable hacks. Either prove panics are unreachable from concrete type/method invariants, or expose explicit `requires` clauses documenting the exact upstream panic boundary (and record undocumented upstream panics in `reports/bugs.json`).

## `centralize-trusted-boundaries`

Never scatter `#[verifier::external_body]` or `assume_specification` next to business logic. Place reusable `core`/`alloc`/`std` contracts in `verikit-ext/src/external/` and declare every crate-local trusted boundary in `verikit.toml` under `[[tcb.allow]]`.

## `complete-external-contracts`

Every trusted specification must faithfully state:
1. Preconditions required for memory safety and absence of panic.
2. Exact return value / postcondition needed by callers.
3. Frame conditions on mutated references.

## `canonical-spec-models`

Prefer standard `vstd` mathematical types over ad-hoc mirrors:
- Byte streams & slices: `Seq<u8>`
- Ordered accumulation / hashing / encoding: recursive `spec fn` or `Seq::fold_left`
- Key-value containers (`Slab`, maps): `Map<usize, T>` with ghost invariant predicates (`wf(&self)`)
- Bitsets (`AsciiSet`): `Set<u8>` or `spec fn contains(b: u8) -> bool`

## `quantifiers-and-triggers`

Keep `forall` / `exists` formulas small and explicitly triggered. Avoid chaining arithmetic inside trigger expressions; introduce small named helper `spec fn` predicates as clean triggers.

## `distinguish-spec-and-exec-indexing`

Use `s[i]` on `Seq` in specs, while retaining explicit bounds checks (`i < slice.len()`) and overflow-safe arithmetic in executable code.
