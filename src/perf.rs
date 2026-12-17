use super::*;
use std::{cmp::Reverse, collections::BTreeMap};

pub const LOG: &str = "reports/last-verify.log";
const PERF: &str = "reports/perf.json";
pub(super) const METRICS: [&str; 5] = ["rlimit", "smt_run_ms", "wall_ms", "verified", "errors"];

fn number(text: &str) -> u64 {
    text.replace(',', "").parse().unwrap_or_default()
}

fn parse(text: &str) -> Value {
    let (mut verified, mut errors, mut wall, mut smt, mut limit) = (0, 0, 0, 0, 0);
    let mut pending = (0, 0);
    let mut raw = (0, 0);
    let mut timed = false;
    let mut modules = BTreeMap::<String, (u64, u64)>::new();
    for line in text.lines() {
        if let Some((_, result)) = line.split_once("verification results::") {
            let fields = result.split_whitespace().collect::<Vec<_>>();
            if let [count, "verified,", failed, ..] = fields[..] {
                pending = (number(count), number(failed));
                raw.0 += pending.0;
                raw.1 += pending.1;
            }
            continue;
        }
        let fields = line.split_whitespace().collect::<Vec<_>>();
        match fields.as_slice() {
            ["total-time:", ms, "ms", ..] => {
                timed = true;
                wall += number(ms);
                verified += pending.0;
                errors += pending.1;
                pending = (0, 0);
            }
            ["total", "smt-run:", ms, "ms,", cost, "rlimit", ..] => {
                smt += number(ms);
                limit += number(cost);
            }
            [rank, names @ .., ms, "ms,", cost, "rlimit"]
                if rank.strip_suffix('.').is_some_and(|n| n.parse::<usize>().is_ok()) =>
            {
                let name = if names.is_empty() { "<root>".into() } else { names.join(" ") };
                let row = modules.entry(name).or_default();
                row.0 += number(ms);
                row.1 += number(cost);
            }
            _ => (),
        }
    }
    if !timed {
        (verified, errors) = raw;
    }
    let mut rows = modules.into_iter().collect::<Vec<_>>();
    rows.sort_by_key(|(_, (_, cost))| Reverse(*cost));
    let modules = rows
        .into_iter()
        .map(|(module, (ms, rlimit))| json!({"module": module, "ms": ms, "rlimit": rlimit}))
        .collect::<Vec<_>>();
    json!({"verified": verified, "errors": errors, "wall_ms": wall, "smt_run_ms": smt, "rlimit": limit, "modules": modules})
}

pub fn refresh() -> Result {
    let exists = Path::new(PERF).exists();
    let data = match fs::read_to_string(LOG) {
        Ok(text) => parse(&text),
        Err(err) if err.kind() == io::ErrorKind::NotFound => parse(""),
        Err(err) => return Err(err.into()),
    };
    if !exists || ["wall_ms", "verified", "errors"].iter().any(|key| data[*key] != 0) {
        write(PERF, &data)?;
    }
    Ok(())
}

fn compare(base: &Value, current: &Value) -> Result<String> {
    let mut table = String::from("| Metric | Baseline | New | Delta |\n| --- | ---: | ---: | ---: |\n");
    for key in METRICS {
        let before = base[key].as_u64().ok_or("invalid baseline")? as i128;
        let after = current[key].as_u64().ok_or("invalid perf report")? as i128;
        let diff = after - before;
        let mut delta = format!("{diff:+}");
        if key == "rlimit" {
            if before != 0 {
                delta += &format!(" ({:+.2}%)", 100.0 * diff as f64 / before as f64);
            }
            delta = format!("**{delta}**");
        }
        table += &format!("| {key} | {before} | {after} | {delta} |\n");
    }
    Ok(table)
}

fn benchmarks(data: &Value) -> Value {
    METRICS[..3]
        .iter()
        .map(|&key| {
            json!({"name": format!("Verus {key}"),
        "unit": if key == "rlimit" { "rlimit" } else { "ms" }, "value": data[key]})
        })
        .collect()
}

pub fn run(base: Option<&str>, out: Option<&str>) -> Result {
    let baseline = base.map(read).transpose()?;
    refresh()?;
    let data = read(PERF)?;
    if let Some(base) = baseline {
        print!("{}", compare(&base, &data)?);
    } else if out.is_none() {
        println!("{}", serde_json::to_string_pretty(&data)?);
    }
    if let Some(path) = out {
        write(path, &benchmarks(&data))?;
    }
    Ok(())
}

#[test]
fn timed_roots() {
    let data = parse(
        "vstd verification results:: 900 verified, 0 errors\nverification results:: 5 verified, 1 error\n\
        total-time: 1,063 ms\ntotal smt-run: 110 ms, 12,345 rlimit (2 threads)\n\
        1. specs 10 ms, 345 rlimit\n2.    100 ms, 12,000 rlimit",
    );
    assert_eq!(data["verified"], 5);
    assert_eq!(data["wall_ms"], 1063);
    assert_eq!(data["modules"][0]["module"], "<root>");
    assert_eq!(benchmarks(&data)[0], json!({"name":"Verus rlimit","unit":"rlimit","value":12345}));
    assert!(compare(&data, &parse("")).unwrap().contains("**-12345 (-100.00%)**"));
}
