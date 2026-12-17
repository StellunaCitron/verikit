# verikit

`verikit` is a pure-Rust library and CLI for standalone Verus crates. Run the same checks from a repository's `cargo vk` alias or with `verikit --repo ../vfnv check-all`. The toolkit embeds its templates and dashboard; a Git dependency needs no adjacent checkout.

## Build and scaffold

```sh
cargo test --offline
cargo install --path .
verikit new-crate --name vfnv --upstream-crate fnv --upstream-version 1.0.7 \
  --upstream-src ../fnv --dest ../vfnv
```

Use an empty destination. The generator copies sources and tests into the working tree and `upstream/`. Set `VERIKIT_VSTD_PATH` before generation to select the `vstd` directory. Check the generated `Cargo.toml` for upstream features, dependencies and a `vstd` path available on your CI runner.

By default `xtask/Cargo.toml` uses `path = "../../verikit"`. For GitHub, add `--verikit-git https://github.com/OWNER/verikit.git` and optionally `--verikit-tag TAG`. Commit `xtask/Cargo.lock` to pin the revision. The generated `.cargo/config.toml` runs `cargo run --manifest-path xtask/Cargo.toml --`; the xtask and the verified crate have independent workspaces.

## Run from a verified crate

```sh
cargo vk test -- --all-features
cargo vk fmt
cargo vk focus --module specs --function my_lemma
cargo vk verify -- --rlimit 10
cargo vk audit
cargo vk stats --diff
cargo vk perf --compare baseline.json --to-bm reports/benchmarks.json
cargo vk bugs
cargo vk check-all
```

`check-all` runs native tests, full verification, the trust audit, `stats --record`, then `bugs` if the ledger exists. Verification streams to `reports/last-verify.log` and updates `reports/perf.json` only on activity or first use. `stats --diff` needs a previous history entry. See the [verification standard](docs/VERIFICATION_STANDARD.md) for report definitions and the [workflow](docs/coding-guidelines/workflow.md) for review gates.

## Tool discovery and environment variables

Every tool path can be overridden explicitly via environment variables:

- `VERIKIT_VERUS_BIN`: directory containing `cargo-verus`, `verus`, and `line_count`. If unset, `verikit` checks `<vstd.path>/../target-verus/release` from `Cargo.toml`, then falls back to `PATH`.
- `VERIKIT_Z3_PATH`: explicit path to the `z3` binary. If unset, `verikit` checks `VERIKIT_VERUS_BIN` (and its parent Verus source directory), then falls back to `VERUS_Z3_PATH` / `PATH`.
- `VERIKIT_RUSTC_TOOLCHAIN`: explicit `RUSTUP_TOOLCHAIN` override (otherwise respects the active `rustup` default or repository `rust-toolchain.toml`). Native `test` and `fmt` always strip Verus flags and `VERUS_*` variables.
- `VERIKIT_LINE_COUNT`: explicit `line_count` binary (otherwise checks `verikit.toml` `[stats] line_count`, then `VERIKIT_VERUS_BIN` / discovered Verus directory, then `PATH`).
- `VERIKIT_VSTD_PATH`: optional local `vstd` path used by `new-crate` (if unset, generates a standard crates.io `vstd` dependency).

## Dashboard

```sh
verikit dashboard --repos ../vfnv ../vpercent-encoding ../vslab --out reports/dashboard
```

Open `reports/dashboard/index.html` locally or publish the directory as a static site. `site/` contains the embedded UI, `template/` the scaffold, and `verikit-ext/` remains an independent crate for shared specifications.
