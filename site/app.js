"use strict";

const STATUS = [
  { key: "verified_exec", name: "Fully verified", color: "var(--tm-verified)" },
  { key: "trusted", name: "Trusted boundary", color: "var(--tm-trusted)" },
  { key: "unverified", name: "Unverified", color: "var(--tm-unverified)" },
  { key: "unplanned", name: "Unplanned", color: "var(--tm-unplanned)" },
];

const TREND_SERIES = [
  { key: "verified_exec", name: "Verified LoC", color: "var(--c-verified)", active: true },
  { key: "spec_all", name: "Spec LoC", color: "var(--c-spec)", active: true },
  { key: "proof_all", name: "Proof LoC", color: "var(--c-proof)", active: true },
  { key: "trusted", name: "Trusted LoC", color: "var(--c-trusted)", active: false },
  { key: "verified_apis", name: "Verified APIs", color: "var(--c-api)", active: false },
];

const DELTA_METRICS = [
  { key: "verified_exec", label: "Verified LoC", unit: "LoC", color: "var(--c-verified)" },
  { key: "spec_proof", label: "Spec + Proof", unit: "LoC", color: "var(--c-proof)" },
  { key: "verified_apis", label: "Verified APIs", unit: "APIs", color: "var(--c-api)" },
  { key: "rlimit", label: "SMT rlimit", unit: "rlimit", color: "var(--c-rlimit)" },
];

const esc = (s) =>
  String(s ?? "—").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]),
  );
const fmt = (n) => (n == null ? "—" : Number(n).toLocaleString("en-US"));
const fmtCompact = (n) =>
  n == null ? "—" : new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
const pct = (part, total) => (total ? `${((100 * part) / total).toFixed(1)}%` : "—");
const signed = (n) => (n == null ? "—" : `${n > 0 ? "+" : ""}${fmt(n)}`);
const shortDate = (s) => (s ? String(s).slice(0, 10) : "—");
const shortSha = (s) => (s ? String(s).slice(0, 7) : "—");
const safeGithub = (url) =>
  typeof url === "string" && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(url) ? url : null;
const commitUrl = (repoUrl, sha) => {
  const base = safeGithub(repoUrl);
  return base && typeof sha === "string" && /^[0-9a-f]{7,40}$/i.test(sha) ? `${base}/commit/${sha}` : null;
};

/* --------------------------------------------------------------- Tooltip */

const tipEl = () => document.getElementById("tooltip");

function showTooltip(html, x, y) {
  const el = tipEl();
  el.innerHTML = html;
  el.hidden = false;
  const m = 14;
  const left = Math.max(m, Math.min(x + m, window.innerWidth - el.offsetWidth - m));
  const top = Math.max(m, Math.min(y + m, window.innerHeight - el.offsetHeight - m));
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

function hideTooltip() {
  tipEl().hidden = true;
}

/* ---------------------------------------------------------------- Theme */

function initTheme() {
  const root = document.documentElement;
  const saved = localStorage.getItem("verikit-theme");
  const dark = saved ? saved === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "dark" : "light";
  const btn = document.getElementById("theme-toggle");
  const sync = () => {
    btn.textContent = root.dataset.theme === "dark" ? "Light" : "Dark";
  };
  sync();
  btn.addEventListener("click", () => {
    root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
    localStorage.setItem("verikit-theme", root.dataset.theme);
    sync();
  });
}

/* --------------------------------------------------------- Headline Tiles */

function renderTiles(crates, timeline) {
  const sum = (field) => crates.reduce((acc, c) => acc + (c[field] ?? 0), 0);
  const budget = sum("budget");
  const verifiedExec = sum("verified_exec");
  const specAll = sum("spec_all");
  const proofAll = sum("proof_all");
  const verifiedApis = sum("verified_apis");
  const mainlineApis = sum("mainline_apis");
  const verifiedFns = sum("verified");
  const rlimit = sum("rlimit");
  const auditPass = crates.filter((c) => c.audit?.passed).length;
  const bugCount = crates.reduce((acc, c) => acc + c.bugs.length, 0);
  const latest = timeline.length ? timeline[timeline.length - 1] : null;
  const latestDelta = latest?.delta ?? null;

  const deltaHtml = (val, unit, invert = false) => {
    if (val == null) return "";
    const cls = val === 0 ? "" : (invert ? val < 0 : val > 0) ? "up" : "down";
    return `<div class="tile-delta ${cls}">${esc(signed(val))} ${esc(unit)} in latest commit</div>`;
  };

  const ratio = verifiedExec ? ((specAll + proofAll) / verifiedExec).toFixed(2) : "0";
  const tiles = [
    {
      label: "Verified exec LoC",
      value: `${fmt(verifiedExec)} / ${fmt(budget)}`,
      sub: `${pct(verifiedExec, budget)} of mainline budget`,
      delta: deltaHtml(latestDelta?.verified_exec, "LoC"),
    },
    {
      label: "Verified public APIs",
      value: `${fmt(verifiedApis)} / ${fmt(mainlineApis)}`,
      sub: `${pct(verifiedApis, mainlineApis)} API coverage`,
      delta: deltaHtml(latestDelta?.verified_apis, "APIs"),
    },
    {
      label: "Spec & Proof LoC",
      value: `${fmt(specAll + proofAll)}`,
      sub: `${fmt(specAll)} spec · ${fmt(proofAll)} proof (${ratio}×)`,
      delta: deltaHtml(
        latestDelta ? (latestDelta.spec_all ?? 0) + (latestDelta.proof_all ?? 0) : null,
        "LoC",
      ),
    },
    {
      label: "Verus obligations",
      value: fmt(verifiedFns),
      sub: `${fmtCompact(rlimit)} total rlimit`,
      delta: deltaHtml(latestDelta?.verified, "fns"),
    },
    {
      label: "TCB audit",
      value: `${auditPass} / ${crates.length}`,
      sub: auditPass === crates.length ? "All crates passing" : "Violations present",
      delta: `<div class="tile-sub">${fmt(crates.reduce((a, c) => a + (c.audit?.hits?.length ?? 0), 0))} tracked TCB items</div>`,
    },
    {
      label: "Upstream defects",
      value: fmt(bugCount),
      sub: `${crates.length} crates · ${timeline.length} commits`,
      delta: `<div class="tile-sub">Recorded in defect ledgers</div>`,
    },
  ];

  document.getElementById("tiles").innerHTML = tiles
    .map(
      (t) => `<div class="tile">
        <div class="tile-label">${esc(t.label)}</div>
        <div class="tile-value">${esc(t.value)}</div>
        <div class="tile-sub">${esc(t.sub)}</div>
        ${t.delta}
      </div>`,
    )
    .join("");
}

/* ----------------------------------------------------- Squarified Treemap */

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

function renderTreemap(crates) {
  const host = document.getElementById("treemap");
  const legendHost = document.getElementById("treemap-legend");
  const totalBudget = crates.reduce((a, c) => a + (c.budget ?? 0), 0) || 1;
  legendHost.innerHTML = STATUS.map((st) => {
    const val = crates.reduce((a, c) => a + (c[st.key] ?? 0), 0);
    return `<span class="legend-item"><i class="swatch" style="background:${st.color}"></i>${esc(st.name)} ${pct(val, totalBudget)}</span>`;
  }).join("");

  host.replaceChildren();
  const W = host.clientWidth;
  const H = host.clientHeight;
  if (!W || !H) return;

  const groups = crates
    .filter((c) => (c.budget ?? 0) > 0)
    .map((c) => {
      const children = Object.entries(c.files)
        .filter(([, row]) => (row.budget ?? 0) > 0)
        .map(([file, row]) => ({ name: file, ...row }))
        .sort((a, b) => b.budget - a.budget || a.name.localeCompare(b.name));
      return { name: c.config.name, crate: c, total: c.budget, children };
    })
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  const groupRects = squarify(
    groups.map((g) => g.total),
    { x: 0, y: 0, w: W, h: H },
  );

  const attachTip = (el, title, stats) => {
    const html = () =>
      `<strong>${esc(title)}</strong>` +
      STATUS.map(
        (st) => `<div class="tt-row">
          <span class="tt-left"><i class="swatch" style="background:${st.color}"></i>${esc(st.name)}</span>
          <b>${fmt(stats[st.key] ?? 0)} LoC</b>
        </div>`,
      ).join("") +
      `<div class="tt-sep"></div>` +
      `<div class="tt-note">Budget ${fmt(stats.budget)} LoC · Spec ${fmt(stats.spec_all)} · Proof ${fmt(stats.proof_all)} · APIs ${fmt(stats.verified_apis)}/${fmt(stats.mainline_apis)}</div>`;
    el.addEventListener("pointerenter", (e) => showTooltip(html(), e.clientX, e.clientY));
    el.addEventListener("pointermove", (e) => showTooltip(html(), e.clientX, e.clientY));
    el.addEventListener("pointerleave", hideTooltip);
    el.addEventListener("focus", () => {
      const r = el.getBoundingClientRect();
      showTooltip(html(), r.left, r.bottom);
    });
    el.addEventListener("blur", hideTooltip);
  };

  const HEADER = 24;
  const GAP = 4;

  groups.forEach((group, gi) => {
    const gr = groupRects[gi];
    const box = { x: gr.x + GAP / 2, y: gr.y + GAP / 2, w: Math.max(0, gr.w - GAP), h: Math.max(0, gr.h - GAP) };
    if (box.w < 10 || box.h < 10) return;

    const gEl = document.createElement("div");
    gEl.className = "tm-group";
    Object.assign(gEl.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });

    const head = document.createElement("div");
    head.className = "tm-header";
    head.tabIndex = 0;
    Object.assign(head.style, { left: "0px", top: "0px", width: "100%", height: `${HEADER}px` });
    head.textContent = `${group.name} · ${fmt(group.total)} LoC (${pct(group.crate.verified_exec, group.total)})`;
    attachTip(head, group.name, group.crate);
    gEl.append(head);

    const inner = { x: 2, y: HEADER + 2, w: Math.max(0, box.w - 4), h: Math.max(0, box.h - HEADER - 4) };
    const cellRects = squarify(
      group.children.map((c) => c.budget),
      inner,
    );

    group.children.forEach((child, ci) => {
      const cr = cellRects[ci];
      const cell = document.createElement("div");
      cell.className = "tm-cell";
      cell.tabIndex = 0;
      Object.assign(cell.style, {
        left: `${cr.x + 1}px`,
        top: `${cr.y + 1}px`,
        width: `${Math.max(0, cr.w - 2)}px`,
        height: `${Math.max(0, cr.h - 2)}px`,
      });
      attachTip(cell, `${group.name}/${child.name}`, child);

      for (const st of STATUS.slice().reverse()) {
        const val = child[st.key] ?? 0;
        if (!val) continue;
        const band = document.createElement("div");
        band.className = "tm-band";
        band.style.flexGrow = String(val);
        band.style.background = st.color;
        cell.append(band);
      }

      if (cr.w >= 54 && cr.h >= 28) {
        const lbl = document.createElement("div");
        lbl.className = "tm-label";
        lbl.innerHTML = `<span>${esc(child.name)}</span>${cr.h >= 46 ? `<small>${pct(child.verified_exec, child.budget)} · ${fmt(child.budget)} LoC</small>` : ""}`;
        cell.append(lbl);
      }
      gEl.append(cell);
    });

    host.append(gEl);
  });
}

/* ------------------------------------------- Commit Charts & Ledger */

const state = {
  scope: "__all__",
  deltaMetric: "verified_exec",
  seriesActive: Object.fromEntries(TREND_SERIES.map((s) => [s.key, s.active])),
};

function scopedEvents(crates, timeline) {
  if (state.scope === "__all__") {
    return timeline.map((ev) => ({
      ...ev,
      totals: ev.workspace_totals,
      crateName: ev.crate,
    }));
  }
  const crate = crates.find((c) => c.config.name === state.scope);
  if (!crate) return [];
  return crate.commits.map((c) => ({
    ...c,
    crateName: crate.config.name,
    repo_url: crate.repo_url,
  }));
}

function deltaValue(ev, metricKey) {
  const d = ev.delta ?? {};
  if (metricKey === "spec_proof") return (d.spec_all ?? 0) + (d.proof_all ?? 0);
  return d[metricKey] ?? 0;
}

function commitTooltipHtml(ev) {
  const d = ev.delta ?? {};
  const t = ev.totals ?? {};
  const files = (ev.file_deltas ?? [])
    .slice(0, 5)
    .map((f) => {
      const parts = [];
      if (f.verified_exec) parts.push(`${signed(f.verified_exec)} exec`);
      if (f.spec_all) parts.push(`${signed(f.spec_all)} spec`);
      if (f.proof_all) parts.push(`${signed(f.proof_all)} proof`);
      if (f.verified_apis) parts.push(`${signed(f.verified_apis)} API`);
      return `<div class="tt-note mono">${esc(f.file)}: ${esc(parts.join(", "))}</div>`;
    })
    .join("");
  return `
    <strong>${esc(ev.crateName)} · ${esc(shortSha(ev.sha))} · ${esc(shortDate(ev.date))}</strong>
    <div>${esc(ev.subject || "(no subject)")}</div>
    <div class="tt-note">${esc(ev.author || "unknown")}${ev.is_initial ? " · initial baseline" : ""}</div>
    <div class="tt-sep"></div>
    <div class="tt-row"><span class="tt-left">Commit Δ verified</span><b>${esc(signed(d.verified_exec))} LoC</b></div>
    <div class="tt-row"><span class="tt-left">Commit Δ spec / proof</span><b>${esc(signed(d.spec_all))} / ${esc(signed(d.proof_all))}</b></div>
    <div class="tt-row"><span class="tt-left">Commit Δ APIs</span><b>${esc(signed(d.verified_apis))}</b></div>
    <div class="tt-row"><span class="tt-left">Commit Δ rlimit</span><b>${esc(signed(d.rlimit))}</b></div>
    <div class="tt-sep"></div>
    <div class="tt-row"><span class="tt-left">Cumulative verified</span><b>${fmt(t.verified_exec)} / ${fmt(t.budget)} (${pct(t.verified_exec, t.budget)})</b></div>
    ${files}
    ${commitUrl(ev.repo_url, ev.sha) ? `<div class="tt-note">Click to open commit on GitHub ↗</div>` : ""}
  `;
}

function renderTrendChart(events) {
  const host = document.getElementById("trend-chart");
  if (!events.length) {
    host.innerHTML = `<div class="chart-empty">No commit history recorded yet.</div>`;
    return;
  }

  const active = TREND_SERIES.filter((s) => state.seriesActive[s.key]);
  if (!active.length) {
    host.innerHTML = `<div class="chart-empty">Select at least one metric above.</div>`;
    return;
  }

  const W = host.clientWidth || 560;
  const H = host.clientHeight || 270;
  const pad = { l: 52, r: 22, t: 16, b: 36 };
  const pw = Math.max(80, W - pad.l - pad.r);
  const ph = Math.max(60, H - pad.t - pad.b);

  const maxY = Math.max(
    1,
    ...events.flatMap((ev) => active.map((s) => Number(ev.totals?.[s.key] ?? 0))),
  );
  const niceMax = Math.ceil(maxY * 1.12);
  const xAt = (i) => pad.l + (events.length === 1 ? pw / 2 : (i * pw) / (events.length - 1));
  const yAt = (v) => pad.t + ph - (v / niceMax) * ph;

  const gridLines = [0, 0.25, 0.5, 0.75, 1]
    .map((f) => {
      const val = Math.round(niceMax * f);
      const y = yAt(val);
      return `<line x1="${pad.l}" y1="${y}" x2="${W - pad.r}" y2="${y}" stroke="var(--grid)" stroke-width="1"/>
              <text x="${pad.l - 8}" y="${y + 4}" text-anchor="end" fill="var(--ink-3)" font-size="11">${esc(fmtCompact(val))}</text>`;
    })
    .join("");

  const step = Math.max(1, Math.ceil(events.length / 6));
  const xLabels = events
    .map((ev, i) => {
      if (i % step !== 0 && i !== events.length - 1) return "";
      const label = state.scope === "__all__" ? `${shortSha(ev.sha)}` : shortSha(ev.sha);
      return `<text x="${xAt(i)}" y="${H - 12}" text-anchor="middle" fill="var(--ink-3)" font-size="11" class="mono">${esc(label)}</text>`;
    })
    .join("");

  const lines = active
    .map((s) => {
      const pts = events.map((ev, i) => `${xAt(i).toFixed(1)},${yAt(ev.totals?.[s.key] ?? 0).toFixed(1)}`).join(" ");
      const dots = events
        .map(
          (ev, i) =>
            `<circle cx="${xAt(i).toFixed(1)}" cy="${yAt(ev.totals?.[s.key] ?? 0).toFixed(1)}" r="4" fill="${s.color}" stroke="var(--surface)" stroke-width="1.5"/>`,
        )
        .join("");
      const path = events.length > 1
        ? `<polyline fill="none" stroke="${s.color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" points="${pts}"/>`
        : "";
      return `${path}${dots}`;
    })
    .join("");

  const hitZones = events
    .map((ev, i) => {
      const bw = events.length === 1 ? pw : pw / Math.max(1, events.length - 1);
      const x = Math.max(pad.l, xAt(i) - bw / 2);
      const w = Math.min(W - pad.r - x, bw);
      return `<rect class="hit-point" data-idx="${i}" x="${x.toFixed(1)}" y="${pad.t}" width="${Math.max(12, w).toFixed(1)}" height="${ph}" fill="transparent" style="cursor:${commitUrl(ev.repo_url, ev.sha) ? "pointer" : "default"}"/>`;
    })
    .join("");

  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}">
    ${gridLines}
    <line x1="${pad.l}" y1="${pad.t + ph}" x2="${W - pad.r}" y2="${pad.t + ph}" stroke="var(--border)" stroke-width="1"/>
    ${xLabels}
    ${lines}
    <line id="trend-guide" x1="0" y1="${pad.t}" x2="0" y2="${pad.t + ph}" stroke="var(--ink-3)" stroke-dasharray="3 3" visibility="hidden"/>
    ${hitZones}
  </svg>`;

  const guide = host.querySelector("#trend-guide");
  host.querySelectorAll(".hit-point").forEach((el) => {
    const idx = Number(el.dataset.idx);
    const ev = events[idx];
    const onMove = (e) => {
      guide.setAttribute("x1", xAt(idx).toFixed(1));
      guide.setAttribute("x2", xAt(idx).toFixed(1));
      guide.setAttribute("visibility", "visible");
      showTooltip(commitTooltipHtml(ev), e.clientX, e.clientY);
    };
    el.addEventListener("pointerenter", onMove);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", () => {
      guide.setAttribute("visibility", "hidden");
      hideTooltip();
    });
    el.addEventListener("click", () => {
      const url = commitUrl(ev.repo_url, ev.sha);
      if (url) window.open(url, "_blank", "noopener");
    });
  });
}

function renderDeltaChart(events) {
  const host = document.getElementById("delta-chart");
  if (!events.length) {
    host.innerHTML = `<div class="chart-empty">No commit history recorded yet.</div>`;
    return;
  }

  const metric = DELTA_METRICS.find((m) => m.key === state.deltaMetric) ?? DELTA_METRICS[0];
  const values = events.map((ev) => deltaValue(ev, metric.key));
  const maxPos = Math.max(0, ...values);
  const minNeg = Math.min(0, ...values);
  const span = Math.max(1, maxPos - minNeg);

  const W = host.clientWidth || 560;
  const H = host.clientHeight || 270;
  const pad = { l: 56, r: 18, t: 22, b: 36 };
  const pw = Math.max(80, W - pad.l - pad.r);
  const ph = Math.max(60, H - pad.t - pad.b);

  const topVal = maxPos > 0 ? maxPos * 1.15 : span * 0.15;
  const botVal = minNeg < 0 ? minNeg * 1.15 : 0;
  const range = Math.max(1, topVal - botVal);
  const yAt = (v) => pad.t + ((topVal - v) / range) * ph;
  const zeroY = yAt(0);

  const ticks = minNeg < 0 ? [botVal, 0, topVal / 2, topVal] : [0, topVal / 3, (2 * topVal) / 3, topVal];
  const grid = ticks
    .map((v) => {
      const y = yAt(v);
      return `<line x1="${pad.l}" y1="${y}" x2="${W - pad.r}" y2="${y}" stroke="${v === 0 ? "var(--ink-3)" : "var(--grid)"}" stroke-width="${v === 0 ? 1.2 : 1}"/>
              <text x="${pad.l - 8}" y="${y + 4}" text-anchor="end" fill="var(--ink-3)" font-size="11">${esc(fmtCompact(Math.round(v)))}</text>`;
    })
    .join("");

  const slot = pw / events.length;
  const barW = Math.max(10, Math.min(54, slot * 0.62));
  const step = Math.max(1, Math.ceil(events.length / 6));

  const bars = events
    .map((ev, i) => {
      const v = values[i];
      const cx = pad.l + slot * (i + 0.5);
      const x = cx - barW / 2;
      const y = v >= 0 ? yAt(v) : zeroY;
      const h = Math.max(v === 0 ? 2 : 3, Math.abs(yAt(v) - zeroY));
      const fill = v < 0 ? "var(--bad)" : metric.color;
      const lbl = i % step === 0 || i === events.length - 1
        ? `<text x="${cx}" y="${H - 12}" text-anchor="middle" fill="var(--ink-3)" font-size="11" class="mono">${esc(shortSha(ev.sha))}</text>`
        : "";
      const valText = events.length <= 12
        ? `<text x="${cx}" y="${v >= 0 ? y - 5 : y + h + 12}" text-anchor="middle" fill="var(--ink-2)" font-size="11" font-weight="600">${esc(v >= 0 ? `+${fmtCompact(v)}` : fmtCompact(v))}</text>`
        : "";
      return `<g class="delta-bar" data-idx="${i}" style="cursor:${commitUrl(ev.repo_url, ev.sha) ? "pointer" : "default"}">
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${fill}" opacity="0.9"/>
        ${valText}${lbl}
      </g>`;
    })
    .join("");

  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${grid}${bars}</svg>`;

  host.querySelectorAll(".delta-bar").forEach((el) => {
    const ev = events[Number(el.dataset.idx)];
    const onMove = (e) => showTooltip(commitTooltipHtml(ev), e.clientX, e.clientY);
    el.addEventListener("pointerenter", onMove);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", hideTooltip);
    el.addEventListener("click", () => {
      const url = commitUrl(ev.repo_url, ev.sha);
      if (url) window.open(url, "_blank", "noopener");
    });
  });
}

function deltaCell(val, invert = false) {
  if (val == null) return `<span class="delta-zero">—</span>`;
  const cls = val === 0 ? "delta-zero" : (invert ? val < 0 : val > 0) ? "delta-pos" : "delta-neg";
  return `<span class="${cls}">${esc(signed(val))}</span>`;
}

function renderFilePills(fileDeltas) {
  if (!Array.isArray(fileDeltas) || !fileDeltas.length) return "";
  return `<div class="file-pills">${fileDeltas
    .map((f) => {
      const parts = [];
      if (f.verified_exec) parts.push(`${signed(f.verified_exec)} exec`);
      if (f.trusted) parts.push(`${signed(f.trusted)} trust`);
      if (f.spec_all) parts.push(`${signed(f.spec_all)} spec`);
      if (f.proof_all) parts.push(`${signed(f.proof_all)} proof`);
      if (f.verified_apis) parts.push(`${signed(f.verified_apis)} API`);
      return `<span class="file-pill"><span class="mono">${esc(f.file)}</span> ${esc(parts.join(" · "))}</span>`;
    })
    .join("")}</div>`;
}

function renderCommitLedger(events) {
  const summary = document.getElementById("commit-ledger-summary");
  const label = state.scope === "__all__" ? "All crates" : state.scope;
  summary.textContent = `Commit contribution ledger (${label}) · ${events.length} commits`;

  const host = document.getElementById("commit-ledger");
  if (!events.length) {
    host.innerHTML = `<p class="card-note">No commits recorded.</p>`;
    return;
  }

  const rows = events
    .slice()
    .reverse()
    .map((ev) => {
      const url = commitUrl(ev.repo_url, ev.sha);
      const shaHtml = url
        ? `<a class="mono" href="${esc(url)}" target="_blank" rel="noopener">${esc(shortSha(ev.sha))}</a>`
        : `<span class="mono">${esc(shortSha(ev.sha))}</span>`;
      const d = ev.delta ?? {};
      const t = ev.totals ?? {};
      const specProof = (d.spec_all ?? 0) + (d.proof_all ?? 0);
      return `<tr>
        <td>${shaHtml}</td>
        <td><span class="crate-tag">${esc(ev.crateName)}</span></td>
        <td class="mono">${esc(shortDate(ev.date))}</td>
        <td>
          <div class="commit-sub">${esc(ev.subject || "(snapshot)")}${ev.is_initial ? `<span class="init-tag">init</span>` : ""}</div>
          <div class="commit-meta">${esc(ev.author || "—")}</div>
          ${renderFilePills(ev.file_deltas)}
        </td>
        <td class="num">${deltaCell(d.verified_exec)}</td>
        <td class="num">${deltaCell(specProof)}<div class="commit-meta">${esc(signed(d.spec_all))}s / ${esc(signed(d.proof_all))}p</div></td>
        <td class="num">${deltaCell(d.verified_apis)}</td>
        <td class="num">${deltaCell(d.rlimit, true)}</td>
        <td class="num"><strong>${pct(t.verified_exec, t.budget)}</strong><div class="commit-meta">${fmt(t.verified_exec)}/${fmt(t.budget)}</div></td>
      </tr>`;
    })
    .join("");

  host.innerHTML = `<table>
    <thead>
      <tr>
        <th>Commit</th>
        <th>Crate</th>
        <th>Date</th>
        <th>Contribution &amp; changed files</th>
        <th class="num">Δ Verified LoC</th>
        <th class="num">Δ Spec / Proof</th>
        <th class="num">Δ APIs</th>
        <th class="num">Δ rlimit</th>
        <th class="num">Cumulative</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>`;
}

function renderCommitControls(crates, timeline) {
  const scopes = [
    { key: "__all__", label: `All crates (${timeline.length})` },
    ...crates.map((c) => ({ key: c.config.name, label: `${c.config.name} (${c.commits.length})` })),
  ];
  const scopeHost = document.getElementById("scope-tabs");
  scopeHost.innerHTML = scopes
    .map(
      (s) =>
        `<button type="button" class="tab-btn ${state.scope === s.key ? "active" : ""}" data-scope="${esc(s.key)}">${esc(s.label)}</button>`,
    )
    .join("");
  scopeHost.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.scope = btn.dataset.scope;
      renderCommitSection(crates, timeline);
    });
  });

  const seriesHost = document.getElementById("trend-series-toggles");
  seriesHost.innerHTML = TREND_SERIES.map(
    (s) => `<button type="button" class="chip ${state.seriesActive[s.key] ? "active" : "inactive"}" data-series="${esc(s.key)}">
      <i class="swatch" style="background:${s.color}"></i>${esc(s.name)}
    </button>`,
  ).join("");
  seriesHost.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.seriesActive[btn.dataset.series] = !state.seriesActive[btn.dataset.series];
      renderCommitSection(crates, timeline);
    });
  });

  const deltaHost = document.getElementById("delta-metric-tabs");
  deltaHost.innerHTML = DELTA_METRICS.map(
    (m) =>
      `<button type="button" class="chip ${state.deltaMetric === m.key ? "active" : ""}" data-metric="${esc(m.key)}">${esc(m.label)}</button>`,
  ).join("");
  deltaHost.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.deltaMetric = btn.dataset.metric;
      renderCommitSection(crates, timeline);
    });
  });
}

function renderCommitSection(crates, timeline) {
  renderCommitControls(crates, timeline);
  const events = scopedEvents(crates, timeline);
  renderTrendChart(events);
  renderDeltaChart(events);
  renderCommitLedger(events);
}

/* ------------------------------------------------------------ Crate Cards */

function simpleTable(title, headers, rows, open = false) {
  const th = headers.map((h) => `<th>${esc(h)}</th>`).join("");
  const body = rows
    .map(
      (row) =>
        `<tr>${row
          .map((cell, i) => `<td class="${i === 0 ? "mono" : ""}">${typeof cell === "number" ? fmt(cell) : esc(cell)}</td>`)
          .join("")}</tr>`,
    )
    .join("");
  return `<details class="crate-details" ${open ? "open" : ""}>
    <summary>${esc(title)} · ${rows.length}</summary>
    <div class="scroll">${rows.length ? `<table><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table>` : `<p class="card-note">No entries reported.</p>`}</div>
  </details>`;
}

function crateCard(crate) {
  const { config, repo_url, files, modules, audit, bugs, budget, commits } = crate;
  const status = !audit ? "pending" : audit.passed ? "pass" : "fail";
  const repoLink = safeGithub(repo_url);
  const bars = STATUS.map(
    (st) => `<span style="width:${budget ? (100 * (crate[st.key] ?? 0)) / budget : 0}%;background:${st.color}"></span>`,
  ).join("");
  const legend = STATUS.map(
    (st) => `<span class="legend-item"><i class="swatch" style="background:${st.color}"></i>${esc(st.name)} ${fmt(crate[st.key] ?? 0)}</span>`,
  ).join("");

  const fileRows = Object.entries(files).map(([path, row]) => [
    path,
    row.budget,
    row.verified_exec,
    row.trusted,
    row.unverified,
    row.unplanned,
    row.spec_all,
    row.proof_all,
    `${row.verified_apis ?? 0}/${row.mainline_apis ?? 0}`,
  ]);

  const commitRows = commits
    .slice()
    .reverse()
    .map((c) => {
      const url = commitUrl(repo_url, c.sha);
      const shaCell = url
        ? `<a class="mono" href="${esc(url)}" target="_blank" rel="noopener">${esc(shortSha(c.sha))}</a>`
        : `<span class="mono">${esc(shortSha(c.sha))}</span>`;
      const d = c.delta ?? {};
      return `<tr>
        <td>${shaCell}</td>
        <td class="mono">${esc(shortDate(c.date))}</td>
        <td><div class="commit-sub">${esc(c.subject || "(snapshot)")}</div>${renderFilePills(c.file_deltas)}</td>
        <td class="num">${deltaCell(d.verified_exec)}</td>
        <td class="num">${deltaCell((d.spec_all ?? 0) + (d.proof_all ?? 0))}</td>
        <td class="num">${deltaCell(d.verified_apis)}</td>
        <td class="num">${deltaCell(d.rlimit, true)}</td>
      </tr>`;
    })
    .join("");

  const commitDetails = `<details class="crate-details">
    <summary>Commit contributions · ${commits.length}</summary>
    <div class="scroll">${
      commits.length
        ? `<table><thead><tr><th>Commit</th><th>Date</th><th>Summary &amp; files</th><th class="num">Δ Verified</th><th class="num">Δ Spec+Proof</th><th class="num">Δ APIs</th><th class="num">Δ rlimit</th></tr></thead><tbody>${commitRows}</tbody></table>`
        : `<p class="card-note">No commits recorded.</p>`
    }</div>
  </details>`;

  return `<article class="crate-card">
    <div class="crate-head">
      <div class="crate-title">
        <h3>${repoLink ? `<a href="${esc(repoLink)}" target="_blank" rel="noopener">${esc(config.name)}</a>` : esc(config.name)}</h3>
        <span class="card-note">Upstream: ${esc(config.upstream_crate)} ${esc(config.upstream_version)}</span>
      </div>
      <div class="crate-stats">
        <span class="crate-pct">${pct(crate.verified_exec, budget)} <small class="card-note">verified</small></span>
        <span class="badge ${status}">TCB ${status}</span>
      </div>
    </div>
    <div class="bar">${bars}</div>
    <div class="legend" style="margin-bottom:14px">
      ${legend}
      <span><strong>Proof / exec:</strong> ${esc(crate.proof_to_exec_ratio ?? 0)}×</span>
      <span><strong>APIs:</strong> ${fmt(crate.verified_apis)}/${fmt(crate.mainline_apis)}</span>
      <span><strong>rlimit:</strong> ${fmt(crate.rlimit)}</span>
    </div>
    ${commitDetails}
    ${simpleTable("File coverage", ["File", "Budget", "Verified", "Trusted", "Unverified", "Unplanned", "Spec", "Proof", "APIs"], fileRows, true)}
    ${simpleTable(
      "Top SMT modules",
      ["Module", "Time (ms)", "rlimit"],
      modules.slice(0, 10).map((m) => [m.module, m.ms, m.rlimit]),
    )}
    ${simpleTable(
      "TCB inventory",
      ["Location", "Kind", "Decision", "Reason"],
      (audit?.hits ?? []).map((h) => [`${h.file}:${h.line}`, h.kind, h.allowed ? "Allow" : "Deny", h.reason]),
    )}
    ${simpleTable(
      "Upstream defects",
      ["ID", "Severity", "Status", "Location", "Summary", "Witness"],
      bugs.map((b) => [b.id, b.severity, b.status, b.location, b.summary, b.witness]),
    )}
  </article>`;
}

/* --------------------------------------------------------------- Bootstrap */

async function load() {
  initTheme();
  const data = window.VERIKIT_DATA ?? (await (await fetch("data.json")).json());
  const timeline = Array.isArray(data.timeline) ? data.timeline : [];
  const crates = (data.crates ?? []).map(({ config, repo_url, reports, commits }) => ({
    config,
    repo_url: repo_url ?? null,
    files: reports?.["stats-snapshot"]?.files ?? {},
    ...(reports?.["stats-snapshot"]?.totals ?? {}),
    modules: [],
    ...(reports?.perf ?? {}),
    audit: reports?.["tcb-audit"] ?? null,
    bugs: Array.isArray(reports?.bugs) ? reports.bugs : [],
    commits: Array.isArray(commits) ? commits : [],
  }));

  const gen = data.generated_at ? data.generated_at.replace("T", " ").replace("Z", " UTC") : "local";
  document.getElementById("generated-meta").textContent =
    `${crates.length} crates · ${timeline.length} commits · updated ${gen}`;

  renderTiles(crates, timeline);
  renderTreemap(crates);
  renderCommitSection(crates, timeline);

  const filter = document.getElementById("filter");
  const renderCrates = () => {
    const q = filter.value.trim().toLowerCase();
    const matches = crates.filter((c) => c.config.name.toLowerCase().includes(q));
    document.getElementById("crates").innerHTML =
      matches.map(crateCard).join("") || `<p class="card-note">No matching crates.</p>`;
  };
  filter.addEventListener("input", renderCrates);
  renderCrates();

  let frame;
  window.addEventListener("resize", () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      renderTreemap(crates);
      renderCommitSection(crates, timeline);
    });
  });
}

load().catch((err) => {
  document.getElementById("crates").textContent = `Cannot load reports: ${err.message}`;
});
