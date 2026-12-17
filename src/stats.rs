use super::*;
use std::collections::{BTreeMap, BTreeSet};
use std::time::{SystemTime, UNIX_EPOCH};

const HISTORY: &str = "reports/stats-history.json";
const KINDS: [&str; 4] = ["trusted", "exec", "spec", "proof"];
type Counts = BTreeMap<String, [u64; 5]>;

#[derive(Deserialize)]
struct Lines {
    kinds: Vec<(Vec<String>, String)>,
    files: BTreeMap<String, BTreeMap<String, u64>>,
}

fn call(text: &str) -> Option<(&str, &str)> {
    let (name, args) = text.trim().strip_suffix(')')?.split_once('(')?;
    Some((name.trim(), args.trim()))
}

fn test_only(predicate: &str) -> bool {
    let Some((name, args)) = call(predicate) else {
        return predicate.trim() == "test";
    };
    let mut depth = 0;
    let mut children = args.split_terminator(|ch| {
        match ch {
            '(' => depth += 1,
            ')' => depth -= 1,
            ',' => return depth == 0,
            _ => (),
        }
        false
    });
    match name {
        "all" => children.any(test_only),
        "any" => !args.is_empty() && children.all(test_only),
        _ => false,
    }
}

fn is_test_attr(attr: &str) -> bool {
    match call(attr) {
        Some(("cfg", predicate)) => test_only(predicate),
        Some((name, _)) => name == "test" || name.ends_with("::test"),
        None => {
            let name = attr.trim();
            name == "test" || name.ends_with("::test")
        }
    }
}

fn attr_body(code: &str, inner: bool) -> Option<(&str, &str)> {
    let mut rest = code.strip_prefix('#')?.trim_start();
    if inner {
        rest = rest.strip_prefix('!')?.trim_start();
    }
    let body = rest.strip_prefix('[')?;
    let mut depth = 1;
    for (pos, ch) in body.char_indices() {
        match ch {
            '[' => depth += 1,
            ']' => depth -= 1,
            _ => continue,
        }
        if depth == 0 {
            return Some((&body[..pos], &body[pos + 1..]));
        }
    }
    None
}

fn outer_attr(code: &str) -> Option<(&str, &str)> {
    attr_body(code, false)
}

fn is_test_only_file(code: &str) -> bool {
    let mut tail = code;
    while let Some(pos) = tail.find('#') {
        let attr = &tail[pos..];
        if let Some((body, rest)) = attr_body(attr, true) {
            if matches!(call(body), Some(("cfg", predicate)) if test_only(predicate)) {
                return true;
            }
            tail = rest;
        } else {
            tail = &attr[1..];
        }
    }
    false
}

fn skip_vis(code: &str) -> &str {
    let mut head = code.trim_start();
    if let Some(rest) = head.strip_prefix("pub").filter(|rest| !rest.starts_with(audit::word)) {
        head = rest.trim_start();
        if let Some(end) = head.strip_prefix('(').and_then(|inner| inner.find(')')) {
            head = head[end + 2..].trim_start();
        }
    }
    head
}

fn semi_only(code: &str) -> bool {
    let mut words = skip_vis(code).split(|ch: char| !audit::word(ch)).filter(|word| !word.is_empty());
    match (words.next().unwrap_or(""), words.next().unwrap_or("")) {
        ("static" | "type" | "use", _) => true,
        ("const", next) => !matches!(next, "fn" | "unsafe"),
        _ => false,
    }
}

fn external_mod_name(item: &str) -> Option<&str> {
    let rest = skip_vis(item).strip_prefix("mod")?.strip_prefix(char::is_whitespace)?.trim_start();
    let end = rest.find(|ch: char| !audit::word(ch)).unwrap_or(rest.len());
    let name = &rest[..end];
    (!name.is_empty() && rest[end..].trim_start().starts_with(';')).then_some(name)
}

fn path_attr(raw_attr: &str) -> Option<String> {
    let (lhs, rhs) = raw_attr.split_once('=')?;
    if lhs.trim() != "path" {
        return None;
    }
    let val = rhs.trim();
    val.strip_prefix('"')?.strip_suffix('"').map(str::to_owned)
}

fn normalize_rel(path: &Path) -> String {
    let mut parts = vec![];
    for comp in path.components() {
        match comp {
            std::path::Component::Normal(part) => parts.push(part.to_string_lossy().into_owned()),
            std::path::Component::ParentDir => {
                parts.pop();
            }
            _ => (),
        }
    }
    parts.join("/")
}

struct Stripped {
    text: String,
    skip_file: bool,
    external_mods: Vec<(Option<String>, String)>,
}

fn after_item(code: &str) -> Result<&str> {
    let require_semi = semi_only(code);
    let mut depth = 0;
    for (pos, ch) in code.char_indices() {
        let rest = &code[pos + ch.len_utf8()..];
        match ch {
            '(' | '[' | '{' => depth += 1,
            '}' if depth == 1 && !require_semi => return Ok(rest.trim_start().strip_prefix(';').unwrap_or(rest)),
            ')' | ']' | '}' => depth -= 1,
            ';' if depth == 0 => return Ok(rest),
            _ => (),
        }
    }
    Err("unterminated test-only item".into())
}

fn strip_tests(text: &str) -> Result<Stripped> {
    let code = audit::strip(text)?;
    if is_test_only_file(&code) {
        return Ok(Stripped { text: String::new(), skip_file: true, external_mods: vec![] });
    }
    let mut output = text.as_bytes().to_vec();
    let mut external_mods = vec![];
    let mut tail = code.as_str();
    while let Some(pos) = tail.find('#') {
        let group = &tail[pos..];
        let Some((body, mut rest)) = outer_attr(group) else {
            tail = &group[1..];
            continue;
        };
        let raw = |slice: &str| {
            let start = slice.as_ptr() as usize - code.as_ptr() as usize;
            &text[start..start + slice.len()]
        };
        let mut strip_item = is_test_attr(body);
        let mut mod_path = path_attr(raw(body));
        while let Some((next_body, next_rest)) = outer_attr(rest.trim_start()) {
            rest = next_rest;
            strip_item |= is_test_attr(next_body);
            if mod_path.is_none() {
                mod_path = path_attr(raw(next_body));
            }
        }
        tail = if strip_item {
            let end = after_item(rest)?;
            let item = &rest[..rest.len() - end.len()];
            if let Some(name) = external_mod_name(item) {
                external_mods.push((mod_path, name.to_owned()));
            }
            for byte in &mut output[code.len() - group.len()..code.len() - end.len()] {
                if *byte != b'\n' {
                    *byte = b' ';
                }
            }
            end
        } else {
            rest
        };
    }
    Ok(Stripped { text: String::from_utf8(output)?, skip_file: false, external_mods })
}

fn strip_cfg_test(text: &str) -> Result<String> {
    Ok(strip_tests(text)?.text)
}

fn prepare_sources(root: &str) -> Result<BTreeMap<String, String>> {
    let files = rust_files(Path::new(root))?;
    let mut kept = BTreeMap::new();
    let mut excluded_files = BTreeSet::new();
    let mut excluded_dirs = Vec::new();
    for file in files {
        let rel = file.strip_prefix(root)?;
        let key = rel.to_string_lossy().replace('\\', "/");
        let stripped = strip_tests(&fs::read_to_string(&file)?)?;
        if stripped.skip_file {
            excluded_files.insert(key);
            continue;
        }
        let parent = rel.parent().unwrap_or_else(|| Path::new(""));
        let is_root_mod = matches!(rel.file_name().and_then(|n| n.to_str()), Some("lib.rs" | "main.rs" | "mod.rs"));
        let mod_dir = if is_root_mod { parent.to_path_buf() } else { rel.with_extension("") };
        for (explicit, name) in stripped.external_mods {
            if let Some(target) = explicit {
                let target_path = normalize_rel(&parent.join(&target));
                excluded_files.insert(target_path);
            } else {
                excluded_files.insert(normalize_rel(&mod_dir.join(format!("{name}.rs"))));
                let dir = normalize_rel(&mod_dir.join(&name));
                if !dir.is_empty() {
                    excluded_dirs.push(format!("{dir}/"));
                }
            }
        }
        kept.insert(key, stripped.text);
    }
    kept.retain(|path, _| !excluded_files.contains(path) && !excluded_dirs.iter().any(|dir| path.starts_with(dir)));
    Ok(kept)
}

struct CountDir(PathBuf);

impl Drop for CountDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn count(bin: &Path, root: &str, sources: &BTreeMap<String, String>) -> Result<Counts> {
    if sources.is_empty() {
        return Ok(Counts::new());
    }
    let mut cmd = command(bin, true)?;
    let path = Path::new("target/tmp").join(format!("line-count-{}", std::process::id()));
    let _ = fs::remove_dir_all(&path);
    fs::create_dir(&path)?;
    let dir = CountDir(path);
    for (rel, text) in sources {
        let dest = dir.0.join(rel);
        fs::create_dir_all(dest.parent().unwrap())?;
        fs::write(dest, text)?;
    }
    cmd.arg("--json");
    if root == "upstream/src" {
        cmd.arg("--no-external-by-default");
    }
    let output = cmd.arg(&dir.0).stderr(std::process::Stdio::inherit()).output()?;
    if !output.status.success() {
        return Err(format!("line_count failed for {root}").into());
    }
    let lines: Lines = serde_json::from_slice(&output.stdout)?;
    let mut counts = Counts::new();
    for (file, labels) in lines.files {
        let row = counts.entry(file.replace('\\', "/")).or_default();
        for (names, label) in &lines.kinds {
            if names.is_empty() {
                row[4] += labels.get(label).copied().unwrap_or(0);
            } else if let Some(kind) =
                KINDS.iter().position(|key| names.iter().any(|name| name.eq_ignore_ascii_case(key)))
            {
                row[kind] += labels.get(label).copied().unwrap_or(0);
            }
        }
    }
    Ok(counts)
}

fn is_external(attrs: &[&str]) -> bool {
    attrs.contains(&"external_body")
        || attrs.windows(4).any(|seq| seq == ["verifier", ":", ":", "external"])
        || (attrs.contains(&"verus_verify") && attrs.contains(&"external"))
}

fn apis(text: &str, verified: bool) -> Result<BTreeMap<String, u64>> {
    let code = audit::strip(&strip_cfg_test(text)?)?;
    let tokens = code
        .split_inclusive(|ch| !audit::word(ch))
        .flat_map(|part| {
            let (word, punctuation) = part.split_at(part.trim_end_matches(|ch| !audit::word(ch)).len());
            [word, punctuation]
        })
        .filter(|token| !token.trim().is_empty())
        .collect::<Vec<_>>();
    let mut found = BTreeMap::new();
    let mut depth = 0usize;
    let mut attrs = Vec::new();
    for (pos, token) in tokens.iter().enumerate() {
        match *token {
            "{" if depth > 0
                || tokens[..pos].ends_with(&["verus", "!"])
                || (attrs.contains(&"verus_verify") && !is_external(&attrs)) =>
            {
                depth += 1;
            }
            "}" => depth = depth.saturating_sub(1),
            "pub" => {
                let mut tail = &tokens[pos + 1..];
                while matches!(tail.first(), Some(&("const" | "unsafe" | "async" | "extern" | "exec"))) {
                    tail = &tail[1..];
                }
                if let ["fn", name, ..] = tail {
                    if (!verified || depth > 0 || attrs.contains(&"verus_spec") || attrs.contains(&"verus_verify"))
                        && !is_external(&attrs)
                    {
                        let name = match tail {
                            ["fn", "r", "#", ident, ..] => format!("r#{ident}"),
                            _ => name.to_string(),
                        };
                        *found.entry(name).or_default() += 1;
                    }
                }
            }
            _ => (),
        }
        if matches!(*token, ";" | "{" | "}" | "pub") {
            attrs.clear();
        } else if *token == "#" || !attrs.is_empty() {
            attrs.push(*token);
        }
    }
    Ok(found)
}

fn normalize_coverage(budget: u64, full: u64, partial: u64) -> (u64, u64) {
    let total = full + partial;
    if total <= budget {
        return (full, partial);
    }
    let scaled = (full * budget + total / 2) / total;
    (scaled, budget - scaled)
}

fn metrics(mut row: Value) -> Value {
    let budget = row["budget"].as_f64().unwrap();
    let exec = row["verified_exec"].as_f64().unwrap();
    let proof = row["spec_all"].as_f64().unwrap() + row["proof_all"].as_f64().unwrap();
    row["verified_pct"] = json!((10000.0 * exec / budget.max(1.0)).round() / 100.0);
    row["proof_to_exec_ratio"] = json!((1000.0 * proof / exec.max(1.0)).round() / 1000.0);
    row
}

pub(super) fn months(year: u64) -> [u64; 12] {
    let leap = year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400));
    [31, 28 + u64::from(leap), 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
}

pub(super) fn date(seconds: u64) -> String {
    let mut days = seconds / 86400;
    let mut year = 1970;
    loop {
        for (index, length) in months(year).into_iter().enumerate() {
            if days < length {
                return format!("{year}-{:02}-{:02}", index + 1, days + 1);
            }
            days -= length;
        }
        year += 1;
    }
}

fn snapshot(settings: &Value) -> Result<Value> {
    let bin = env::var_os("VERIKIT_LINE_COUNT")
        .map(PathBuf::from)
        .or_else(|| settings["line_count"].as_str().map(PathBuf::from))
        .or_else(|| verus_bin().map(|dir| executable(&dir, "line_count")).filter(|path| path.is_file()))
        .unwrap_or_else(|| "line_count".into());
    let upstream_sources = prepare_sources("upstream/src")?;
    let current_sources = prepare_sources("src")?;
    let spec_sources = prepare_sources("specs")?;
    let upstream = count(&bin, "upstream/src", &upstream_sources)?;
    let mut current = count(&bin, "src", &current_sources)?;
    let excluded = settings["unplanned"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(|name| name.replace('\\', "/").trim_start_matches("src/").to_owned())
        .collect::<BTreeSet<_>>();
    let mut files = json!({});
    let mut totals = json!({"budget":0,"verified_exec":0,"trusted":0,"unverified":0,"unplanned":0,
        "spec_all":0,"proof_all":0,"rust_mode":0,"mainline_apis":0,"verified_apis":0});
    for name in upstream.keys() {
        current.entry(name.clone()).or_default();
    }
    for (name, lines) in count(&bin, "specs", &spec_sources)? {
        current.insert(format!("specs/{name}"), lines);
    }
    for (name, [partial, full, spec, proof, rust]) in current {
        let original = upstream.get(&name).copied().unwrap_or_default();
        let budget = original[0] + original[1];
        let skipped = if excluded.contains(&name) { budget } else { 0 };
        let (exec, trusted) = normalize_coverage(budget - skipped, full, partial);
        let mut row = json!({"budget":budget, "verified_exec":exec, "trusted":trusted,
            "unverified":budget-skipped-exec-trusted,"unplanned":skipped,"spec_all":spec,"proof_all":proof,
            "rust_mode":rust,"mainline_apis":0,"verified_apis":0});
        if let Some(upstream_text) = upstream_sources.get(&name) {
            let public = apis(upstream_text, false)?;
            row["mainline_apis"] = json!(public.values().sum::<u64>());
            if let Some(local_text) = current_sources.get(&name).filter(|_| !excluded.contains(&name)) {
                let local = apis(local_text, true)?;
                row["verified_apis"] =
                    json!(public.iter().map(|(key, count)| count.min(local.get(key).unwrap_or(&0))).sum::<u64>());
            }
        }
        for (key, total) in totals.as_object_mut().unwrap() {
            *total = json!(total.as_u64().unwrap() + row[key].as_u64().unwrap());
        }
        files[name] = metrics(row);
    }
    let sha = if Path::new(".git").exists() {
        let head = command("git", false)?.args(["rev-parse", "--verify", "--quiet", "HEAD"]).output()?;
        head.status.success().then(|| String::from_utf8_lossy(&head.stdout).trim().to_owned())
    } else {
        None
    };
    let today = date(SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs());
    Ok(json!({"sha":sha,"date":today,"totals":metrics(totals),"files":files}))
}

fn record(history: &mut Vec<Value>, mut entry: Value) {
    entry.as_object_mut().unwrap().remove("files");
    fn key(item: &Value) -> &Value {
        if item["sha"].is_null() {
            &item["date"]
        } else {
            &item["sha"]
        }
    }
    if let Some(old) = history.iter_mut().find(|old| key(old) == key(&entry)) {
        *old = entry;
    } else {
        history.push(entry);
    }
}

pub fn run(settings: &Value, args: &[String]) -> Result {
    let snap = snapshot(settings)?;
    write("reports/stats-snapshot.json", &snap)?;
    if args.is_empty() {
        return Ok(());
    }
    let mut history: Vec<Value> =
        if Path::new(HISTORY).exists() { serde_json::from_value(read(HISTORY)?)? } else { vec![] };
    if args.iter().any(|arg| arg == "--diff") {
        let prev = history.last().ok_or("no baseline in history")?;
        println!("{:<22} {:>10} {:>10} {:>10}", "Metric", "Previous", "Current", "Delta");
        for (key, value) in snap["totals"].as_object().unwrap() {
            let before = prev["totals"][key].as_f64().ok_or("invalid baseline")?;
            let after = value.as_f64().unwrap();
            println!("{key:22} {before:10} {after:10} {:+10.3}", after - before);
        }
    }
    if args.iter().any(|arg| arg == "--record") {
        record(&mut history, snap);
        write(HISTORY, &Value::Array(history))?;
    }
    Ok(())
}

#[test]
fn cfg_test_items() {
    let removed = r#"#[cfg(test)] mod tests {
    pub fn helper() { let _ = "}; café"; }
}
#[cfg(all(not(feature = "std"), test))] extern crate alloc;
#[cfg(any(test, all(test, feature = "std")))] fn only_test() {}
#[cfg(test)] #[allow(unused)] fn stacked() { let _ = [0; 2]; }
#[cfg(test)] fn array() -> [u8; 2] { [0; 2] }
#[cfg(test)] pub(crate) const X: S = S { a: 1 };
#[cfg(test)] pub const fn cf() -> u8 { 1 }
#[cfg(test)] impl Iterator<Item = u8> for S { fn next(&mut self) -> Option<u8> { None } }
#[cfg(test)] use a::{b, c};
#[allow(dead_code)]
#[cfg(test)]
fn before_eof() {}
#[test]
fn inline_test() {}
#[should_panic]
#[core::prelude::v1::test]
pub fn qualified_test() {}
#[tokio::test(flavor = "current_thread")]
async fn async_test() {}
"#;
    let kept = r##"#[cfg(any(test, feature = "bench"))] pub fn bench_and_test() {}
#[cfg(not(test))] pub fn prod() {}
#[cfg(any())] fn disabled() {}
#[cfg_attr(test, derive(Debug))] pub struct Keep;
// #[cfg(test)] fn comment() {}
const TEXT: &str = "#[cfg(test)] fn literal() {}";
"##;
    let stripped = strip_cfg_test(&format!("{removed}{kept}")).unwrap();
    let blank = stripped.strip_suffix(kept).unwrap();
    assert_eq!(blank.len(), removed.len());
    assert_eq!(blank.lines().count(), removed.lines().count());
    assert!(blank.bytes().all(|byte| matches!(byte, b' ' | b'\n')));
}

#[test]
fn external_test_modules() -> Result {
    let root = env::temp_dir().join(format!("verikit-ext-tests-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let _guard = CountDir(root.clone());
    fs::create_dir_all(root.join("tests"))?;
    fs::create_dir_all(root.join("foo"))?;
    fs::write(
        root.join("lib.rs"),
        "pub fn ok() {}\n#[cfg(test)] mod tests;\n#[cfg(test)] #[path = \"custom_tests.rs\"] mod custom;\nmod foo;\n",
    )?;
    fs::write(root.join("tests.rs"), "pub fn helper() {}")?;
    fs::write(root.join("tests/sub.rs"), "pub fn sub_helper() {}")?;
    fs::write(root.join("custom_tests.rs"), "pub fn custom_helper() {}")?;
    fs::write(root.join("inner_only.rs"), "#![cfg(test)]\npub fn only_in_tests() {}")?;
    fs::write(root.join("foo.rs"), "pub fn real() {}\n#[cfg(test)] mod unit;")?;
    fs::write(root.join("foo/unit.rs"), "pub fn unit_helper() {}")?;
    let sources = prepare_sources(root.to_str().unwrap())?;
    let keys = sources.keys().cloned().collect::<Vec<_>>();
    assert_eq!(keys, vec!["foo.rs", "lib.rs"]);
    assert!(!sources["lib.rs"].contains("mod tests"));
    assert!(sources["lib.rs"].contains("mod foo;"));
    Ok(())
}

#[test]
fn cfg_test_apis() {
    let code = "verus! { #[cfg(test)] mod tests { pub fn helper() {} } #[test] pub fn unit() {} #[cfg(not(test))] pub fn prod() {} }";
    for verified in [false, true] {
        assert_eq!(json!(apis(code, verified).unwrap()), json!({"prod":1}));
    }
}

#[test]
fn api_coverage() {
    let code = "verus! { impl A { pub fn yes() {{}} #[verifier::external_body] pub fn skip() {} }
        #[verifier::external] pub fn no() {} } pub fn outside() {} #[verus_spec] pub unsafe fn annotated() {}
        #[verus_verify] pub fn direct() {} #[verus_verify(external_body)] pub fn ext_body() {}
        #[verus_verify(external)] pub fn ext() {}
        #[verus_verify] impl B { pub fn in_impl() {} #[verifier::external_body] pub fn skip_impl() {} }";
    let found = apis(code, true).unwrap();
    assert_eq!(json!(found), json!({"yes":1,"annotated":1,"direct":1,"in_impl":1}));
    assert_eq!(normalize_coverage(10, 3, 4), (3, 4));
    assert_eq!(normalize_coverage(5, 6, 4), (3, 2));
}

#[test]
fn dedup() {
    let mut history = vec![];
    for sha in [Some("abc"), None, None, Some("abc")] {
        record(&mut history, json!({"sha":sha,"date":"2026-12-17","files":{}}));
    }
    assert_eq!(history.len(), 2);
    assert!(history[0].get("files").is_none());
}
