use super::*;

fn render(data: &Value) -> Result<String> {
    let mut text = String::from(
        "# Upstream defects\n\n\
        | ID | Crate | Version | Location | Status | Severity | Summary | Witness |\n\
        | --- | --- | --- | --- | --- | --- | --- | --- |\n",
    );
    for (index, bug) in data.as_array().ok_or("expected a bug array")?.iter().enumerate() {
        text.push('|');
        for field in ["id", "crate", "upstream_version", "location", "status", "severity", "summary", "witness"] {
            let value = bug[field]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| format!("bug {}: missing {field}", index + 1))?;
            if field == "status" && !matches!(value, "confirmed" | "reported" | "fixed" | "design-gap") {
                return Err(format!("bug {}: invalid status {value}", index + 1).into());
            }
            text += &format!(" {} |", value.replace('|', "\\|").replace('\n', "<br>"));
        }
        text.push('\n');
    }
    Ok(text)
}

pub fn run() -> Result {
    Ok(fs::write("reports/bugs.md", render(&read("reports/bugs.json")?)?)?)
}

#[test]
fn ledger() {
    let mut data = json!([{"id":"1","crate":"abc","upstream_version":"1","location":"lib.rs:2",
        "status":"confirmed","severity":"high","summary":"a|b\nc","witness":"test"}]);
    assert!(render(&data).unwrap().contains("a\\|b<br>c"));
    data[0]["status"] = json!("unknown");
    assert!(render(&data).is_err());
    data[0]["status"] = json!("fixed");
    data[0].as_object_mut().unwrap().remove("id");
    assert!(render(&data).is_err());
}
