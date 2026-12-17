const number = value => value == null ? '—' : value.toLocaleString('en-US');
const percent = (part, total) => total ? `${(100 * part / total).toFixed(1)}%` : '—';
const escapeText = text => String(text ?? '—').replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const categories = { verified_exec: 'Verified', trusted: 'Trusted', unverified: 'Unverified', unplanned: 'Unplanned' };

function overview(crates) {
  const sum = field => crates.reduce((total, crate) => total + (crate[field] ?? 0), 0);
  const passed = crates.filter(crate => crate.audit?.passed).length;
  const metrics = [
    ['Crates', crates.length, 'In workspace'],
    ['Verified exec', percent(sum('verified_exec'), sum('budget')),
      `${number(sum('verified_exec'))} / ${number(sum('budget'))} LoC`],
    ['Verified APIs', `${number(sum('verified_apis'))} / ${number(sum('mainline_apis'))}`, 'Public functions'],
    ['Verified functions', number(sum('verified')), 'Verus results'],
    ['Solver rlimit', number(sum('rlimit')), 'Deterministic cost'],
    ['TCB audit', `${passed} / ${crates.length}`, 'Crates passing'],
  ];
  document.querySelector('#metrics').innerHTML = metrics.map(([label, value, note]) =>
    `<div class="metric"><small>${label}</small><strong>${value}</strong><small>${note}</small></div>`
  ).join('');
}

function table(title, columns, rows, open = false) {
  const headers = columns.map(column => `<th>${column}</th>`).join('');
  const body = rows.map(row => `<tr>${row.map(value =>
    `<td>${escapeText(typeof value === 'number' ? number(value) : value)}</td>`
  ).join('')}</tr>`).join('');
  return `<details ${open ? 'open' : ''}><summary>${title} · ${rows.length}</summary>
    <div class="scroll">${rows.length ? `<table><thead><tr>${headers}</tr></thead>
    <tbody>${body}</tbody></table>` : '<small>No entries reported.</small>'}</div></details>`;
}

function card(crate) {
  const { config, files, modules, audit, bugs, budget } = crate;
  const status = !audit ? 'pending' : audit.passed ? 'pass' : 'fail';
  const parts = Object.keys(categories);
  const bars = parts.map(key => `<span class="${key}" style="width:${budget ?
    100 * crate[key] / budget : 0}%"></span>`).join('');
  const legend = parts.map(key => `<span><i class="${key}"></i>${categories[key]}
    ${number(crate[key])}</span>`).join('');
  const breakdown = Object.entries(files).map(([path, row]) =>
    [path, row.budget, ...parts.map(key => row[key]), row.spec_all, row.proof_all]);
  return `<article>
    <div class="heading">
      <div><h3>${escapeText(config.name)}</h3>
        <small>Upstream: ${escapeText(config.upstream_crate)} ${escapeText(config.upstream_version)}</small></div>
      <strong>${percent(crate.verified_exec, budget)} <small>verified</small></strong>
      <span class="badge ${status}">TCB ${status}</span>
    </div>
    <div class="bar">${bars}</div>
    <div class="legend">${legend}<b>Proof / exec: ${number(crate.proof_to_exec_ratio)}×</b></div>
    ${table('File coverage', ['File', 'Budget', ...Object.values(categories), 'Spec', 'Proof'], breakdown, true)}
    ${table('Top SMT modules', ['Module', 'Time (ms)', 'rlimit'],
      modules.slice(0, 10).map(row => [row.module, row.ms, row.rlimit]))}
    ${table('TCB inventory', ['Location', 'Kind', 'Decision', 'Reason'],
      (audit?.hits ?? []).map(hit => [`${hit.file}:${hit.line}`, hit.kind, hit.allowed ? 'Allow' : 'Deny', hit.reason]))}
    ${table('Upstream defects', ['ID', 'Severity', 'Status', 'Location', 'Summary', 'Witness'],
      bugs.map(bug => [bug.id, bug.severity, bug.status, bug.location, bug.summary, bug.witness]))}
  </article>`;
}

async function load() {
  const data = window.VERIKIT_DATA ?? await (await fetch('data.json')).json();
  const crates = data.crates.map(({ config, reports }) => ({
    config, files: reports['stats-snapshot']?.files ?? {},
    ...reports['stats-snapshot']?.totals,
    modules: [], ...reports.perf,
    audit: reports['tcb-audit'], bugs: reports.bugs ?? [],
  }));
  overview(crates);
  const filter = document.querySelector('#filter');
  function render() {
    const query = filter.value.trim().toLowerCase();
    const matches = crates.filter(crate => crate.config.name.toLowerCase().includes(query));
    document.querySelector('#crates').innerHTML = matches.map(card).join('') || 'No matching crates.';
  }
  filter.addEventListener('input', render);
  render();
}

load().catch(error => {
  document.querySelector('#crates').textContent = `Cannot load reports: ${error.message}`;
});
