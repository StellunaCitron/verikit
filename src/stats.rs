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

fn count(bin: &Path, root: &str) -> Result<Counts> {
    if rust_files(Path::new(root))?.is_empty() {
        return Ok(Counts::new());
    }
    let mut cmd = command(bin, true)?;
    cmd.arg("--json");
    if root == "upstream/src" {
        cmd.arg("--no-external-by-default");
    }
    let output = cmd.arg(root).stderr(std::process::Stdio::inherit()).output()?;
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

fn apis(text: &str, verified: bool) -> Result<BTreeMap<String, u64>> {
    let code = audit::strip(text)?;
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
            "{" if depth > 0 || tokens[..pos].ends_with(&["verus", "!"]) => depth += 1,
            "}" => depth = depth.saturating_sub(1),
            "pub" => {
                let mut tail = &tokens[pos + 1..];
                while matches!(tail.first(), Some(&("const" | "unsafe" | "async" | "extern" | "exec"))) {
                    tail = &tail[1..];
                }
                if let ["fn", name, ..] = tail {
                    if (!verified || depth > 0 || attrs.contains(&"verus_spec"))
                        && !attrs.contains(&"external_body")
                        && !attrs.windows(4).any(|seq| seq == ["verifier", ":", ":", "external"])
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

fn date() -> Result<String> {
    let mut days = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs() / 86400;
    let mut year = 1970;
    loop {
        let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
        let months = [31, 28 + u64::from(leap), 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
        for (index, length) in months.into_iter().enumerate() {
            if days < length {
                return Ok(format!("{year}-{:02}-{:02}", index + 1, days + 1));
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
    let upstream = count(&bin, "upstream/src")?;
    let mut current = count(&bin, "src")?;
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
    for (name, lines) in count(&bin, "specs")? {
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
        if upstream.contains_key(&name) {
            let public = apis(&fs::read_to_string(Path::new("upstream/src").join(&name))?, false)?;
            row["mainline_apis"] = json!(public.values().sum::<u64>());
            let path = Path::new("src").join(&name);
            if path.exists() && !excluded.contains(&name) {
                let local = apis(&fs::read_to_string(path)?, true)?;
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
    Ok(json!({"sha":sha,"date":date()?,"totals":metrics(totals),"files":files}))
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
fn api_coverage() {
    let code = "verus! { impl A { pub fn yes() {{}} #[verifier::external_body] pub fn skip() {} }
        #[verifier::external] pub fn no() {} } pub fn outside() {} #[verus_spec] pub unsafe fn annotated() {}";
    let found = apis(code, true).unwrap();
    assert_eq!(json!(found), json!({"yes":1,"annotated":1}));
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
