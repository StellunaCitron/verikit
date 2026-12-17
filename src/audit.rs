use super::*;

fn literal(text: &str) -> Result<usize> {
    if text.starts_with("//") {
        return Ok(text.find('\n').unwrap_or(text.len()));
    }
    if text.starts_with("/*") {
        let (mut pos, mut depth) = (2, 1);
        while depth > 0 {
            let pair = text.as_bytes().get(pos..pos + 2).ok_or("unterminated comment")?;
            match pair {
                b"/*" => depth += 1,
                b"*/" => depth -= 1,
                _ => {
                    pos += 1;
                    continue;
                }
            }
            pos += 2;
        }
        return Ok(pos);
    }
    let unprefixed = text.strip_prefix(['b', 'c']).unwrap_or(text);
    if let Some(raw) = unprefixed.strip_prefix('r') {
        let hashes = raw.bytes().take_while(|&byte| byte == b'#').count();
        if let Some(body) = raw[hashes..].strip_prefix('"') {
            let end = format!("\"{}", &raw[..hashes]);
            return Ok(text.len() - body.len() + body.find(&end).ok_or("unterminated raw string")? + end.len());
        }
    }
    if text.starts_with('"') || text.starts_with('\'') {
        let quote = text.as_bytes()[0];
        let mut chars = text[1..].char_indices();
        if quote == b'\'' && !text.starts_with("'\\") {
            let Some((pos, '\'')) = chars.nth(1) else { return Ok(0) };
            return Ok(pos + 2);
        }
        while let Some((pos, ch)) = chars.next() {
            if ch == quote as char {
                return Ok(pos + 2);
            }
            if ch == '\\' {
                chars.next();
            }
        }
        return Err("unterminated literal".into());
    }
    Ok(0)
}

pub fn strip(mut text: &str) -> Result<String> {
    let mut code = String::with_capacity(text.len());
    while !text.is_empty() {
        let size = literal(text)?;
        if size == 0 {
            let ch = text.chars().next().unwrap();
            code.push(ch);
            text = &text[ch.len_utf8()..];
        } else {
            code.extend(text[..size].bytes().map(|byte| if byte == b'\n' { '\n' } else { ' ' }));
            text = &text[size..];
        }
    }
    Ok(code)
}

pub fn word(ch: char) -> bool {
    ch.is_alphanumeric() || ch == '_'
}

#[derive(Deserialize)]
struct Rule {
    file: String,
    kind: String,
    #[serde(default)]
    symbol: String,
    reason: String,
}

fn scan(file: &str, text: &str, rules: &[Rule]) -> Result<Vec<Value>> {
    let code = strip(text)?;
    let mut hits = vec![];
    let mut offset = 0;
    for (index, line) in code.split('\n').enumerate() {
        let mut pos = offset;
        for part in line.split_inclusive(|ch| !word(ch)) {
            let kind = part.trim_end_matches(|ch| !word(ch));
            let end = pos + kind.len();
            pos += part.len();
            let tail = &code[end..];
            let forbidden = matches!(kind, "assume" | "admit") && tail.trim_start().starts_with('(');
            if !forbidden && !matches!(kind, "unsafe" | "external_body" | "assume_specification") {
                continue;
            }
            let context = if kind == "external_body" {
                let stop = end + tail.find([';', '{']).unwrap_or(tail.len());
                code[offset..stop].split_whitespace().collect::<Vec<_>>().join(" ")
            } else {
                line.trim().to_owned()
            };
            let reason = rules
                .iter()
                .find(|rule| {
                    !forbidden
                        && rule.file == file
                        && rule.kind == kind
                        && context.contains(&rule.symbol)
                        && !rule.reason.trim().is_empty()
                })
                .map(|rule| rule.reason.trim());
            hits.push(json!({"file": file, "line": index+1, "kind": kind, "context": context,
                "allowed": reason.is_some(), "reason": reason}));
        }
        offset += line.len() + 1;
    }
    Ok(hits)
}

pub fn run(allow: &Value) -> Result {
    let rules: Vec<Rule> = if allow.is_null() { vec![] } else { serde_json::from_value(allow.clone())? };
    let mut hits = vec![];
    for root in ["src", "specs"] {
        for path in rust_files(Path::new(root))? {
            let file = path.to_string_lossy().replace('\\', "/");
            hits.extend(scan(&file, &fs::read_to_string(path)?, &rules)?);
        }
    }
    println!("Gate   Kind                   Location");
    let mut violations = 0usize;
    for hit in &hits {
        let gate = if hit["allowed"] == true {
            "ALLOW"
        } else {
            violations += 1;
            "DENY"
        };
        println!("{gate:6} {:22} {}:{}", hit["kind"].as_str().unwrap(), hit["file"].as_str().unwrap(), hit["line"]);
    }
    println!("{} hits, {violations} violations", hits.len());
    write("reports/tcb-audit.json", &json!({"passed": violations == 0, "violations": violations, "hits": hits}))?;
    if violations > 0 {
        return Err("TCB audit failed".into());
    }
    Ok(())
}

#[test]
fn boundaries() {
    let text = r###"/* unsafe /* admit() */
       assume() */ br##"unsafe "# unsafe"## cr"admit()" r#"unsafe"# '"' "unsafe" // unsafe
       unsafe_code myunsafe unsafe2 assume_init() assume /* comment */ (true); admit();
       #[verifier::external_body]
       pub fn safe() { unsafe {} }"###;
    let rules = ["unsafe", "external_body", "admit"].map(|kind| Rule {
        file: "src/a.rs".into(),
        kind: kind.into(),
        reason: "checked".into(),
        symbol: if kind == "external_body" { "fn safe" } else { "" }.into(),
    });
    let hits = scan("src/a.rs", text, &rules).unwrap();
    assert_eq!(hits.len(), 4);
    assert_eq!(hits[0]["line"], 3);
    assert_eq!(hits.iter().map(|hit| hit["allowed"] == true).collect::<Vec<_>>(), [false, false, true, true]);
}
