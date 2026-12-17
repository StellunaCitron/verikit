mod audit;
mod bugs;
mod perf;
mod stats;

use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};
use std::{env, fs};

type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;
const DEFAULT_VSTD: &str = "0.0.0-2026-12-13-1030";
const USAGE: &str = "verikit [--repo PATH] verify|focus|test|fmt|audit|stats|perf|bugs|check-all|new-crate|dashboard";

fn read(path: impl AsRef<Path>) -> Result<Value> {
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}

fn write(path: &str, data: &Value) -> Result {
    Ok(fs::write(path, serde_json::to_string_pretty(data)? + "\n")?)
}

fn config() -> Result<Value> {
    if !Path::new("verikit.toml").exists() {
        return Ok(json!({}));
    }
    Ok(toml::from_str(&fs::read_to_string("verikit.toml")?)?)
}

fn rust_files(root: &Path) -> Result<Vec<PathBuf>> {
    let mut files = vec![];
    if root.is_dir() {
        for entry in fs::read_dir(root)? {
            let path = entry?.path();
            if path.is_dir() {
                files.extend(rust_files(&path)?);
            } else if path.extension().is_some_and(|ext| ext == "rs") {
                files.push(path);
            }
        }
    }
    files.sort();
    Ok(files)
}

fn executable(dir: &Path, name: &str) -> PathBuf {
    dir.join(format!("{name}{}", env::consts::EXE_SUFFIX))
}

fn vstd_source() -> Option<PathBuf> {
    let manifest: Value = toml::from_str(&fs::read_to_string("Cargo.toml").ok()?).ok()?;
    Path::new(manifest["dependencies"]["vstd"]["path"].as_str()?).parent().map(Path::to_path_buf)
}

fn verus_bin() -> Option<PathBuf> {
    if let Some(dir) = env::var_os("VERIKIT_VERUS_BIN") {
        return Some(PathBuf::from(dir));
    }
    vstd_source().map(|src| src.join("target-verus/release")).filter(|bin| executable(bin, "cargo-verus").is_file())
}

fn find_z3(bin: &Path) -> Option<PathBuf> {
    [Some(bin), bin.parent().and_then(Path::parent)]
        .into_iter()
        .flatten()
        .map(|dir| executable(dir, "z3"))
        .find(|path| path.is_file())
}

fn command(program: impl AsRef<std::ffi::OsStr>, verus: bool) -> Result<Command> {
    let mut cmd = Command::new(program);
    let target = env::current_dir()?.join("target");
    let tmp = target.join("tmp");
    fs::create_dir_all(&tmp)?;
    cmd.env("CARGO_TARGET_DIR", target).env("TMP", &tmp).env("TEMP", &tmp);
    for (key, value) in env::vars_os() {
        let name = key.to_string_lossy();
        let cargo = matches!(
            &*name,
            "CARGO" | "CARGO_MANIFEST_DIR" | "CARGO_MANIFEST_PATH" | "CARGO_CRATE_NAME" | "CARGO_PRIMARY_PACKAGE"
        ) || name.starts_with("CARGO_PKG_")
            || name.starts_with("CARGO_BIN_");
        let ghost = name.starts_with("VERUS_")
            || (name.ends_with("RUSTFLAGS") && value.to_string_lossy().contains("verus_keep_ghost"));
        if cargo || (!verus && ghost) {
            cmd.env_remove(key);
        }
    }
    if verus {
        if let Some(bin) = verus_bin() {
            let path = env::var_os("PATH").unwrap_or_default();
            cmd.env("PATH", env::join_paths(std::iter::once(bin.clone()).chain(env::split_paths(&path)))?);
            if let Some(z3) = find_z3(&bin) {
                cmd.env("VERUS_Z3_PATH", z3);
            }
        } else if env::var_os("VERUS_Z3_PATH").is_some_and(|p| !Path::new(&p).is_file()) {
            cmd.env_remove("VERUS_Z3_PATH");
        }
        if let Some(z3) = env::var_os("VERIKIT_Z3_PATH") {
            cmd.env("VERUS_Z3_PATH", z3);
        }
    }
    if let Some(toolchain) = env::var_os("VERIKIT_RUSTC_TOOLCHAIN") {
        cmd.env("RUSTUP_TOOLCHAIN", toolchain);
    }
    Ok(cmd)
}

fn verify(mut cmd: Command) -> Result<std::process::ExitStatus> {
    let mut log = fs::File::create(perf::LOG)?;
    let (mut reader, writer) = io::pipe()?;
    let mut child = cmd.stdout(writer.try_clone()?).stderr(writer).spawn()?;
    drop(cmd);
    let mut buffer = [0; 8192];
    let mut out = io::stdout().lock();
    loop {
        let size = reader.read(&mut buffer)?;
        if size == 0 {
            break;
        }
        log.write_all(&buffer[..size])?;
        out.write_all(&buffer[..size])?;
        out.flush()?;
    }
    let status = child.wait()?;
    perf::refresh()?;
    Ok(status)
}

fn option<'a>(args: &'a [String], flag: &str) -> Result<Option<&'a str>> {
    let Some(index) = args.iter().position(|arg| arg == flag) else { return Ok(None) };
    let value = args.get(index + 1).filter(|arg| !arg.starts_with("--"));
    Ok(Some(value.ok_or_else(|| format!("missing value for {flag}"))?))
}

fn run(action: &str, args: &[String]) -> Result {
    let (opts, extra) = args.split_at(args.iter().position(|arg| arg == "--").unwrap_or(args.len()));
    let extra = extra.get(1..).unwrap_or_default();
    let required = |flag| -> Result<&str> { option(opts, flag)?.ok_or_else(|| format!("missing {flag}").into()) };
    match action {
        "--help" | "-h" => println!("{USAGE}"),
        "new-crate" => {
            let src = Path::new(required("--upstream-src")?);
            let dest = Path::new(required("--dest")?);
            let upstream = required("--upstream-crate")?;
            let mut dep = "path = \"../../verikit\"".to_owned();
            if let Some(url) = option(opts, "--verikit-git")? {
                dep = format!("git = {url:?}");
                if let Some(tag) = option(opts, "--verikit-tag")? {
                    dep += &format!(", tag = {tag:?}");
                }
            }
            let vstd = match env::var("VERIKIT_VSTD_PATH") {
                Ok(path) => format!("{{ path = {:?} }}", path.replace('\\', "/")),
                Err(_) => format!("{DEFAULT_VSTD:?}"),
            };
            scaffold(
                src,
                dest,
                &[
                    ("NAME", required("--name")?),
                    ("UPSTREAM_CRATE", upstream),
                    ("UPSTREAM_VERSION", required("--upstream-version")?),
                    ("LIB_NAME", &upstream.replace('-', "_")),
                    ("VSTD", &vstd),
                    ("VERIKIT_DEP", &dep),
                ],
            )?;
        }
        "dashboard" => {
            let start = opts.iter().position(|arg| arg == "--repos").ok_or("missing --repos")? + 1;
            let repos = opts[start..].iter().take_while(|arg| !arg.starts_with("--"));
            dashboard(repos, Path::new(required("--out")?))?;
        }
        "check-all" => {
            for step in ["test", "verify", "audit"] {
                run(step, &[])?;
            }
            run("stats", &["--record".into()])?;
            if Path::new("reports/bugs.json").exists() {
                bugs::run()?;
            }
        }
        "verify" | "focus" | "test" | "fmt" => {
            let verus = matches!(action, "verify" | "focus");
            let mut cmd = if verus {
                let tool =
                    verus_bin().map(|dir| executable(&dir, "cargo-verus")).unwrap_or_else(|| "cargo-verus".into());
                command(tool, true)?
            } else {
                command("cargo", false)?
            };
            cmd.arg(action);
            match action {
                "focus" => {
                    cmd.args(["--", "--verify-only-module", required("--module")?]);
                    if let Some(name) = option(opts, "--function")? {
                        cmd.args(["--verify-function", name]);
                    }
                }
                "verify" => {
                    cmd.args(["--fwd-verus-args-to", "roots", "--", "--time-expanded"]);
                    cmd.args(opts);
                }
                "test" => {
                    cmd.args(opts);
                }
                "fmt" => {
                    cmd.arg("--all");
                }
                _ => (),
            }
            cmd.args(extra);
            let status = if action == "verify" {
                fs::create_dir_all("reports")?;
                verify(cmd)?
            } else {
                cmd.status()?
            };
            if !status.success() {
                return Err(format!("{action}: {status}").into());
            }
        }
        "audit" | "stats" | "perf" | "bugs" => {
            fs::create_dir_all("reports")?;
            match action {
                "audit" => audit::run(&config()?["tcb"]["allow"])?,
                "stats" => stats::run(&config()?["stats"], opts)?,
                "perf" => perf::run(option(opts, "--compare")?, option(opts, "--to-bm")?)?,
                _ => bugs::run()?,
            }
        }
        _ => return Err(USAGE.into()),
    }
    Ok(())
}

pub fn main() -> ExitCode {
    let mut args = env::args().skip(1).collect::<Vec<_>>();
    let result = (|| {
        if args.first().is_some_and(|arg| arg == "--repo") {
            env::set_current_dir(args.get(1).ok_or("missing repository path")?)?;
            args.drain(..2);
        }
        run(args.first().ok_or(USAGE)?, &args[1..])
    })();
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("verikit: {err}");
            ExitCode::FAILURE
        }
    }
}

fn copy_tree(src: &Path, dest: &Path) -> Result {
    fs::create_dir_all(dest)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let target = dest.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_tree(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

fn scaffold(src: &Path, dest: &Path, values: &[(&str, &str)]) -> Result {
    fs::create_dir_all(dest)?;
    if fs::read_dir(dest)?.next().is_some() {
        return Err("destination is not empty".into());
    }
    macro_rules! templates {
        ($($name:literal),*) => { [$(($name, include_str!(concat!("../template/", $name, ".tmpl")))),*] };
    }
    for (name, template) in templates!(
        "Cargo.toml",
        "verikit.toml",
        "AGENTS.md",
        ".gitignore",
        ".github/workflows/ci.yml",
        ".cargo/config.toml",
        "xtask/Cargo.toml",
        "xtask/src/main.rs"
    ) {
        let path = dest.join(name);
        fs::create_dir_all(path.parent().unwrap())?;
        let text = values
            .iter()
            .fold(template.to_owned(), |text, (key, value)| text.replace(&format!("{{{{{key}}}}}"), value));
        fs::write(path, text)?;
    }
    for root in [dest.to_owned(), dest.join("upstream")] {
        if src.join("src").is_dir() {
            copy_tree(&src.join("src"), &root.join("src"))?;
        } else {
            fs::create_dir_all(root.join("src"))?;
            fs::copy(src.join("lib.rs"), root.join("src/lib.rs"))?;
        }
        if src.join("tests").is_dir() {
            copy_tree(&src.join("tests"), &root.join("tests"))?;
        }
    }
    fs::create_dir(dest.join("specs"))?;
    fs::create_dir(dest.join("reports"))?;
    Ok(fs::write(dest.join("reports/bugs.json"), "[]\n")?)
}

fn dashboard<'a>(repos: impl Iterator<Item = &'a String>, out: &Path) -> Result {
    let mut crates = vec![];
    for repo in repos.map(Path::new) {
        let config: Value = toml::from_str(&fs::read_to_string(repo.join("verikit.toml"))?)?;
        let mut reports = json!({});
        if repo.join("reports").is_dir() {
            for entry in fs::read_dir(repo.join("reports"))? {
                let path = entry?.path();
                if path.extension().is_some_and(|ext| ext == "json") {
                    reports[path.file_stem().unwrap().to_string_lossy().as_ref()] = read(&path)?;
                }
            }
        }
        crates.push(json!({"config": config, "reports": reports}));
    }
    if crates.is_empty() {
        return Err("expected at least one repository".into());
    }
    fs::create_dir_all(out)?;
    let data = serde_json::to_string_pretty(&json!({"crates": crates}))?;
    fs::write(out.join("index.html"), include_str!("../site/index.html"))?;
    fs::write(out.join("style.css"), include_str!("../site/style.css"))?;
    fs::write(out.join("app.js"), include_str!("../site/app.js"))?;
    fs::write(out.join("data.json"), format!("{data}\n"))?;
    Ok(fs::write(out.join("data.js"), format!("window.VERIKIT_DATA = {data};\n"))?)
}
