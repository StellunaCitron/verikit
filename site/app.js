"use strict";

/* ================================================================ Constants */

const STATUS = [
  { key: "verified_exec", name: "Fully verified", color: "var(--tm-verified)" },
  { key: "trusted", name: "Trusted boundary", color: "var(--tm-trusted)" },
  { key: "unverified", name: "Unverified", color: "var(--tm-unverified)" },
  { key: "unplanned", name: "Unplanned", color: "var(--tm-unplanned)" },
];

const TOTAL_KEYS = [
  "budget", "verified_exec", "trusted", "unverified", "unplanned",
  "spec_all", "proof_all", "verified_apis", "mainline_apis",
];
const PERF_KEYS = ["verified", "errors", "rlimit", "smt_run_ms", "wall_ms"];

const TREND_SERIES = [
  { key: "verified_exec", name: "Verified LoC", color: "var(--c-verified)", active: true },
  { key: "spec_all", name: "Spec LoC", color: "var(--c-spec)", active: true },
  { key: "proof_all", name: "Proof LoC", color: "var(--c-proof)", active: true },
  { key: "trusted", name: "Trusted LoC", color: "var(--c-trusted)", active: false },
  { key: "verified_apis", name: "Verified APIs", color: "var(--c-api)", active: false },
];

const DELTA_METRICS = [
  { key: "verified_exec", label: "Verified LoC", color: "var(--c-verified)" },
  { key: "spec_proof", label: "Spec + Proof", color: "var(--c-proof)" },
  { key: "verified_apis", label: "APIs", color: "var(--c-api)" },
  { key: "rlimit", label: "rlimit", color: "var(--c-rlimit)", invert: true },
];

const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 };

/* ================================================================== Helpers */

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "—").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmt = (n) => (n == null || Number.isNaN(n) ? "—" : Number(n).toLocaleString("en-US"));
const fmtCompact = (n) =>
  n == null ? "—" : new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
const ratioOf = (part, total) => (total ? part / total : 0);
const pct = (part, total, digits = 1) => (total ? `${((100 * part) / total).toFixed(digits)}%` : "—");
const signed = (n) => (n == null ? "—" : `${n > 0 ? "+" : ""}${fmt(n)}`);
const shortDate = (s) => (s ? String(s).slice(0, 10) : "—");
const shortSha = (s) => (s ? String(s).slice(0, 7) : "—");
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const safeGithub = (url) =>
  typeof url === "string" && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(url) ? url : null;
const commitUrl = (repoUrl, sha) => {
  const base = safeGithub(repoUrl);
  return base && typeof sha === "string" && /^[0-9a-f]{7,40}$/i.test(sha) ? `${base}/commit/${sha}` : null;
};

function deltaSpan(val, invert = false) {
  if (val == null) return `<span class="delta-flat">—</span>`;
  const cls = val === 0 ? "delta-flat" : (invert ? val < 0 : val > 0) ? "delta-up" : "delta-down";
  return `<span class="${cls}">${esc(signed(val))}</span>`;
}

function statusBar(t, widthPct = 100) {
  const budget = num(t.budget);
  if (!budget) return `<div class="bar" style="width:${widthPct}%"></div>`;
  const segs = STATUS.map((st) => {
    const v = num(t[st.key]);
    return v ? `<span style="flex:${v} 0 0;background:${st.color}"></span>` : "";
  }).join("");
  return `<div class="bar" style="width:${widthPct}%">${segs}</div>`;
}

function sumRows(rows, keys) {
  const out = {};
  for (const k of keys) out[k] = rows.reduce((a, r) => a + num(r?.[k]), 0);
  return out;
}

/* ================================================================== Tooltip */

function showTooltip(html, x, y) {
  const el = $("tooltip");
  el.innerHTML = html;
  el.hidden = false;
  const m = 14;
  const left = x + m + el.offsetWidth > window.innerWidth - m ? x - m - el.offsetWidth : x + m;
  const top = Math.max(m, Math.min(y + m, window.innerHeight - el.offsetHeight - m));
  el.style.left = `${Math.max(m, left)}px`;
  el.style.top = `${top}px`;
}
const hideTooltip = () => ($("tooltip").hidden = true);

function bindTip(el, html) {
  const move = (e) => showTooltip(html(), e.clientX, e.clientY);
  el.addEventListener("pointerenter", move);
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerleave", hideTooltip);
  el.addEventListener("focus", () => {
    const r = el.getBoundingClientRect();
    showTooltip(html(), r.left, r.bottom);
  });
  el.addEventListener("blur", hideTooltip);
}

function statusTip(title, t, extra = "") {
  return (
    `<strong>${esc(title)}</strong>` +
    STATUS.map(
      (st) => `<div class="tt-row"><span class="tt-left"><i class="swatch" style="background:${st.color}"></i>${esc(st.name)}</span>
        <b>${fmt(num(t[st.key]))} LoC</b></div>`,
    ).join("") +
    `<div class="tt-sep"></div>` +
    `<div class="tt-row"><span class="tt-left">Verified</span><b>${pct(num(t.verified_exec), num(t.budget))} of ${fmt(num(t.budget))} LoC</b></div>` +
    `<div class="tt-row"><span class="tt-left">Spec / Proof</span><b>${fmt(num(t.spec_all))} / ${fmt(num(t.proof_all))}</b></div>` +
    `<div class="tt-row"><span class="tt-left">Public APIs</span><b>${fmt(num(t.verified_apis))} / ${fmt(num(t.mainline_apis))}</b></div>` +
    extra
  );
}

/* ==================================================================== State */

const prefs = (() => {
  try {
    return JSON.parse(localStorage.getItem("verikit-prefs") ?? "{}");
  } catch {
    return {};
  }
})();

const state = {
  scope: null, // null = all crates, otherwise crate name
  filter: "",
  barMode: prefs.barMode ?? "share",
  areaMode: prefs.areaMode ?? "balanced",
  sort: { key: "budget", dir: -1 },
  expanded: new Set(),
  deltaMetric: "verified_exec",
  seriesActive: Object.fromEntries(TREND_SERIES.map((s) => [s.key, s.active])),
};

const savePrefs = () =>
  localStorage.setItem("verikit-prefs", JSON.stringify({ barMode: state.barMode, areaMode: state.areaMode }));

let DATA = { crates: [], timeline: [], generated: "" };

const scopedCrates = () => (state.scope ? DATA.crates.filter((c) => c.name === state.scope) : DATA.crates);
const currentCrate = () => (state.scope ? DATA.crates.find((c) => c.name === state.scope) : null);
const matchesFilter = (c) => !state.filter || c.name.toLowerCase().includes(state.filter);

function auditStatus(c) {
  return !c.audit ? "pending" : c.audit.passed ? "pass" : "fail";
}

function scopedEvents() {
  const crate = currentCrate();
  if (!crate) {
    return DATA.timeline.map((ev) => ({ ...ev, totals: ev.workspace_totals, crateName: ev.crate }));
  }
  return crate.commits.map((c) => ({ ...c, crateName: crate.name, repo_url: crate.repo_url }));
}

/* ================================================================== Routing */

function readHash() {
  const m = /crate=([^&]+)/.exec(location.hash);
  const name = m ? decodeURIComponent(m[1]) : null;
  state.scope = name && DATA.crates.some((c) => c.name === name) ? name : null;
}

function setScope(name) {
  const next = name || null;
  if (next === state.scope) return;
  state.scope = next;
  const hash = next ? `#crate=${encodeURIComponent(next)}` : "";
  history.replaceState(null, "", hash || location.pathname + location.search);
  hideTooltip();
  closeModal();
  renderAll();
}

/* ================================================================ Scope bar */

function renderScopeBar() {
  const all = sumRows(DATA.crates.map((c) => c.t), TOTAL_KEYS);
  const pill = (key, name, t, extra = "") => {
    const selected = (state.scope ?? "") === key;
    return `<button type="button" class="scope-pill" role="tab" aria-selected="${selected}" data-scope="${esc(key)}">
      <span class="sp-name">${extra}${esc(name)}</span>
      <span class="sp-pct">${pct(num(t.verified_exec), num(t.budget), 0)}</span>
      <span class="sp-bar">${statusBar(t)}</span>
    </button>`;
  };
  const crates = DATA.crates.filter(matchesFilter);
  $("scope-list").innerHTML =
    pill("", `All crates · ${DATA.crates.length}`, all) +
    crates.map((c) => pill(c.name, c.name, c.t, `<i class="dot ${auditStatus(c)}" title="TCB ${auditStatus(c)}"></i>`)).join("");
  const sel = $("scope-list").querySelector('[aria-selected="true"]');
  if (sel) sel.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/* =============================================================== Scope head */

function renderScopeHead() {
  const crate = currentCrate();
  const events = scopedEvents();
  const last = events.at(-1);
  const latest = last
    ? `Latest: <span class="crate-tag">${esc(last.crateName)}</span> <span class="mono">${esc(shortSha(last.sha))}</span> · ${esc(shortDate(last.date))} · ${esc(last.subject || "(snapshot)")}`
    : "No commits recorded";

  let title;
  if (crate) {
    const repo = safeGithub(crate.repo_url);
    const st = auditStatus(crate);
    const upstream = crate.config.upstream_crate
      ? `upstream ${esc(crate.config.upstream_crate)} ${esc(crate.config.upstream_version ?? "")}`
      : "";
    title = `<h1>${repo ? `<a href="${esc(repo)}" target="_blank" rel="noopener">${esc(crate.name)}</a>` : esc(crate.name)}
      <small>${upstream}</small><span class="badge ${st}">TCB ${st}</span></h1>`;
  } else {
    title = `<h1>Workspace <small>${DATA.crates.length} crates · ${DATA.timeline.length} commits</small></h1>`;
  }
  $("scope-head").innerHTML = `${title}<div class="scope-latest">${latest}</div>`;
}

/* ===================================================================== KPIs */

function renderKpis() {
  const list = scopedCrates();
  const t = sumRows(list.map((c) => c.t), TOTAL_KEYS);
  const p = sumRows(list.map((c) => c.perf), PERF_KEYS);
  const events = scopedEvents();
  const d = events.at(-1)?.delta ?? null;
  const dl = (v, invert) => (d && v != null ? `${deltaSpan(v, invert)} last commit` : "");

  const pass = list.filter((c) => auditStatus(c) === "pass").length;
  const fail = list.filter((c) => auditStatus(c) === "fail").length;
  const hits = list.flatMap((c) => c.audit?.hits ?? []);
  const denied = hits.filter((h) => !h.allowed).length;
  const bugs = list.flatMap((c) => c.bugs);
  const sev = {};
  for (const b of bugs) sev[b.severity ?? "unknown"] = (sev[b.severity ?? "unknown"] ?? 0) + 1;
  const sevText = Object.entries(sev)
    .sort((a, b) => (SEVERITY_RANK[a[0]] ?? 9) - (SEVERITY_RANK[b[0]] ?? 9))
    .map(([k, v]) => `${v} ${k}`)
    .join(" · ");
  const remaining = num(t.unverified) + num(t.unplanned);
  const sp = num(t.spec_all) + num(t.proof_all);

  const tiles = [
    {
      label: "Verified exec LoC",
      value: `${fmt(t.verified_exec)} <small>/ ${fmt(t.budget)}</small>`,
      body: statusBar(t),
      sub: `<b>${pct(t.verified_exec, t.budget)}</b> · ${dl(d?.verified_exec)}`,
    },
    {
      label: "Remaining LoC",
      value: fmt(remaining),
      sub: `${fmt(t.unverified)} unverified · ${fmt(t.unplanned)} unplanned · ${fmt(t.trusted)} trusted`,
    },
    {
      label: "Public APIs",
      value: `${fmt(t.verified_apis)} <small>/ ${fmt(t.mainline_apis)}</small>`,
      sub: `${pct(t.verified_apis, t.mainline_apis)} · ${dl(d?.verified_apis)}`,
    },
    {
      label: "Spec + Proof LoC",
      value: fmt(sp),
      sub: `${fmt(t.spec_all)} spec · ${fmt(t.proof_all)} proof · ${t.verified_exec ? (sp / t.verified_exec).toFixed(2) : "0"}× exec`,
    },
    {
      label: "Verus obligations",
      value: fmt(p.verified),
      sub: `${p.errors ? `<span class="delta-down">${fmt(p.errors)} errors</span>` : "0 errors"} · ${dl(d?.verified)}`,
    },
    {
      label: "SMT cost",
      value: `${fmtCompact(p.rlimit)} <small>rlimit</small>`,
      sub: `${fmt(p.smt_run_ms)} ms SMT · ${fmt(p.wall_ms)} ms wall · ${dl(d?.rlimit, true)}`,
    },
    {
      label: "TCB audit",
      value: state.scope
        ? `<span class="badge ${auditStatus(list[0])}" style="font-size:13px">${auditStatus(list[0])}</span>`
        : `${pass} <small>/ ${list.length} pass</small>`,
      sub: `${fmt(hits.length)} trusted items${denied ? ` · <span class="delta-down">${denied} denied</span>` : ""}${fail ? ` · <span class="delta-down">${fail} failing</span>` : ""}`,
    },
    {
      label: "Upstream defects",
      value: fmt(bugs.length),
      sub: sevText || "none recorded",
    },
  ];

  $("kpis").innerHTML = tiles
    .map(
      (k) => `<div class="kpi"><div class="kpi-label">${esc(k.label)}</div>
        <div class="kpi-value">${k.value}</div>${k.body ?? ""}<div class="kpi-sub">${k.sub.replace(/ · $/, "")}</div></div>`,
    )
    .join("");
}

/* ========================================================== Coverage table */

function fileRows(crate) {
  return Object.entries(crate.files)
    .map(([name, t]) => ({ kind: "file", name, t, crate }))
    .sort((a, b) => num(b.t.budget) - num(a.t.budget) || num(b.t.spec_all + b.t.proof_all) - num(a.t.spec_all + a.t.proof_all) || a.name.localeCompare(b.name));
}

function lastDelta(crate) {
  const c = crate.commits.at(-1);
  return c && !c.is_initial ? c.delta ?? null : null;
}

const COLUMNS = [
  { key: "name", label: () => (state.scope ? "File" : "Crate"), sort: (r) => r.name, str: true },
  { key: "status", label: () => "Verified", cls: "cov-cell", sort: (r) => (num(r.t.budget) ? r.t.verified_exec / r.t.budget : -1) },
  { key: "budget", label: () => "Exec LoC", num: true, title: "Verified / budget (mainline executable LoC)", sort: (r) => num(r.t.budget) },
  { key: "remaining", label: () => "Left", num: true, title: "Unverified + unplanned LoC", sort: (r) => num(r.t.unverified) + num(r.t.unplanned) },
  { key: "apis", label: () => "APIs", num: true, sort: (r) => num(r.t.verified_apis) },
  { key: "specproof", label: () => "Spec / Proof", num: true, sort: (r) => num(r.t.spec_all) + num(r.t.proof_all) },
  { key: "ratio", label: () => "S+P ×", num: true, sort: (r) => num(r.t.proof_to_exec_ratio), title: "(spec + proof) / verified exec LoC" },
  { key: "obl", label: () => "Oblig.", num: true, crateOnly: true, sort: (r) => num(r.crate.perf.verified), title: "Verus verified obligations" },
  { key: "rlimit", label: () => "rlimit", num: true, crateOnly: true, sort: (r) => num(r.crate.perf.rlimit) },
  { key: "tcb", label: () => "TCB", title: "TCB audit status · trusted items", crateOnly: true, sort: (r) => (r.crate.audit?.hits?.length ?? 0) + (auditStatus(r.crate) === "fail" ? 1e6 : 0) },
  { key: "bugs", label: () => "Bugs", num: true, title: "Upstream defects", crateOnly: true, sort: (r) => r.crate.bugs.length },
  { key: "last", label: () => "Δ last", num: true, crateOnly: true, sort: (r) => num(lastDelta(r.crate)?.verified_exec), title: "Verified-LoC change in the crate's latest commit" },
];

function cell(col, r, maxBudget) {
  const t = r.t;
  const isCrate = r.kind === "crate";
  switch (col.key) {
    case "name": {
      if (isCrate) {
        const open = state.expanded.has(r.name);
        return `<span class="name-cell"><button type="button" class="toggle" data-toggle="${esc(r.name)}" aria-expanded="${open}" aria-label="Show files">▶</button>
          <i class="dot ${auditStatus(r.crate)}"></i><button type="button" class="link-btn" data-scope="${esc(r.name)}">${esc(r.name)}</button></span>`;
      }
      return `<span class="name-cell mono">${esc(r.name)}</span>`;
    }
    case "status": {
      if (!num(t.budget)) return `<span class="muted" style="font-size:11.5px">spec / proof only</span>`;
      const w = state.barMode === "size" ? Math.max(2, (100 * num(t.budget)) / maxBudget) : 100;
      return `<div class="cov"><div class="bar-track">${statusBar(t, w)}</div><span class="pct-strong">${pct(t.verified_exec, t.budget)}</span></div>`;
    }
    case "budget":
      return num(t.budget) ? `${fmt(t.verified_exec)} <span class="muted">/ ${fmt(t.budget)}</span>` : "—";
    case "remaining": {
      const v = num(t.unverified) + num(t.unplanned);
      return v ? fmt(v) : `<span class="muted">0</span>`;
    }
    case "apis":
      return num(t.mainline_apis) ? `${fmt(t.verified_apis)} <span class="muted">/ ${fmt(t.mainline_apis)}</span>` : `<span class="muted">—</span>`;
    case "specproof":
      return `${fmt(num(t.spec_all))} <span class="muted">/</span> ${fmt(num(t.proof_all))}`;
    case "ratio":
      return num(t.verified_exec) ? `${num(t.proof_to_exec_ratio).toFixed(2)}` : `<span class="muted">—</span>`;
    case "obl":
      return isCrate ? fmt(r.crate.perf.verified) : "";
    case "rlimit":
      return isCrate ? fmtCompact(r.crate.perf.rlimit) : "";
    case "tcb": {
      if (!isCrate) return "";
      const st = auditStatus(r.crate);
      const n = r.crate.audit?.hits?.length ?? 0;
      return `<span class="badge ${st}" title="TCB audit ${st}, ${n} trusted items">${st === "pass" ? "✓" : st === "fail" ? "✗" : "?"} ${n}</span>`;
    }
    case "bugs":
      return isCrate ? (r.crate.bugs.length ? `<span class="badge warn">${r.crate.bugs.length}</span>` : `<span class="muted">0</span>`) : "";
    case "last":
      return isCrate ? deltaSpan(lastDelta(r.crate)?.verified_exec ?? null) : "";
    default:
      return "";
  }
}

function renderCoverageTable() {
  const crate = currentCrate();
  const cols = COLUMNS.filter((c) => !(crate && c.crateOnly));
  const sortCol = cols.find((c) => c.key === state.sort.key && c.sort) ?? cols.find((c) => c.key === "budget");
  const cmp = (a, b) => {
    const va = sortCol.sort(a);
    const vb = sortCol.sort(b);
    const r = sortCol.str ? String(va).localeCompare(String(vb)) : va - vb;
    return r * state.sort.dir || a.name.localeCompare(b.name);
  };

  let top;
  if (crate) {
    top = fileRows(crate).sort(cmp);
  } else {
    top = DATA.crates.filter(matchesFilter).map((c) => ({ kind: "crate", name: c.name, t: c.t, crate: c })).sort(cmp);
  }
  const maxBudget = Math.max(1, ...top.map((r) => num(r.t.budget)));

  const rowHtml = (r) =>
    `<tr class="row-${r.kind}" data-row="${esc(r.kind === "crate" ? r.name : `${r.crate.name}/${r.name}`)}">${cols
      .map((c) => `<td class="${c.num ? "num" : ""} ${c.cls ?? ""}">${cell(c, r, maxBudget)}</td>`)
      .join("")}</tr>`;

  const rows = [];
  const rowIndex = [];
  for (const r of top) {
    rows.push(rowHtml(r));
    rowIndex.push(r);
    if (r.kind === "crate" && state.expanded.has(r.name)) {
      for (const f of fileRows(r.crate)) {
        rows.push(rowHtml(f));
        rowIndex.push(f);
      }
    }
  }

  const head = cols
    .map((c) => {
      const active = c.key === sortCol.key;
      const arrow = active ? `<span class="arrow">${state.sort.dir > 0 ? "▲" : "▼"}</span>` : "";
      return `<th class="${c.num ? "num" : ""} ${c.sort ? "sortable" : ""}" ${c.sort ? `data-sort="${c.key}"` : ""} ${c.title ? `title="${esc(c.title)}"` : ""} ${active ? `aria-sort="${state.sort.dir > 0 ? "ascending" : "descending"}"` : ""}>${esc(c.label())}${arrow}</th>`;
    })
    .join("");

  let foot = "";
  if (!crate && top.length > 1) {
    const list = top.map((r) => r.crate);
    const t = sumRows(list.map((c) => c.t), TOTAL_KEYS);
    t.proof_to_exec_ratio = t.verified_exec ? (t.spec_all + t.proof_all) / t.verified_exec : 0;
    const perf = sumRows(list.map((c) => c.perf), PERF_KEYS);
    const bugs = list.reduce((a, c) => a + c.bugs.length, 0);
    const hits = list.reduce((a, c) => a + (c.audit?.hits?.length ?? 0), 0);
    const pass = list.filter((c) => auditStatus(c) === "pass").length;
    const sumRow = { kind: "sum", name: "Σ", t };
    foot = `<tfoot><tr>${cols
      .map((c) => {
        let v;
        if (c.key === "name") v = `Σ ${top.length} crates`;
        else if (c.key === "obl") v = fmt(perf.verified);
        else if (c.key === "rlimit") v = fmtCompact(perf.rlimit);
        else if (c.key === "tcb") v = `${pass}/${list.length} · ${hits}`;
        else if (c.key === "bugs") v = fmt(bugs);
        else if (c.key === "last") v = "";
        else if (c.key === "status") v = cell(c, { kind: "sum", t }, 1).replace(/bar-track/, "bar-track sum");
        else v = cell(c, sumRow, 1);
        return `<td class="${c.num ? "num" : ""}">${v}</td>`;
      })
      .join("")}</tr></tfoot>`;
  }

  const host = $("coverage-table");
  host.innerHTML = top.length
    ? `<table><thead><tr>${head}</tr></thead><tbody>${rows.join("")}</tbody>${foot}</table>`
    : `<div class="empty">No crates match “${esc(state.filter)}”.</div>`;

  // Tooltips on rows (status bars + name).
  host.querySelectorAll("tbody tr").forEach((tr, i) => {
    const r = rowIndex[i];
    const title = r.kind === "crate" ? r.name : `${r.crate.name}/${r.name}`;
    const bar = tr.querySelector(".bar-track");
    if (bar) bindTip(bar, () => statusTip(title, r.t));
  });

  $("table-heading").textContent = crate ? `Coverage by file · ${crate.name}` : "Coverage by crate";
  $("table-note").textContent = crate
    ? `${Object.keys(crate.files).length} files. Budget = mainline executable LoC (excluding inline #[cfg(test)] code).`
    : `${top.length} crates. Expand ▶ for files; click a crate name to focus every panel on it.`;
}

/* ================================================================ Treemap */

function squarify(sizes, rect) {
  const total = sizes.reduce((a, b) => a + b, 0);
  if (total <= 0 || rect.w <= 0 || rect.h <= 0) return [];
  const area = rect.w * rect.h;
  const rest = sizes.map((v) => (v * area) / total);
  const out = [];
  let b = { ...rect };
  const worst = (row, side) => {
    if (!row.length || side <= 0) return Infinity;
    const s = row.reduce((a, v) => a + v, 0);
    const min = Math.min(...row);
    if (min <= 0) return Infinity;
    return Math.max((side * side * Math.max(...row)) / (s * s), (s * s) / (side * side * min));
  };
  while (rest.length) {
    const row = [rest.shift()];
    const side = Math.min(b.w, b.h);
    while (rest.length) {
      const next = row.concat(rest[0]);
      if (worst(next, side) > worst(row, side)) break;
      row.push(rest.shift());
    }
    const sum = row.reduce((a, v) => a + v, 0);
    if (b.w >= b.h) {
      const rw = sum / b.h;
      let y = b.y;
      for (const sz of row) {
        const h = sz / rw;
        out.push({ x: b.x, y, w: rw, h });
        y += h;
      }
      b = { x: b.x + rw, y: b.y, w: b.w - rw, h: b.h };
    } else {
      const rh = sum / b.w;
      let x = b.x;
      for (const sz of row) {
        const w = sz / rh;
        out.push({ x, y: b.y, w, h: rh });
        x += w;
      }
      b = { x: b.x, y: b.y + rh, w: b.w, h: b.h - rh };
    }
  }
  return out;
}

/** Area weights: proportional, or square-root "balanced" with a floor so small crates stay visible. */
function weights(values) {
  const f = state.areaMode === "balanced" ? Math.sqrt : (v) => v;
  const w = values.map((v) => f(Math.max(0, v)));
  const total = w.reduce((a, b) => a + b, 0);
  const floor = state.areaMode === "balanced" ? total * 0.035 : 0;
  return w.map((v) => Math.max(v, floor));
}

function renderTreemap() {
  const host = $("treemap");
  host.replaceChildren();
  const W = host.clientWidth;
  const H = host.clientHeight;
  const crate = currentCrate();

  const crates = (crate ? [crate] : DATA.crates.filter(matchesFilter)).filter((c) => num(c.t.budget) > 0);
  const groups = crates
    .map((c) => ({
      crate: c,
      children: Object.entries(c.files)
        .filter(([, t]) => num(t.budget) > 0)
        .map(([name, t]) => ({ name, t }))
        .sort((a, b) => b.t.budget - a.t.budget || a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => b.crate.t.budget - a.crate.t.budget || a.crate.name.localeCompare(b.crate.name));

  $("treemap-heading").textContent = crate ? `Treemap · ${crate.name}` : "Treemap";
  $("treemap-note").textContent =
    state.areaMode === "balanced"
      ? "Area ∝ √budget (small crates stay legible). Fill shows verification status."
      : "Area ∝ mainline executable-LoC budget. Fill shows verification status.";

  if (!W || !H || !groups.length) {
    host.innerHTML = `<div class="chart-empty">No executable code budget in scope.</div>`;
    return;
  }

  const groupRects = squarify(weights(groups.map((g) => g.crate.t.budget)), { x: 0, y: 0, w: W, h: H });
  const GAP = 3;
  const HEADER = 20;

  groups.forEach((group, gi) => {
    const gr = groupRects[gi];
    const box = { x: gr.x + GAP / 2, y: gr.y + GAP / 2, w: Math.max(0, gr.w - GAP), h: Math.max(0, gr.h - GAP) };
    if (box.w < 6 || box.h < 6) return;
    const c = group.crate;
    const vertical = box.w < 90 && box.h > box.w * 1.4;

    const gEl = document.createElement("div");
    gEl.className = `tm-group${vertical ? " vertical" : ""}`;
    Object.assign(gEl.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });

    const head = document.createElement("div");
    head.className = "tm-header";
    head.tabIndex = 0;
    head.setAttribute("role", "button");
    head.innerHTML = `<span>${esc(c.name)}</span><b>${pct(c.t.verified_exec, c.t.budget, 0)}</b>`;
    if (vertical) Object.assign(head.style, { left: "0px", top: "0px", width: `${HEADER}px`, height: "100%" });
    else Object.assign(head.style, { left: "0px", top: "0px", width: "100%", height: `${HEADER}px` });
    bindTip(head, () => statusTip(c.name, c.t, `<div class="tt-note">${crate ? "" : "Click to focus this crate"}</div>`));
    const select = () => !crate && setScope(c.name);
    head.addEventListener("click", select);
    head.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), select()));
    gEl.append(head);

    const inner = vertical
      ? { x: HEADER + 1, y: 1, w: Math.max(0, box.w - HEADER - 3), h: Math.max(0, box.h - 4) }
      : { x: 1, y: HEADER + 1, w: Math.max(0, box.w - 4), h: Math.max(0, box.h - HEADER - 3) };
    const cellRects = squarify(weights(group.children.map((f) => f.t.budget)), inner);

    group.children.forEach((child, ci) => {
      const cr = cellRects[ci];
      if (!cr) return;
      const cellEl = document.createElement("div");
      cellEl.className = "tm-cell";
      cellEl.tabIndex = 0;
      Object.assign(cellEl.style, {
        left: `${cr.x + 1}px`,
        top: `${cr.y + 1}px`,
        width: `${Math.max(0, cr.w - 2)}px`,
        height: `${Math.max(0, cr.h - 2)}px`,
      });
      bindTip(cellEl, () => statusTip(`${c.name}/${child.name}`, child.t));
      cellEl.addEventListener("click", select);
      for (const st of STATUS.slice().reverse()) {
        const v = num(child.t[st.key]);
        if (!v) continue;
        const band = document.createElement("div");
        band.className = "tm-band";
        band.style.flex = `${v} 0 0`;
        band.style.background = st.color;
        cellEl.append(band);
      }
      if (cr.w >= 44 && cr.h >= 22) {
        const lbl = document.createElement("div");
        lbl.className = "tm-label";
        lbl.innerHTML = `<span>${esc(child.name)}</span>${cr.h >= 40 ? `<small>${pct(child.t.verified_exec, child.t.budget)} · ${fmt(child.t.budget)}</small>` : ""}`;
        cellEl.append(lbl);
      }
      gEl.append(cellEl);
    });
    host.append(gEl);
  });
}

/* ========================================================= History charts */

function deltaValue(ev, key) {
  const d = ev.delta ?? {};
  if (key === "spec_proof") return d.spec_all == null && d.proof_all == null ? null : num(d.spec_all) + num(d.proof_all);
  return d[key] ?? null;
}

function fileParts(f) {
  const parts = [];
  if (f.verified_exec) parts.push(`${signed(f.verified_exec)} exec`);
  if (f.trusted) parts.push(`${signed(f.trusted)} trust`);
  if (f.spec_all) parts.push(`${signed(f.spec_all)} spec`);
  if (f.proof_all) parts.push(`${signed(f.proof_all)} proof`);
  if (f.verified_apis) parts.push(`${signed(f.verified_apis)} API`);
  return parts.join(" · ");
}

function commitTooltipHtml(ev) {
  const d = ev.delta ?? {};
  const t = ev.totals ?? {};
  const files = (ev.file_deltas ?? [])
    .slice(0, 6)
    .map((f) => `<div class="tt-note mono">${esc(f.file)}: ${esc(fileParts(f))}</div>`)
    .join("");
  const more = (ev.file_deltas?.length ?? 0) > 6 ? `<div class="tt-note">+${ev.file_deltas.length - 6} more files</div>` : "";
  return `
    <strong>${esc(ev.crateName)} · ${esc(shortSha(ev.sha))} · ${esc(shortDate(ev.date))}</strong>
    <div>${esc(ev.subject || "(no subject)")}</div>
    <div class="tt-note">${esc(ev.author || "unknown")}${ev.is_initial ? " · initial baseline" : ""}</div>
    <div class="tt-sep"></div>
    <div class="tt-row"><span class="tt-left">Δ verified LoC</span><b>${esc(signed(d.verified_exec))}</b></div>
    <div class="tt-row"><span class="tt-left">Δ spec / proof</span><b>${esc(signed(d.spec_all))} / ${esc(signed(d.proof_all))}</b></div>
    <div class="tt-row"><span class="tt-left">Δ APIs</span><b>${esc(signed(d.verified_apis))}</b></div>
    <div class="tt-row"><span class="tt-left">Δ rlimit</span><b>${esc(signed(d.rlimit))}</b></div>
    <div class="tt-sep"></div>
    <div class="tt-row"><span class="tt-left">${state.scope ? "Crate" : "Workspace"} verified</span><b>${fmt(t.verified_exec)} / ${fmt(t.budget)} (${pct(t.verified_exec, t.budget)})</b></div>
    ${files}${more}
    ${commitUrl(ev.repo_url, ev.sha) ? `<div class="tt-note">Click to open commit on GitHub ↗</div>` : ""}`;
}

/** Indices whose x-axis labels fit without colliding; always keeps the last one. */
function labelIndices(xs, minGap) {
  const keep = new Set();
  let lastX = -Infinity;
  for (let i = 0; i < xs.length; i++) {
    if (xs[i] - lastX >= minGap) {
      keep.add(i);
      lastX = xs[i];
    }
  }
  const last = xs.length - 1;
  if (last >= 0 && !keep.has(last)) {
    const prev = Math.max(...[...keep]);
    if (xs[last] - xs[prev] < minGap) keep.delete(prev);
    keep.add(last);
  }
  return keep;
}

function xLabel(ev, x, y, showCrate) {
  const sha = `<text x="${x}" y="${y}" text-anchor="middle" fill="var(--ink-3)" font-size="10.5" class="mono">${esc(shortSha(ev.sha))}</text>`;
  if (!showCrate) return sha;
  const name = ev.crateName.length > 12 ? `${ev.crateName.slice(0, 11)}…` : ev.crateName;
  return `${sha}<text x="${x}" y="${y + 12}" text-anchor="middle" fill="var(--ink-3)" font-size="10">${esc(name)}</text>`;
}

function bindCommitHits(host, events, selector, onEnter, onLeave) {
  host.querySelectorAll(selector).forEach((el) => {
    const idx = Number(el.dataset.idx);
    const ev = events[idx];
    const move = (e) => {
      onEnter?.(idx);
      showTooltip(commitTooltipHtml(ev), e.clientX, e.clientY);
    };
    el.addEventListener("pointerenter", move);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", () => {
      onLeave?.();
      hideTooltip();
    });
    el.addEventListener("click", () => {
      const url = commitUrl(ev.repo_url, ev.sha);
      if (url) window.open(url, "_blank", "noopener");
    });
  });
}

function renderTrendChart(events) {
  const host = $("trend-chart");
  if (!events.length) return void (host.innerHTML = `<div class="chart-empty">No commit history recorded yet.</div>`);
  const active = TREND_SERIES.filter((s) => state.seriesActive[s.key]);
  if (!active.length) return void (host.innerHTML = `<div class="chart-empty">Select at least one metric above.</div>`);

  const showCrate = !state.scope && events.length <= 14;
  const W = host.clientWidth || 560;
  const H = host.clientHeight || 232;
  const pad = { l: 44, r: 16, t: 12, b: showCrate ? 36 : 24 };
  const pw = Math.max(80, W - pad.l - pad.r);
  const ph = Math.max(60, H - pad.t - pad.b);
  const maxY = Math.max(1, ...events.flatMap((ev) => active.map((s) => num(ev.totals?.[s.key]))));
  const top = maxY * 1.1;
  const xAt = (i) => pad.l + (events.length === 1 ? pw / 2 : (i * pw) / (events.length - 1));
  const yAt = (v) => pad.t + ph - (v / top) * ph;

  const grid = [0, 0.25, 0.5, 0.75, 1]
    .map((f) => {
      const v = Math.round(top * f);
      const y = yAt(v);
      return `<line x1="${pad.l}" y1="${y}" x2="${W - pad.r}" y2="${y}" stroke="var(--grid)"/>
        <text x="${pad.l - 6}" y="${y + 4}" text-anchor="end" fill="var(--ink-3)" font-size="10.5">${esc(fmtCompact(v))}</text>`;
    })
    .join("");
  const keep = labelIndices(events.map((_, i) => xAt(i)), showCrate ? 78 : 56);
  const labels = events
    .map((ev, i) => (keep.has(i) ? xLabel(ev, xAt(i), H - pad.b + 14, showCrate) : ""))
    .join("");
  const dotR = events.length > 40 ? 2 : 3.5;
  const lines = active
    .map((s) => {
      const pts = events.map((ev, i) => `${xAt(i).toFixed(1)},${yAt(num(ev.totals?.[s.key])).toFixed(1)}`);
      const dots = events.length <= 80
        ? pts.map((p) => {
            const [x, y] = p.split(",");
            return `<circle cx="${x}" cy="${y}" r="${dotR}" fill="${s.color}" stroke="var(--surface)" stroke-width="1.5"/>`;
          }).join("")
        : "";
      const path = events.length > 1
        ? `<polyline fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${pts.join(" ")}"/>`
        : "";
      return path + dots;
    })
    .join("");
  const bw = events.length === 1 ? pw : pw / (events.length - 1);
  const hits = events
    .map((ev, i) => {
      const x = Math.max(pad.l - 6, xAt(i) - bw / 2);
      const w = Math.min(W - pad.r + 6 - x, bw);
      return `<rect class="hit" data-idx="${i}" x="${x.toFixed(1)}" y="${pad.t}" width="${Math.max(6, w).toFixed(1)}" height="${ph}" fill="transparent" style="cursor:${commitUrl(ev.repo_url, ev.sha) ? "pointer" : "default"}"/>`;
    })
    .join("");

  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${grid}
    <line x1="${pad.l}" y1="${pad.t + ph}" x2="${W - pad.r}" y2="${pad.t + ph}" stroke="var(--border)"/>
    ${labels}${lines}
    <line class="guide" x1="0" y1="${pad.t}" x2="0" y2="${pad.t + ph}" stroke="var(--ink-3)" stroke-dasharray="3 3" visibility="hidden"/>
    ${hits}</svg>`;
  const guide = host.querySelector(".guide");
  bindCommitHits(
    host,
    events,
    ".hit",
    (i) => {
      guide.setAttribute("x1", xAt(i));
      guide.setAttribute("x2", xAt(i));
      guide.setAttribute("visibility", "visible");
    },
    () => guide.setAttribute("visibility", "hidden"),
  );
}

function renderDeltaChart(events) {
  const host = $("delta-chart");
  if (!events.length) return void (host.innerHTML = `<div class="chart-empty">No commit history recorded yet.</div>`);
  const metric = DELTA_METRICS.find((m) => m.key === state.deltaMetric) ?? DELTA_METRICS[0];
  const values = events.map((ev) => deltaValue(ev, metric.key));
  const nums = values.map(num);
  const maxPos = Math.max(0, ...nums);
  const minNeg = Math.min(0, ...nums);

  const showCrate = !state.scope && events.length <= 14;
  const W = host.clientWidth || 560;
  const H = host.clientHeight || 232;
  const pad = { l: 44, r: 10, t: 16, b: showCrate ? 36 : 24 };
  const pw = Math.max(80, W - pad.l - pad.r);
  const ph = Math.max(60, H - pad.t - pad.b);
  const topVal = maxPos > 0 ? maxPos * 1.15 : minNeg < 0 ? Math.abs(minNeg) * 0.15 : 1;
  const botVal = minNeg < 0 ? minNeg * 1.15 : 0;
  const range = Math.max(1e-9, topVal - botVal);
  const yAt = (v) => pad.t + ((topVal - v) / range) * ph;
  const zeroY = yAt(0);

  const ticks = minNeg < 0 ? [botVal, 0, topVal] : [0, topVal / 2, topVal];
  const grid = ticks
    .map((v) => {
      const y = yAt(v);
      return `<line x1="${pad.l}" y1="${y}" x2="${W - pad.r}" y2="${y}" stroke="${v === 0 ? "var(--ink-3)" : "var(--grid)"}"/>
        <text x="${pad.l - 6}" y="${y + 4}" text-anchor="end" fill="var(--ink-3)" font-size="10.5">${esc(fmtCompact(Math.round(v)))}</text>`;
    })
    .join("");

  const slot = pw / events.length;
  const barW = Math.max(2, Math.min(44, slot * 0.66));
  const keep = labelIndices(events.map((_, i) => pad.l + slot * (i + 0.5)), showCrate ? 78 : 56);
  const showValues = slot >= 30;
  const bars = events
    .map((ev, i) => {
      const raw = values[i];
      const v = num(raw);
      const cx = pad.l + slot * (i + 0.5);
      const y = v >= 0 ? yAt(v) : zeroY;
      const h = Math.max(v === 0 ? 1.5 : 2, Math.abs(yAt(v) - zeroY));
      const good = metric.invert ? v <= 0 : v >= 0;
      const fill = raw == null ? "var(--grid)" : good ? metric.color : "var(--bad)";
      const lbl = keep.has(i) ? xLabel(ev, cx, H - pad.b + 14, showCrate) : "";
      const valText = showValues && raw != null && v !== 0
        ? `<text x="${cx}" y="${v >= 0 ? y - 4 : y + h + 11}" text-anchor="middle" fill="var(--ink-2)" font-size="10.5" font-weight="600">${esc(v > 0 ? `+${fmtCompact(v)}` : fmtCompact(v))}</text>`
        : "";
      return `<g>${lbl}<rect x="${(cx - barW / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(3, barW / 3)}" fill="${fill}"/>${valText}
        <rect class="hit" data-idx="${i}" x="${(pad.l + slot * i).toFixed(1)}" y="${pad.t}" width="${slot.toFixed(1)}" height="${ph}" fill="transparent" style="cursor:${commitUrl(ev.repo_url, ev.sha) ? "pointer" : "default"}"/></g>`;
    })
    .join("");

  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${grid}${bars}</svg>`;
  bindCommitHits(host, events, ".hit");
}

function renderLedger(events) {
  const crate = currentCrate();
  $("ledger-title").textContent = `Commit ledger · ${events.length} commit${events.length === 1 ? "" : "s"}`;
  const host = $("commit-ledger");
  if (!events.length) return void (host.innerHTML = `<div class="empty">No commits recorded.</div>`);

  const rows = events
    .slice()
    .reverse()
    .map((ev) => {
      const url = commitUrl(ev.repo_url, ev.sha);
      const sha = url
        ? `<a class="mono" href="${esc(url)}" target="_blank" rel="noopener">${esc(shortSha(ev.sha))}</a>`
        : `<span class="mono">${esc(shortSha(ev.sha))}</span>`;
      const d = ev.delta ?? {};
      const t = ev.totals ?? {};
      const files = ev.file_deltas ?? [];
      const pills = files.length
        ? `<div class="file-pills">${files
            .slice(0, 4)
            .map((f) => `<span class="file-pill"><span class="mono">${esc(f.file)}</span> ${esc(fileParts(f))}</span>`)
            .join("")}${files.length > 4 ? `<span class="file-pill">+${files.length - 4} files</span>` : ""}</div>`
        : "";
      return `<tr>
        <td>${sha}</td>
        ${crate ? "" : `<td><button type="button" class="link-btn crate-tag" data-scope="${esc(ev.crateName)}">${esc(ev.crateName)}</button></td>`}
        <td class="mono">${esc(shortDate(ev.date))}</td>
        <td class="wrap-cell"><div class="commit-sub">${esc(ev.subject || "(snapshot)")}${ev.is_initial ? `<span class="init-tag">init</span>` : ""}</div>${pills}</td>
        <td class="num">${deltaSpan(d.verified_exec ?? null)}</td>
        <td class="num">${deltaSpan(d.spec_all ?? null)} / ${deltaSpan(d.proof_all ?? null)}</td>
        <td class="num">${deltaSpan(d.verified_apis ?? null)}</td>
        <td class="num">${deltaSpan(d.rlimit ?? null, true)}</td>
        <td class="num"><b>${pct(t.verified_exec, t.budget)}</b> <span class="muted">${fmt(t.verified_exec)}/${fmt(t.budget)}</span></td>
      </tr>`;
    })
    .join("");

  host.innerHTML = `<table><thead><tr>
    <th>Commit</th>${crate ? "" : "<th>Crate</th>"}<th>Date</th><th>Subject &amp; changed files</th>
    <th class="num">Δ Verified</th><th class="num">Δ Spec / Proof</th><th class="num">Δ APIs</th><th class="num">Δ rlimit</th>
    <th class="num">${crate ? "Crate" : "Workspace"} verified</th>
  </tr></thead><tbody>${rows}</tbody></table>`;
}

function renderHistoryControls() {
  $("trend-series-toggles").innerHTML = TREND_SERIES.map(
    (s) => `<button type="button" class="chip ${state.seriesActive[s.key] ? "active" : "inactive"}" data-series="${esc(s.key)}" aria-pressed="${state.seriesActive[s.key]}">
      <i class="swatch" style="background:${s.color}"></i>${esc(s.name)}</button>`,
  ).join("");
  $("delta-metric-tabs").innerHTML = DELTA_METRICS.map(
    (m) => `<button type="button" class="chip ${state.deltaMetric === m.key ? "active" : ""}" data-metric="${esc(m.key)}" aria-pressed="${state.deltaMetric === m.key}">${esc(m.label)}</button>`,
  ).join("");
}

function renderHistory() {
  renderHistoryControls();
  const events = scopedEvents();
  renderTrendChart(events);
  renderDeltaChart(events);
  renderLedger(events);
}

/* ========================================================= Detail panels */

function table(headers, rows, empty) {
  if (!rows.length) return `<div class="empty">${esc(empty)}</div>`;
  return `<table><thead><tr>${headers.map((h) => `<th class="${h.num ? "num" : ""}">${esc(h.label)}</th>`).join("")}</tr></thead>
    <tbody>${rows.join("")}</tbody></table>`;
}

function renderDetails() {
  const list = scopedCrates();
  const multi = !state.scope;
  const crateCell = (name) =>
    multi ? `<td><button type="button" class="link-btn crate-tag" data-scope="${esc(name)}">${esc(name)}</button></td>` : "";
  const crateHead = multi ? [{ label: "Crate" }] : [];

  // SMT modules
  const mods = list
    .flatMap((c) => (c.modules ?? []).map((m) => ({ ...m, crate: c.name })))
    .sort((a, b) => num(b.rlimit) - num(a.rlimit));
  const maxR = Math.max(1, ...mods.map((m) => num(m.rlimit)));
  const totalMs = list.reduce((a, c) => a + num(c.perf.smt_run_ms), 0);
  $("smt-count").textContent = `${mods.length} modules · ${fmt(totalMs)} ms`;
  $("smt-modules").innerHTML = table(
    [{ label: "Module" }, ...crateHead, { label: "Share" }, { label: "rlimit", num: true }, { label: "ms", num: true }],
    mods.map(
      (m) => `<tr><td class="mono">${esc(m.module)}</td>${crateCell(m.crate)}
        <td style="width:22%"><div class="mod-bar" style="width:${((100 * num(m.rlimit)) / maxR).toFixed(1)}%"></div></td>
        <td class="num">${fmtCompact(m.rlimit)}</td><td class="num">${fmt(m.ms)}</td></tr>`,
    ),
    "No SMT module timings recorded.",
  );

  // TCB inventory
  const hits = list.flatMap((c) => (c.audit?.hits ?? []).map((h) => ({ ...h, crate: c.name })));
  const denied = hits.filter((h) => !h.allowed).length;
  const missing = list.filter((c) => !c.audit).length;
  $("tcb-count").textContent = `${hits.length} items${denied ? ` · ${denied} denied` : ""}${missing ? ` · ${missing} unaudited` : ""}`;
  hits.sort((a, b) => Number(a.allowed) - Number(b.allowed) || a.crate.localeCompare(b.crate) || String(a.file).localeCompare(String(b.file)) || num(a.line) - num(b.line));
  DETAIL.tcb = hits;
  $("tcb-inventory").innerHTML = table(
    [...crateHead, { label: "Location" }, { label: "Kind" }, { label: "Decision" }, { label: "Reason" }, { label: "" }],
    hits.map(
      (h, i) => `<tr class="clickable" tabindex="0" data-detail="tcb" data-idx="${i}" aria-label="Show TCB item ${esc(`${h.file}:${h.line}`)}">${crateCell(h.crate)}
        <td class="mono">${esc(`${h.file}:${h.line}`)}</td>
        <td>${esc(h.kind)}</td><td><span class="badge ${h.allowed ? "pass" : "fail"}">${h.allowed ? "allow" : "deny"}</span></td>
        <td class="clip">${esc(h.reason ?? "")}</td><td class="chev">›</td></tr>`,
    ),
    missing === list.length ? "No TCB audit report." : "No trusted items — the TCB is empty.",
  );

  // Defects
  const bugs = list
    .flatMap((c) => c.bugs.map((b) => ({ ...b, crateName: c.name })))
    .sort((a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9) || String(a.id).localeCompare(String(b.id)));
  $("bugs-count").textContent = `${bugs.length}`;
  DETAIL.bugs = bugs;
  $("defects").innerHTML = table(
    [...crateHead, { label: "ID" }, { label: "Severity" }, { label: "Summary" }, { label: "" }],
    bugs.map(
      (b, i) => `<tr class="clickable" tabindex="0" data-detail="bugs" data-idx="${i}" aria-label="Show defect ${esc(b.id)}">${crateCell(b.crateName)}
        <td class="mono">${esc(b.id)}</td>
        <td><span class="badge ${sevClass(b.severity)}" title="${esc(b.status)}">${esc(b.severity)}</span></td>
        <td class="clip">${esc(b.summary)}</td><td class="chev">›</td></tr>`,
    ),
    "No upstream defects recorded.",
  );
}

/* ================================================================== Modal */

const DETAIL = { tcb: [], bugs: [] };
const modal = { kind: null, index: 0 };
const sevClass = (s) => (s === "critical" || s === "high" ? "fail" : s === "medium" ? "warn" : "neutral");

/** GitHub blob link for a repo-relative path, pinned to the crate's latest recorded commit. */
function sourceUrl(crateName, location) {
  const crate = DATA.crates.find((c) => c.name === crateName);
  const base = safeGithub(crate?.repo_url);
  const sha = crate?.commits.at(-1)?.sha;
  const m = /^([\w./-]+?)(?::(\d+))?(?:[,:].*)?$/.exec(String(location ?? ""));
  if (!base || !m || m[1].includes("..") || typeof sha !== "string" || !/^[0-9a-f]{7,40}$/i.test(sha)) return null;
  return `${base}/blob/${sha}/${m[1]}${m[2] ? `#L${m[2]}` : ""}`;
}

function field(label, value, opts = {}) {
  if (value == null || value === "") return "";
  return `<div class="mf${opts.wide ? " wide" : ""}"><dt>${esc(label)}</dt><dd${opts.mono ? ' class="mono"' : ""}>${opts.html ? value : esc(value)}</dd></div>`;
}

function locationHtml(crateName, location) {
  const url = sourceUrl(crateName, location);
  return url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(location)} ↗</a>` : esc(location);
}

const MODAL_VIEWS = {
  bugs: (b) => ({
    eyebrow: `Upstream defect · ${b.crateName}`,
    title: `<span class="mono">${esc(b.id)}</span> <span class="badge ${sevClass(b.severity)}">${esc(b.severity)}</span> <span class="badge neutral">${esc(b.status)}</span>`,
    body: `<p class="modal-lead">${esc(b.summary)}</p>
      <dl class="mgrid">
        ${field("Verified crate", b.crateName)}
        ${field("Upstream", [b.crate, b.upstream_version].filter(Boolean).join(" "))}
        ${field("Location", locationHtml(b.crateName, b.location), { html: true, mono: true, wide: true })}
      </dl>
      ${b.witness ? `<h4>Witness</h4><pre class="code">${esc(b.witness)}</pre>` : ""}`,
  }),
  tcb: (h) => ({
    eyebrow: `TCB item · ${h.crate}`,
    title: `<span class="mono">${esc(`${h.file}:${h.line}`)}</span> <span class="badge ${h.allowed ? "pass" : "fail"}">${h.allowed ? "allow" : "deny"}</span>`,
    body: `<dl class="mgrid">
        ${field("Crate", h.crate)}
        ${field("Kind", h.kind)}
        ${field("Source", locationHtml(h.crate, `${h.file}:${h.line}`), { html: true, mono: true, wide: true })}
      </dl>
      ${h.context ? `<h4>Code</h4><pre class="code">${esc(h.context)}</pre>` : ""}
      <h4>Justification</h4><p class="modal-text">${esc(h.reason || (h.allowed ? "—" : "Not covered by an allow-list entry."))}</p>`,
  }),
};

function renderModal() {
  const items = DETAIL[modal.kind] ?? [];
  const item = items[modal.index];
  if (!item) return closeModal();
  const view = MODAL_VIEWS[modal.kind](item);
  $("modal-eyebrow").textContent = view.eyebrow;
  $("modal-title").innerHTML = view.title;
  $("modal-body").innerHTML = view.body;
  $("modal-pos").textContent = `${modal.index + 1} / ${items.length}`;
  $("modal-prev").disabled = modal.index === 0;
  $("modal-next").disabled = modal.index === items.length - 1;
}

function openModal(kind, index) {
  modal.kind = kind;
  modal.index = index;
  hideTooltip();
  renderModal();
  const dlg = $("detail-modal");
  if (!dlg.open) dlg.showModal();
}

function closeModal() {
  const dlg = $("detail-modal");
  if (dlg.open) dlg.close();
}

function stepModal(dir) {
  const items = DETAIL[modal.kind] ?? [];
  const next = modal.index + dir;
  if (next < 0 || next >= items.length) return;
  modal.index = next;
  renderModal();
}

function wireModal() {
  const dlg = $("detail-modal");
  $("modal-close").addEventListener("click", closeModal);
  $("modal-prev").addEventListener("click", () => stepModal(-1));
  $("modal-next").addEventListener("click", () => stepModal(1));
  // Click on the backdrop (outside the panel) closes the dialog.
  dlg.addEventListener("click", (e) => e.target === dlg && closeModal());
  dlg.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") stepModal(-1);
    if (e.key === "ArrowRight") stepModal(1);
  });
  dlg.addEventListener("close", () => {
    const row = document.querySelector(`tr[data-detail="${modal.kind}"][data-idx="${modal.index}"]`);
    row?.focus();
  });
}

/* ============================================================== Controls */

function renderSegs() {
  const seg = (host, options, current) =>
    ($(host).innerHTML = options
      .map(([key, label]) => `<button type="button" data-value="${key}" aria-pressed="${key === current}">${esc(label)}</button>`)
      .join(""));
  seg("bar-mode", [["share", "Share"], ["size", "Size"]], state.barMode);
  seg("area-mode", [["balanced", "Balanced"], ["loc", "Proportional"]], state.areaMode);
  $("bar-mode").title = "Share: each bar is 100% of its budget. Size: bar length ∝ budget.";
  $("status-legend").innerHTML = STATUS.map(
    (st) => `<span class="legend-item"><i class="swatch" style="background:${st.color}"></i>${esc(st.name)}</span>`,
  ).join("");
}

function wireEvents() {
  document.addEventListener("click", (e) => {
    const scopeBtn = e.target.closest("[data-scope]");
    if (scopeBtn) {
      setScope(scopeBtn.dataset.scope);
      return;
    }
    const detailRow = e.target.closest("tr[data-detail]");
    if (detailRow) {
      openModal(detailRow.dataset.detail, Number(detailRow.dataset.idx));
      return;
    }
    const toggle = e.target.closest("[data-toggle]");
    if (toggle) {
      const name = toggle.dataset.toggle;
      state.expanded.has(name) ? state.expanded.delete(name) : state.expanded.add(name);
      renderCoverageTable();
      return;
    }
    const sortTh = e.target.closest("th[data-sort]");
    if (sortTh) {
      const key = sortTh.dataset.sort;
      state.sort = state.sort.key === key ? { key, dir: -state.sort.dir } : { key, dir: key === "name" ? 1 : -1 };
      renderCoverageTable();
      return;
    }
    const series = e.target.closest("[data-series]");
    if (series) {
      state.seriesActive[series.dataset.series] = !state.seriesActive[series.dataset.series];
      renderHistory();
      return;
    }
    const metric = e.target.closest("[data-metric]");
    if (metric) {
      state.deltaMetric = metric.dataset.metric;
      renderHistory();
      return;
    }
    const segBtn = e.target.closest(".seg button");
    if (segBtn) {
      const group = segBtn.parentElement.id;
      if (group === "bar-mode") state.barMode = segBtn.dataset.value;
      if (group === "area-mode") state.areaMode = segBtn.dataset.value;
      savePrefs();
      renderSegs();
      group === "bar-mode" ? renderCoverageTable() : renderTreemap();
    }
  });

  $("filter").addEventListener("input", (e) => {
    state.filter = e.target.value.trim().toLowerCase();
    renderScopeBar();
    if (!state.scope) {
      renderCoverageTable();
      renderTreemap();
    }
  });

  document.addEventListener("keydown", (e) => {
    const row = e.target.closest?.("tr[data-detail]");
    if (row && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      openModal(row.dataset.detail, Number(row.dataset.idx));
    }
  });

  $("scope-list").addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const pills = [...$("scope-list").querySelectorAll(".scope-pill")];
    const i = pills.indexOf(document.activeElement);
    if (i < 0) return;
    const next = pills[(i + (e.key === "ArrowRight" ? 1 : -1) + pills.length) % pills.length];
    next.focus();
    e.preventDefault();
  });

  window.addEventListener("scroll", hideTooltip, { passive: true });
  document.addEventListener("scroll", hideTooltip, { passive: true, capture: true });

  window.addEventListener("hashchange", () => {
    readHash();
    renderAll();
  });

  let frame;
  window.addEventListener("resize", () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      renderTreemap();
      renderHistory();
    });
  });
}

/* ================================================================= Theme */

function initTheme() {
  const root = document.documentElement;
  const saved = localStorage.getItem("verikit-theme");
  const dark = saved ? saved === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "dark" : "light";
  const btn = $("theme-toggle");
  const sync = () => (btn.textContent = root.dataset.theme === "dark" ? "Light" : "Dark");
  sync();
  btn.addEventListener("click", () => {
    root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
    localStorage.setItem("verikit-theme", root.dataset.theme);
    sync();
  });
}

/* ============================================================= Bootstrap */

function renderAll() {
  renderScopeBar();
  renderScopeHead();
  renderKpis();
  renderCoverageTable();
  renderTreemap();
  renderHistory();
  renderDetails();
}

async function load() {
  initTheme();
  const data = window.VERIKIT_DATA ?? (await (await fetch("data.json")).json());
  const crates = (data.crates ?? []).map(({ config, repo_url, reports, commits }) => {
    const snap = reports?.["stats-snapshot"] ?? {};
    const perf = reports?.perf ?? {};
    return {
      name: config?.name ?? "(unnamed)",
      config: config ?? {},
      repo_url: repo_url ?? null,
      t: snap.totals ?? {},
      files: snap.files ?? {},
      perf: Object.fromEntries(PERF_KEYS.map((k) => [k, perf[k] ?? null])),
      modules: Array.isArray(perf.modules) ? perf.modules : [],
      audit: reports?.["tcb-audit"] ?? null,
      bugs: Array.isArray(reports?.bugs) ? reports.bugs : [],
      commits: Array.isArray(commits) ? commits : [],
    };
  });
  DATA = { crates, timeline: Array.isArray(data.timeline) ? data.timeline : [] };

  const gen = data.generated_at ? data.generated_at.replace("T", " ").replace("Z", " UTC") : "local";
  $("generated-meta").textContent = `${crates.length} crates · ${DATA.timeline.length} commits · updated ${gen}`;

  readHash();
  renderSegs();
  wireEvents();
  wireModal();
  renderAll();
}

load().catch((err) => {
  console.error(err);
  $("scope-head").textContent = `Cannot load reports: ${err.message}`;
});
