use super::*;
use std::collections::{BTreeMap, BTreeSet};
use std::time::{SystemTime, UNIX_EPOCH};

const TOTALS: [&str; 9] = [
    "budget",
    "verified_exec",
    "trusted",
    "unverified",
    "unplanned",
    "spec_all",
    "proof_all",
    "verified_apis",
    "mainline_apis",
];
const FILE: [&str; 5] = ["verified_exec", "trusted", "spec_all", "proof_all", "verified_apis"];
const PERF: [&str; 2] = ["verified", "rlimit"];

fn normalize_repo_url(url: &str) -> String {
    let url = url.trim().trim_end_matches('/').trim_end_matches(".git");
    match url.strip_prefix("git@github.com:").or_else(|| url.strip_prefix("ssh://git@github.com/")) {
        Some(path) => format!("https://github.com/{path}"),
        None => url.to_owned(),
    }
}

fn git(repo: &Path, args: &[&str]) -> Option<String> {
    let output = Command::new("git").arg("-C").arg(repo).args(args).output().ok()?;
    output.status.success().then(|| String::from_utf8_lossy(&output.stdout).into_owned())
}

fn snapshots(repo: &Path) -> Vec<Value> {
    let format = "--format=%H%x1f%cI%x1f%an%x1f%s";
    let paths =
        ["log", "--first-parent", "--reverse", format, "--", "reports/stats-snapshot.json", "reports/perf.json"];
    let log = git(repo, &paths)
        .filter(|log| !log.is_empty())
        .or_else(|| git(repo, &["log", "--first-parent", "-n", "1", format]))
        .unwrap_or_default();
    let mut entries = vec![];
    for line in log.lines() {
        let mut fields = line.splitn(4, '\x1f');
        let sha = fields.next().unwrap();
        let show = |name| -> Option<Value> {
            serde_json::from_str(&git(repo, &["show", &format!("{sha}:reports/{name}.json")])?).ok()
        };
        let Some(mut entry) = show("stats-snapshot").filter(|entry| entry["totals"].is_object()) else { continue };
        entry["sha"] = json!(sha);
        for key in ["date", "author", "subject"] {
            entry[key] = json!(fields.next());
        }
        entry["perf"] = json!(show("perf"));
        entries.push(entry);
    }
    entries
}

fn count(row: &Value, key: &str) -> i64 {
    row[key].as_i64().unwrap_or_default()
}

fn difference(current: &Value, previous: &Value, keys: &[&str]) -> Value {
    keys.iter().map(|&key| (key, json!(count(current, key) - count(previous, key)))).collect()
}

fn file_deltas(current: &Value, previous: &Value) -> Vec<Value> {
    let names = [current, previous].into_iter().filter_map(Value::as_object).flat_map(|files| files.keys());
    let mut changes = vec![];
    for name in names.collect::<BTreeSet<_>>() {
        let mut delta = difference(&current[name], &previous[name], &FILE);
        if FILE.iter().any(|key| delta[key] != 0) {
            delta["file"] = json!(name);
            changes.push(delta);
        }
    }
    changes
}

fn commits(entries: &[Value]) -> Vec<Value> {
    let mut previous = &Value::Null;
    let mut last_perf = &Value::Null;
    let mut commits = vec![];
    for entry in entries {
        let totals = &entry["totals"];
        let mut delta = difference(totals, &previous["totals"], &TOTALS);
        let pct = |row: &Value| row["totals"]["verified_pct"].as_f64().unwrap_or_default();
        delta["verified_pct"] = json!(((pct(entry) - pct(previous)) * 100.0).round() / 100.0);
        let perf = &entry["perf"];
        for key in PERF {
            delta[key] = json!(perf.is_object().then(|| count(perf, key) - count(last_perf, key)));
        }
        if perf.is_object() {
            last_perf = perf;
        }
        let metrics =
            perf.is_object().then(|| perf::METRICS.into_iter().map(|key| (key, perf[key].clone())).collect::<Value>());
        let initial = commits.is_empty();
        let files = if initial || (entry["files"].is_object() && previous["files"].is_object()) {
            file_deltas(&entry["files"], &previous["files"])
        } else {
            vec![]
        };
        commits.push(
            json!({"sha":entry["sha"], "date":entry["date"], "author":entry["author"], "subject":entry["subject"],
            "is_initial":initial, "totals":totals, "perf":metrics, "delta":delta, "file_deltas":files}),
        );
        previous = entry;
    }
    commits
}

fn load(repo: &Path) -> Result<Value> {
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
    let mut repo_url = None;
    let mut entries = vec![];
    if repo.join(".git").exists() {
        repo_url = git(repo, &["remote", "get-url", "origin"]).map(|url| normalize_repo_url(&url));
        entries = snapshots(repo);
    }
    if entries.is_empty() {
        if let Some(history) = reports["stats-history"].as_array().filter(|history| !history.is_empty()) {
            entries.clone_from(history);
        } else if reports["stats-snapshot"]["totals"].is_object() {
            let mut snapshot = reports["stats-snapshot"].clone();
            snapshot["perf"] = reports["perf"].clone();
            entries.push(snapshot);
        }
    }
    Ok(json!({"config":config, "reports":reports, "repo_url":repo_url, "commits":commits(&entries)}))
}

fn timestamp(date: &Value) -> i64 {
    let Ok(stamp) = date.as_str().unwrap_or_default().parse::<toml::value::Datetime>() else { return 0 };
    let Some(day) = stamp.date else { return 0 };
    let year = i64::from(day.year) - 1;
    let months = stats::months(day.year.into());
    let ordinal = months[..day.month as usize - 1].iter().sum::<u64>() as i64 + i64::from(day.day);
    let days = 365 * year + year / 4 - year / 100 + year / 400 + ordinal;
    let seconds =
        stamp.time.map_or(0, |time| i64::from(time.hour) * 3600 + i64::from(time.minute) * 60 + i64::from(time.second));
    let offset = match stamp.offset {
        Some(toml::value::Offset::Custom { minutes }) => i64::from(minutes),
        _ => 0,
    };
    days * 86400 + seconds - offset * 60
}

fn timeline(crates: &[Value]) -> Vec<Value> {
    let mut events = vec![];
    for package in crates {
        let name = package["config"]["name"].as_str().unwrap_or_default();
        for (index, commit) in package["commits"].as_array().unwrap().iter().enumerate() {
            events.push(((timestamp(&commit["date"]), name, index), &package["repo_url"], commit));
        }
    }
    events.sort_by_key(|event| event.0);
    let mut states = BTreeMap::new();
    let mut timeline = vec![];
    for ((_, name, _), url, commit) in events {
        states.insert(name, commit);
        let mut totals = json!({});
        for (section, keys) in [("totals", TOTALS.as_slice()), ("perf", PERF.as_slice())] {
            for &key in keys {
                totals[key] = json!(states.values().map(|state| count(&state[section], key)).sum::<i64>());
            }
        }
        let ratio = 10000.0 * count(&totals, "verified_exec") as f64 / count(&totals, "budget").max(1) as f64;
        totals["verified_pct"] = json!(ratio.round() / 100.0);
        timeline.push(json!({"crate":name, "repo_url":url, "sha":commit["sha"], "date":commit["date"],
            "author":commit["author"], "subject":commit["subject"], "is_initial":commit["is_initial"],
            "delta":commit["delta"], "file_deltas":commit["file_deltas"], "crate_totals":commit["totals"],
            "workspace_totals":totals}));
    }
    timeline
}

pub fn run<'a>(repos: impl Iterator<Item = &'a String>, out: &Path) -> Result {
    let crates = repos.map(Path::new).map(load).collect::<Result<Vec<_>>>()?;
    if crates.is_empty() {
        return Err("expected at least one repository".into());
    }
    fs::create_dir_all(out)?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let generated = format!("{}T{:02}:{:02}:{:02}Z", stats::date(now), now / 3600 % 24, now / 60 % 60, now % 60);
    let data = json!({"generated_at":generated, "crates":crates, "timeline":timeline(&crates)});
    let data = serde_json::to_string_pretty(&data)?;
    fs::write(out.join("index.html"), include_str!("../site/index.html"))?;
    fs::write(out.join("style.css"), include_str!("../site/style.css"))?;
    fs::write(out.join("app.js"), include_str!("../site/app.js"))?;
    fs::write(out.join("data.json"), format!("{data}\n"))?;
    Ok(fs::write(out.join("data.js"), format!("window.VERIKIT_DATA = {data};\n"))?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> PathBuf {
        let repo = env::temp_dir().join(format!("verikit-{name}-{}", std::process::id()));
        fs::create_dir_all(repo.join("reports")).unwrap();
        fs::write(repo.join("verikit.toml"), format!("name = '{name}'")).unwrap();
        repo
    }

    #[test]
    fn repo_urls() {
        let plain = "https://github.com/O/R";
        for url in ["https://github.com/O/R.git/", "git@github.com:O/R.git", "ssh://git@github.com/O/R.git", plain] {
            assert_eq!(normalize_repo_url(url), plain);
        }
    }

    #[test]
    fn git_history() -> Result {
        let repo = fixture("alpha");
        git(&repo, &["init"]).unwrap();
        git(&repo, &["remote", "add", "origin", "git@github.com:O/R.git"]).unwrap();
        let commit = |date: &str, subject: &str, exec: i64, cost: i64, file: &str| -> Result<String> {
            let snapshot = json!({"sha":"stale", "totals":{"budget":3,"verified_exec":exec,"trusted":3-exec,
                "verified_pct":(exec as f64 * 10000.0 / 3.0).round()/100.0},
                "files":{file:{"verified_exec":exec},"same.rs":{"trusted":1}}});
            let perf = json!({"verified":exec,"errors":0,"rlimit":cost,"smt_run_ms":5,"wall_ms":10,"modules":[]});
            fs::write(repo.join("reports/stats-snapshot.json"), snapshot.to_string())?;
            fs::write(repo.join("reports/perf.json"), perf.to_string())?;
            git(&repo, &["add", "reports"]).unwrap();
            let output = Command::new("git")
                .arg("-C")
                .arg(&repo)
                .args(["-c", "user.name=Ada", "-c", "user.email=ada@example.org", "commit", "-m", subject])
                .env("GIT_COMMITTER_DATE", date)
                .output()?;
            assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
            Ok(git(&repo, &["rev-parse", "HEAD"]).unwrap().trim().to_owned())
        };
        let start = "2026-01-01T01:00:00+02:00";
        let end = "2026-01-02T00:00:00-05:00";
        let first = commit(start, "Initial", 1, 90, "z.rs")?;
        let second = commit(end, "Verify more", 2, 70, "a.rs")?;
        let package = load(&repo)?;
        fs::remove_dir_all(&repo)?;
        assert_eq!(package["repo_url"], "https://github.com/O/R");
        let history = package["commits"].as_array().unwrap();
        assert_eq!(history.len(), 2);
        for (entry, sha, date, subject, initial) in
            [(&history[0], first, start, "Initial", true), (&history[1], second, end, "Verify more", false)]
        {
            assert_eq!(entry["sha"], sha);
            assert_eq!(entry["date"], date);
            assert_eq!(entry["author"], "Ada");
            assert_eq!(entry["subject"], subject);
            assert_eq!(entry["is_initial"], initial);
        }
        assert_eq!(
            history[0]["delta"],
            json!({"budget":3,"verified_exec":1,"trusted":2,"unverified":0,
            "unplanned":0,"spec_all":0,"proof_all":0,"verified_apis":0,"mainline_apis":0,"verified_pct":33.33,"verified":1,"rlimit":90})
        );
        assert_eq!(
            history[1]["delta"],
            json!({"budget":0,"verified_exec":1,"trusted":-1,"unverified":0,
            "unplanned":0,"spec_all":0,"proof_all":0,"verified_apis":0,"mainline_apis":0,"verified_pct":33.34,"verified":1,"rlimit":-20})
        );
        assert_eq!(history[1]["perf"], json!({"verified":2,"errors":0,"rlimit":70,"smt_run_ms":5,"wall_ms":10}));
        assert_eq!(
            history[1]["file_deltas"],
            json!([
            {"file":"a.rs","verified_exec":2,"trusted":0,"spec_all":0,"proof_all":0,"verified_apis":0},
            {"file":"z.rs","verified_exec":-1,"trusted":0,"spec_all":0,"proof_all":0,"verified_apis":0}])
        );
        let other = json!({"config":{"name":"beta"},"commits":[{"date":"2026-01-01",
            "totals":{"budget":7,"verified_exec":4,"proof_all":8},"perf":{"verified":3,"rlimit":30}}]});
        let events = timeline(&[other, package]);
        assert_eq!(events.len(), 3);
        assert_eq!(events[0]["workspace_totals"]["verified_pct"], 33.33);
        assert_eq!(events[1]["crate"], "beta");
        assert_eq!(events[1]["workspace_totals"]["verified_pct"], 50.0);
        assert_eq!(
            events[2]["workspace_totals"],
            json!({"budget":10,"verified_exec":6,"trusted":1,"unverified":0,
            "unplanned":0,"spec_all":0,"proof_all":8,"verified_apis":0,"mainline_apis":0,"verified_pct":60.0,"verified":5,"rlimit":100})
        );
        Ok(())
    }

    #[test]
    fn report_history() -> Result {
        let repo = fixture("archive");
        let history = json!([{"date":"2026-01-01","totals":{"proof_all":5}},
            {"date":"2026-01-02","sha":"abc","totals":{"proof_all":2}}]);
        fs::write(repo.join("reports/stats-history.json"), history.to_string())?;
        let package = load(&repo)?;
        fs::remove_dir_all(repo)?;
        assert_eq!(package["reports"]["stats-history"], history);
        assert!(package["repo_url"].is_null());
        let entry = &package["commits"][1];
        assert_eq!(entry["sha"], "abc");
        assert_eq!(entry["delta"]["proof_all"], -3);
        assert!(entry["delta"]["verified"].is_null());
        assert_eq!(entry["file_deltas"], json!([]));
        Ok(())
    }
}
