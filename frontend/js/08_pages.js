/* ===== Pages: routing, components page, pipeline stages, results UI, demo mode, main loop ===== */
const STAGES = [
  { id:1, title:"Data Acquisition", status:"Built", statusClass:"built", sub:"USGS · Sentinel-2 (GEE) · NLCD", code:"sites.py · fetch_nwis.py · fetch_s2.py · landuse.py · ee_utils.py", inputs:"USGS site IDs and parameter codes; Sentinel-2 SR Harmonized with the SCL band; NLCD buffer fractions.", outputs:"Cached per-site tables plus a completeness record (rows, source, error) for every stream.", leakage:"A failed download marks the stream incomplete; it is never silently replaced by defaults.", note:"Live access is not exercised in this environment: the Water Data API, Earth Engine and check_data paths need your credentials and network." },
  { id:2, title:"Quality Control", status:"Built", statusClass:"built", sub:"Mask, never impute", code:"qc.py", inputs:"Raw IoT streams; Sentinel-2 SCL cloud mask.", outputs:"Observations with quality_flag = ok | masked, plus the reason.", leakage:"Causal backward-looking checks only: flatline duration, spike vs previous accepted reading, sentinel values, range.", note:"Tested, including a storm-onset case that must not be masked as a spike. Try 'Break the probe' on the Hardware page." },
  { id:3, title:"Event Tokenization", status:"Built", statusClass:"built", sub:"(t, modality, variable, value, flag, age)", code:"events.py", inputs:"Cleaned observations up to the forecast origin t0, with per-modality availability latency.", outputs:"Token sequence with age_h = t0 − t, subject to per-modality budgets and quotas.", leakage:"Never emits a token with t > t0 or one not yet available (planted-future-observation test).", note:"The resampled-grid baseline is built from the same observations for H1." },
  { id:4, title:"Modality Encoders", status:"Built", statusClass:"built", sub:"Per-source MLP + sinusoidal age", code:"models/aquasense.py", inputs:"Normalised values, variable embeddings, flags and ψ(age_h).", outputs:"Latent token embeddings per modality.", leakage:"Normalisation statistics are fitted on the training split only.", note:"PyTorch implementation, smoke-tested on synthetic data." },
  { id:5, title:"Cross-Attention & Staleness Gate", status:"Built", statusClass:"built", sub:"g = σ(w·ψ(age) + b)", code:"models/aquasense.py", inputs:"Gated modality tokens and learned missing-modality slots.", outputs:"Fused representation for the forecast time.", leakage:"Causal lookback only; identical tuning budget across all models.", note:"The Timeline on the Hardware page uses a transparent toy rule, not this network." },
  { id:6, title:"Quantile Head", status:"Built", statusClass:"built", sub:"Pinball loss, τ = 0.1 / 0.5 / 0.9", code:"models/aquasense.py", inputs:"Fused context and the 24 h horizon.", outputs:"Non-crossing lower, median and upper quantiles.", leakage:"Multiple seeds; early stopping on a validation block.", note:"Trained in log1p space." },
  { id:7, title:"Split Conformal Calibration", status:"Built", statusClass:"built", sub:"Conformalised quantile regression", code:"conformal.py", inputs:"Residuals on a later, purged calibration block.", outputs:"Calibrated 80 % intervals, stratified by satellite age.", leakage:"Chronological calibration after a purge gap; coverage under site shift is reported as empirical, not guaranteed.", note:"H4 is an equivalence test against nominal coverage." },
  { id:8, title:"Evaluation & Leakage Tests", status:"Built", statusClass:"built", sub:"Baselines · ablations · leave-site-out", code:"evaluate.py · tests/test_aquasense.py", inputs:"Persistence, seasonal naive, LightGBM, GRU, AquaSense and ablations.", outputs:"Block-bootstrap 95 % CIs and paired differences for H1–H5.", leakage:"Purge gap, leave-site-out, 17 automated tests.", note:"Real metrics stay 'Not evaluated' until a verified results.json from real data is loaded." },
  { id:9, title:"Results Export", status:"Built", statusClass:"built", sub:"results.json → charts", code:"export_results.py · this page", inputs:"Pipeline output.", outputs:"A versioned JSON with provenance, warnings and verdict inputs.", leakage:"No hard-coded numbers; verdicts are computed in the page from the CIs.", note:"Active below. Synthetic files carry a visible banner." }
];
let selectedStage = 1, archPulseIdx = 0, archAnimOn = true;
function renderArch(){
  $("arch-stages").innerHTML = STAGES.map((s, idx) => `<button type="button" class="stage-card${s.id === selectedStage ? " active" : ""}${archAnimOn && idx === archPulseIdx ? " pulse" : ""}" data-stage="${s.id}"><div class="bar" style="justify-content:space-between"><span class="stage-num">Stage ${s.id}</span><span class="pill ${s.statusClass}">${s.status}</span></div><div class="stage-title">${s.title}</div><div class="small muted">${s.sub}</div></button>`).join("");
  $("arch-stages").querySelectorAll(".stage-card").forEach(b => b.onclick = () => { selectedStage = +b.dataset.stage; renderArch(); renderArchDetail(); });
}
function renderArchDetail(){
  const s = STAGES.find(x => x.id === selectedStage) || STAGES[0];
  $("arch-detail").innerHTML = `<div class="bar" style="justify-content:space-between"><h2>Stage ${s.id}: ${s.title}</h2><span class="pill ${s.statusClass}">Status: ${s.status}</span></div><table class="kv-table" style="margin-top:8px"><tr><th>Code</th><td><code class="mono">${s.code}</code></td></tr><tr><th>Inputs</th><td>${s.inputs}</td></tr><tr><th>Outputs</th><td>${s.outputs}</td></tr><tr><th>Leakage control</th><td>${s.leakage}</td></tr><tr><th>Honesty note</th><td>${s.note}</td></tr></table>`;
}
$("arch-anim-btn").onclick = e => { archAnimOn = !archAnimOn; e.target.classList.toggle("on", archAnimOn); e.target.textContent = archAnimOn ? "Pause flow animation" : "Resume flow animation"; renderArch(); };
setInterval(() => { if(!archAnimOn) return; archPulseIdx = (archPulseIdx + 1) % STAGES.length; if($("page-project").classList.contains("active")) renderArch(); }, 900);
renderArch(); renderArchDetail();

/* ---------- components page ---------- */
(function renderComponents(){
  const cats = ["All"].concat(Array.from(new Set(PARTS.map(p => p.cat)))); let cur = "All";
  const draw = () => {
    $("hw-filter").innerHTML = cats.map(c => `<button type="button" aria-pressed="${c === cur}" data-c="${c}">${c}</button>`).join("");
    $("hw-filter").querySelectorAll("button").forEach(b => b.onclick = () => { cur = b.dataset.c; draw(); });
    $("hw-grid").innerHTML = PARTS.filter(p => cur === "All" || p.cat === cur).map(p => `<div class="comp-card"><h3><span>${p.name}</span><span class="tag">${p.cat}</span></h3><p>${p.role}</p><p class="why"><strong>Why:</strong> ${p.why}</p><p class="small muted mono">${p.pins} · ${p.protocol}</p><button type="button" data-open="${p.id}" style="align-self:flex-start;margin-top:4px">Show in 3D</button></div>`).join("");
    $("hw-grid").querySelectorAll("[data-open]").forEach(b => b.onclick = () => { switchPage("hw"); setTimeout(() => selectPart(b.dataset.open), 400); });
  };
  draw();
  $("data-table").innerHTML = `<thead><tr><th>Source</th><th>Modality</th><th>Variables</th><th>Native rate</th><th>Available after</th><th>Access</th></tr></thead><tbody>${DATA_ROWS.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody>`;
  $("sw-grid").innerHTML = SW_STACK.map(s => `<div class="comp-card"><h3><span>${s.name}</span><span class="tag">${s.cat}</span></h3><p>${s.role}</p><p class="why">${s.why}</p></div>`).join("");
  $("repo-tree").innerHTML = REPO_TREE; $("decisions").innerHTML = DECISIONS.map(d => `<li style="margin:6px 0">${d}</li>`).join("");
  $("model-params-note").textContent = "Schematic supplied by the team. The 3D view is an illustrative model of the same schematic plus three more sensors that the 2D drawing does not show (pH, temperature and slope/tilt): gold pulses show the direction of data flow, and the LCD text mirrors the virtual buoy simulation. It is not a measurement of a physical circuit.";
  $("run-cmds").innerHTML = RUN_CMDS.map((c, i) => `<div class="note" style="margin:8px 0 2px">${c[0]}</div><div class="cmd"><code>${c[1]}</code><button type="button" data-copy="${i}">Copy</button></div>`).join("");
  $("run-cmds").querySelectorAll("[data-copy]").forEach(b => b.onclick = () => { const txt = RUN_CMDS[+b.dataset.copy][1]; if(navigator.clipboard) navigator.clipboard.writeText(txt).catch(() => {}); b.textContent = "Copied"; setTimeout(() => b.textContent = "Copy", 1200); });
})();

/* ---------- results ---------- */
let loadedResults = null; const chartInstances = {};
const HYP_META = [
  { id:"H1", title:"Native timing beats a resampled grid", desc:"AquaSense vs the same architecture on a resampled grid." },
  { id:"H2", title:"Satellite adds predictive value", desc:"Full model vs the no-satellite ablation." },
  { id:"H3", title:"Land use adds value (expected small)", desc:"Full model vs the no-land-use ablation." },
  { id:"H4", title:"Coverage holds when the satellite is stale", desc:"Stale-stratum coverage equivalent to nominal within a tolerance." },
  { id:"H5", title:"Transfer to an unseen site", desc:"Unseen-site MAE vs the best baseline." }
];
function evalHypothesis(h){
  if(!h || h.status === "not_evaluated") return { status:"Not evaluated", cls:"plan", text: (h && h.reason) || "No data" };
  if(!Array.isArray(h.ci) || h.ci.length < 2 || typeof h.diff_mean !== "number") return { status:"Not evaluated", cls:"plan", text:"No valid CI" };
  const [lo, hi] = h.ci, f = x => x.toFixed(3), span = `[${f(lo)}, ${f(hi)}]`;
  if(h.type === "equivalence"){
    const tol = h.tolerance, ok = lo >= -tol && hi <= tol;
    return { status: ok ? "Supported" : "Not supported", cls: ok ? "built" : "bad", text:`Coverage gap ${f(h.diff_mean)} ${span} vs ±${tol} · observed ${(h.observed_coverage * 100).toFixed(1)} % vs nominal ${(h.nominal * 100).toFixed(0)} %` };
  }
  if(lo <= 0 && hi >= 0) return { status:"Inconclusive", cls:"sim", text:`Δ MAE ${f(h.diff_mean)} ${span} spans zero` };
  return lo > 0 ? { status:"Supported", cls:"built", text:`Δ MAE ${f(h.diff_mean)} ${span} (positive = AquaSense better)` } : { status:"Not supported", cls:"bad", text:`Δ MAE ${f(h.diff_mean)} ${span}: reference is better` };
}
const ciWhiskerPlugin = { id:"ciWhiskers", afterDatasetsDraw(chart){ const { ctx } = chart; chart.data.datasets.forEach((ds, di) => { if(!ds._cis) return; const meta = chart.getDatasetMeta(di), ys = chart.scales.y;
  ctx.save(); ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--ink").trim() || "#efeae0"; ctx.lineWidth = 1.6;
  meta.data.forEach((bar, i) => { const ci = ds._cis[i]; if(!ci || ci.length < 2) return; const y0 = ys.getPixelForValue(ci[0]), y1 = ys.getPixelForValue(ci[1]), x = bar.x; ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.moveTo(x - 4, y0); ctx.lineTo(x + 4, y0); ctx.moveTo(x - 4, y1); ctx.lineTo(x + 4, y1); ctx.stroke(); }); ctx.restore(); }); } };
function destroyCharts(){ Object.values(chartInstances).forEach(c => c && c.destroy()); for(const k in chartInstances) delete chartInstances[k]; }
const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function renderResultsUI(){
  destroyCharts(); const r = loadedResults, m = (r && r.meta) || {};
  $("hyp-grid").innerHTML = HYP_META.map(hm => { const res = r && r.hypotheses ? evalHypothesis(r.hypotheses[hm.id]) : { status:"Not evaluated", cls:"plan", text:"Awaiting results.json" };
    const ref = r && r.hypotheses && r.hypotheses[hm.id] && r.hypotheses[hm.id].reference;
    return `<div class="hyp-card" data-status="${res.status}"><div class="bar" style="justify-content:space-between"><strong>${hm.id}</strong><span class="pill ${res.cls}">${res.status}</span></div><div style="font-weight:600;margin-top:4px">${hm.title}</div><div class="small muted">${hm.desc}</div><div class="small mono" style="margin-top:6px">${esc(res.text)}</div>${ref ? `<div class="ref">vs ${esc(ref)}</div>` : ""}</div>`; }).join("");
  const nb = ["chart-cmp-wrap", "chart-cov-wrap", "chart-rel-wrap", "chart-abl-wrap", "tbl-site-wrap", "tbl-param-wrap"];
  if(!r){
    $("res-meta").innerHTML = 'Status: <strong>Not evaluated</strong> (no <code class="mono">results.json</code> loaded).'; $("res-clear").style.display = "none"; $("res-banners").innerHTML = ""; $("res-prov").innerHTML = "";
    nb.forEach(id => { $(id).className = "not-eval"; $(id).innerHTML = 'Not evaluated: load <code>results.json</code><br><button type="button" class="prev-btn" style="margin-top:8px">Preview with synthetic sample</button>'; $(id).querySelector(".prev-btn").onclick = () => $("res-sample").click(); }); return;
  }
  $("res-clear").style.display = "inline-block";
  $("res-meta").innerHTML = `Target <strong>${esc(m.target || "—")}</strong> · horizon <strong>${esc(m.horizon_h || "—")} h</strong> · seeds <code class="mono">${esc(JSON.stringify(m.seeds || []))}</code> · version <code class="mono">${esc(m.pipeline_version || m.data_version || "—")}</code> · scope <code class="mono">${esc(m.eval_scope || "—")}</code>`;
  let ban = ""; if(m.synthetic) ban += `<div class="banner synthetic"><strong>SYNTHETIC SMOKE-TEST DATA.</strong> ${esc(m.synthetic_notice || "These numbers only prove the pipeline runs end to end. They are not scientific results.")}</div>`;
  if(m.warnings && m.warnings.length) ban += `<div class="banner warn"><strong>Pipeline warnings</strong><ul>${m.warnings.map(w => `<li>${esc(w)}</li>`).join("")}</ul></div>`;
  if(r.interval_summary){ const i = r.interval_summary; ban += `<div class="banner info"><strong>Conformal summary:</strong> nominal ${(i.nominal * 100).toFixed(0)} %, coverage ${(i.coverage_before * 100).toFixed(1)} % → <strong>${(i.coverage_after * 100).toFixed(1)} %</strong> after calibration, mean width ${Number(i.mean_width_after).toFixed(1)}. Calibrated on ${esc(i.calibrated_on)}; evaluated on ${esc(i.evaluated_on)}.</div>`; }
  $("res-banners").innerHTML = ban;
  const dc = m.data_completeness; $("res-prov").innerHTML = dc ? `<h2 style="font-size:1rem">Data provenance</h2><div style="overflow-x:auto"><table class="data-tbl prov-table"><thead><tr><th>Site</th><th>Stream</th><th>Complete</th><th>Source</th><th class="num">Rows</th><th>Error</th></tr></thead><tbody>${Object.entries(dc).map(([site, mods]) => Object.entries(mods).map(([mod, v]) => `<tr><td>${esc(site)}</td><td>${esc(mod)}</td><td class="${v.complete ? "ok" : "no"}">${v.complete ? "yes" : "NO"}</td><td>${esc(v.source)}</td><td class="num">${Number(v.rows || 0).toLocaleString()}</td><td>${esc(v.error || "")}</td></tr>`).join("")).join("")}</tbody></table></div>` : "";
  if(typeof Chart !== "undefined"){
    const css = getComputedStyle(document.documentElement), ink = css.getPropertyValue("--ink").trim(), iot = css.getPropertyValue("--iot").trim() || "#d4a24c", sat = css.getPropertyValue("--sat").trim() || "#6fb8d6", lu = css.getPropertyValue("--lu").trim() || "#8bc34a";
    const metric = $("res-metric").value, cfgs = r.configs || [], base = { responsive: true, maintainAspectRatio: false, plugins: { legend: { labels: { color: ink } } } };
    const mk = (wrap, id, cfg) => { $(wrap).className = "chart-box"; $(wrap).innerHTML = `<canvas id="${id}"></canvas>`; chartInstances[id] = new Chart($(id), cfg); };
    mk("chart-cmp-wrap", "ch-cmp", { type: "bar", data: { labels: cfgs.map(c => c.name), datasets: [{ label: metric.toUpperCase(), data: cfgs.map(c => c[metric] ? c[metric].mean : 0), _cis: cfgs.map(c => c[metric] ? c[metric].ci : null), backgroundColor: iot, borderRadius: 5 }] }, options: Object.assign({}, base, { scales: { x: { ticks: { color: ink } }, y: { ticks: { color: ink } } } }), plugins: [ciWhiskerPlugin] });
    const covs = ($("res-cov-scope").value === "in" && r.coverage_in_distribution) ? r.coverage_in_distribution : (r.coverage_by_sat_age || []);
    mk("chart-cov-wrap", "ch-cov", { type: "bar", data: { labels: covs.map(x => x.stratum), datasets: [{ label: "Before conformal", data: covs.map(x => x.before), backgroundColor: sat }, { label: "After conformal", data: covs.map(x => x.after), backgroundColor: iot }, { label: "Nominal", data: covs.map(x => x.nominal), type: "line", borderColor: ink, borderDash: [5, 4], pointRadius: 0 }] }, options: Object.assign({}, base, { scales: { x: { ticks: { color: ink } }, y: { min: 0, max: 1, ticks: { color: ink } } } }) });
    const rel = r.reliability || [], rel2 = r.reliability_in_distribution || [];
    mk("chart-rel-wrap", "ch-rel", { type: "line", data: { labels: rel.map(x => x.nominal), datasets: [{ label: "Observed (evaluation set)", data: rel.map(x => x.observed), borderColor: iot, backgroundColor: iot, tension: .2 }].concat(rel2.length ? [{ label: "Observed (in-distribution)", data: rel2.map(x => x.observed), borderColor: lu, backgroundColor: lu, tension: .2 }] : []).concat([{ label: "Ideal 1:1", data: rel.map(x => x.nominal), borderColor: sat, borderDash: [4, 4], pointRadius: 0 }]) }, options: Object.assign({}, base, { scales: { x: { ticks: { color: ink } }, y: { min: 0, max: 1, ticks: { color: ink } } } }) });
    const abls = r.ablations || [];
    mk("chart-abl-wrap", "ch-abl", { type: "bar", data: { labels: abls.map(a => a.name), datasets: [{ label: "MAE", data: abls.map(a => a.mae ? a.mae.mean : 0), _cis: abls.map(a => a.mae ? a.mae.ci : null), backgroundColor: lu, borderRadius: 5 }] }, options: Object.assign({}, base, { scales: { x: { ticks: { color: ink } }, y: { ticks: { color: ink } } } }), plugins: [ciWhiskerPlugin] });
  }
  const ps = r.per_site || [], cfgs = r.configs || [], nameOf = id => { const c = cfgs.find(x => x.id === id); return c ? c.name : id; };
  $("tbl-site-wrap").className = ""; $("tbl-site-wrap").innerHTML = ps.length ? `<table class="data-tbl"><thead><tr><th>Site</th><th>Config</th><th class="num">MAE</th><th class="num">NSE</th></tr></thead><tbody>${ps.map(x => `<tr><td>${esc(x.site)}</td><td>${esc(nameOf(x.config))}</td><td class="num">${Number(x.mae).toFixed(3)}</td><td class="num">${Number(x.nse).toFixed(3)}</td></tr>`).join("")}</tbody></table>` : '<p class="note">No per_site rows.</p>';
  $("tbl-param-wrap").className = ""; $("tbl-param-wrap").innerHTML = cfgs.length ? `<table class="data-tbl"><thead><tr><th>Config</th><th class="num">Params</th><th class="num">Train (s)</th><th>Tuned hyper-parameters</th></tr></thead><tbody>${cfgs.map(c => `<tr><td>${esc(c.name)}</td><td class="num">${Number(c.params || 0).toLocaleString()}</td><td class="num">${Number(c.train_s || 0).toFixed(1)}</td><td class="small mono">${c.hparams ? esc(JSON.stringify(c.hparams)) : "—"}</td></tr>`).join("")}</tbody></table>` : '<p class="note">No configs.</p>';
}
window._chartsRefresh = () => { if(loadedResults) renderResultsUI(); };
$("res-metric").onchange = $("res-cov-scope").onchange = () => { if(loadedResults) renderResultsUI(); };
$("res-clear").onclick = () => { loadedResults = null; $("res-error").style.display = "none"; renderResultsUI(); };
$("res-sample").onclick = () => { loadedResults = SAMPLE_RESULTS; $("res-error").style.display = "none"; renderResultsUI(); };
function handleResultsFile(file){
  if(!file) return; const rd = new FileReader();
  rd.onload = () => { try { const obj = JSON.parse(String(rd.result)); if(!obj || !Array.isArray(obj.configs) || !obj.hypotheses) throw new Error("Missing configs[] or hypotheses{}."); loadedResults = obj; $("res-error").style.display = "none"; renderResultsUI(); }
    catch(err){ $("res-error").style.display = "block"; $("res-error").textContent = "Invalid results.json: " + err.message; } };
  rd.readAsText(file);
}
$("res-file").onchange = e => handleResultsFile(e.target.files[0]);
$("res-drop").addEventListener("dragover", e => { e.preventDefault(); $("res-drop").classList.add("drag"); });
$("res-drop").addEventListener("dragleave", () => $("res-drop").classList.remove("drag"));
$("res-drop").addEventListener("drop", e => { e.preventDefault(); $("res-drop").classList.remove("drag"); handleResultsFile(e.dataTransfer.files[0]); });
renderResultsUI(); renderLab();

/* ---------- routing ---------- */
function switchPage(pageId){
  document.querySelectorAll(".page-btn").forEach(b => b.setAttribute("aria-current", b.dataset.page === pageId ? "page" : "false"));
  document.querySelectorAll(".page-panel").forEach(p => p.classList.toggle("active", p.id === "page-" + pageId));
  try { history.replaceState(null, "", "#" + pageId); } catch {}
  window.scrollTo({ top: 0, behavior: "smooth" });
}
document.querySelectorAll("[data-page]").forEach(b => b.onclick = () => switchPage(b.dataset.page));
document.querySelectorAll("[data-nav]").forEach(b => b.onclick = () => switchPage(b.dataset.nav));

/* ---------- demo ---------- */
const DEMO_STEPS = [
  { page:"home", text:"1. The four building blocks: tap a tag and watch the globe and the explainer respond.", actionLabel:"Show Sentinel-2", action:() => selectComp("s2", true) },
  { page:"home", text:"2. Water to body to DNA: switch to contaminated water and see organs, blood flow and DNA react.", actionLabel:"Contaminate the water", action:() => { WATER.bad = true; WATER.stressor = "ph_metals"; renderLab(); dnaTarget = 4; dnaAuto = false; } },
  { page:"hw", text:"2b. Real-looking hardware: orbit the buoy, click the turbidity sensor, open the exploded view.", actionLabel:"Select turbidity & explode", action:() => { selectPart("turbidity"); if(!hwExploded) $("hw-explode").click(); } },
  { page:"hw", text:"3. Break the probe: flatline, then QC mask, then a wider 24 h band right below.", actionLabel:"Break the probe", action:() => { Sim.fault = true; syncControls(); } },
  { page:"hw", text:"4. Clouds and the resampling trap: set 80 % cloud cover and show the resampled-grid view.", actionLabel:"80 % clouds + resampled view", action:() => { Sim.cloud = .8; if(!Sim.rs) $("rs").click(); syncControls(); } },
  { page:"project", text:"5. Honest results: the pipeline, then preview the layout with the flagged synthetic file.", actionLabel:"Load synthetic preview", action:() => $("res-sample").click() }
];
let demoIdx = 0;
function showDemoStep(){ const st = DEMO_STEPS[demoIdx]; $("demo-step-label").textContent = `Step ${demoIdx + 1} of ${DEMO_STEPS.length}`; $("demo-step-text").textContent = st.text; $("demo-action").textContent = st.actionLabel; switchPage(st.page); }
$("demo-toggle").onclick = () => { const bar = $("demo-bar"), open = !bar.classList.contains("open"); bar.classList.toggle("open", open); if(open){ demoIdx = 0; showDemoStep(); } };
$("demo-prev").onclick = () => { demoIdx = (demoIdx - 1 + DEMO_STEPS.length) % DEMO_STEPS.length; showDemoStep(); };
$("demo-next").onclick = () => { demoIdx = (demoIdx + 1) % DEMO_STEPS.length; showDemoStep(); };
$("demo-action").onclick = () => DEMO_STEPS[demoIdx].action();
$("demo-close").onclick = () => $("demo-bar").classList.remove("open");

/* ---------- voice narration (browser speech synthesis, works offline) ---------- */
const NARR = { on: false, i: 0, steps: [], speed: 1, tok: 0, timer: 0 };
function narrationSteps(){
  const bad = WATER.bad, s = BIO_STRESSORS.find(x => x.id === WATER.stressor) || BIO_STRESSORS[0], st = [];
  if(bad){
    st.push({ stage: 0, text: `This is what happens when river water is contaminated by ${s.title.toLowerCase()}. The warning sign is ${s.param}.` });
    const organs = STRESS_ORGANS[s.id].map(k => ORGANS[k].name.toLowerCase() + ": " + ORGANS[k].bad).join(" ");
    st.push({ stage: 0, text: `In the body, the main targets are the ${s.organ.toLowerCase()}. ${organs}` });
    DNA_STAGES.forEach((d, i) => st.push({ stage: i, text: `Zooming in, stage ${i + 1}, the ${d.n.toLowerCase()}. ${d.bad}` }));
    st.push({ stage: 4, text: `${s.cellular} AquaSense helps because it ${s.aquasense.charAt(0).toLowerCase() + s.aquasense.slice(1)}` });
  } else {
    st.push({ stage: 0, text: "This is healthy river water: clear, near neutral, well oxygenated, with low sediment and no metals. Every organ works normally and blood flows clean." });
    DNA_STAGES.forEach((d, i) => st.push({ stage: i, text: `Zooming in, stage ${i + 1}, the ${d.n.toLowerCase()}. ${d.ok}` }));
    st.push({ stage: 4, text: "Clean water adds no oxidants or metals, so the cell's own repair machinery easily keeps up. AquaSense watches for storms that could push turbidity out of this healthy range." });
  }
  return st;
}
function stopNarration(){ NARR.on = false; clearTimeout(NARR.timer); NARR.tok++; if("speechSynthesis" in window) speechSynthesis.cancel(); const b = $("narrate-btn"); if(b){ b.setAttribute("aria-pressed", "false"); b.innerHTML = "&#128266; Explain how it affects"; } dnaRefresh(); }
const SPEEDS = [1, 1.5, 2];
function speakStep(){
  if(!NARR.on) return; if(NARR.i >= NARR.steps.length){ stopNarration(); dnaAuto = true; $("dna-play").classList.add("on"); return; }
  const tok = ++NARR.tok;
  const step = NARR.steps[NARR.i]; dnaTarget = step.stage; dnaAuto = false; $("dna-play").classList.remove("on");
  $("dna-label").innerHTML = "<b>&#128266; Narration</b> · " + esc(step.text);
  const u = new SpeechSynthesisUtterance(step.text); u.rate = NARR.speed; u.lang = "en-US";
  const v = speechSynthesis.getVoices().find(x => /en[-_](US|GB|IN)/i.test(x.lang) && /natural|google|samantha|zira|aria|female/i.test(x.name)) || speechSynthesis.getVoices().find(x => /^en/i.test(x.lang)); if(v) u.voice = v;
  u.onend = () => { if(NARR.on && tok === NARR.tok){ NARR.i++; NARR.timer = setTimeout(speakStep, 350 / NARR.speed); } };
  u.onerror = () => { if(NARR.on && tok === NARR.tok){ NARR.i++; speakStep(); } };
  speechSynthesis.speak(u);
}
$("narrate-btn").onclick = () => {
  if(!("speechSynthesis" in window)){ $("narrate-btn").textContent = "Voice not supported in this browser"; return; }
  if(NARR.on){ stopNarration(); return; }
  NARR.on = true; NARR.i = 0; NARR.steps = narrationSteps(); const b = $("narrate-btn"); b.setAttribute("aria-pressed", "true"); b.innerHTML = "&#9632; Stop narration";
  speechSynthesis.cancel(); $("lab").scrollIntoView({ behavior: "smooth", block: "start" }); speakStep();
};
/* narration speed: click cycles 1x -> 1.5x -> 2x -> 1x; a running narration restarts the current sentence at the new speed */
$("narrate-speed").onclick = () => {
  NARR.speed = SPEEDS[(SPEEDS.indexOf(NARR.speed) + 1) % SPEEDS.length];
  const label = (NARR.speed === 1 ? "1" : String(NARR.speed)) + "\u00d7";
  $("narrate-speed-val").textContent = label; $("narrate-speed").setAttribute("aria-label", "Narration speed " + label.replace("\u00d7", "x") + ". Click to change speed.");
  if(NARR.on && "speechSynthesis" in window){ clearTimeout(NARR.timer); NARR.tok++; speechSynthesis.cancel(); NARR.timer = setTimeout(speakStep, 80); }
};
document.querySelectorAll(".seg button").forEach(b => b.addEventListener("click", () => { if(NARR.on) stopNarration(); }));
window.addEventListener("beforeunload", () => { if("speechSynthesis" in window) speechSynthesis.cancel(); });
const _switchPage0 = switchPage; switchPage = function(id){ if(NARR.on && id !== "home") stopNarration(); _switchPage0(id); };

/* ---------- reveal + counters ---------- */
(function(){
  const io = ("IntersectionObserver" in window) ? new IntersectionObserver(es => es.forEach(e => { if(e.isIntersecting){ e.target.classList.add("in"); io.unobserve(e.target); } }), { threshold: .08 }) : null;
  document.querySelectorAll(".reveal").forEach(el => io ? io.observe(el) : el.classList.add("in"));
  document.querySelectorAll("[data-count]").forEach(el => { const to = +el.dataset.count; let t0 = null; const step = ts => { if(t0 === null) t0 = ts; const p = Math.min(1, (ts - t0) / 1100); el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3))); if(p < 1) requestAnimationFrame(step); }; requestAnimationFrame(step); });
})();
const initHash = (location.hash || "").slice(1); if(["home", "hw", "comp", "project", "about"].includes(initHash)) switchPage(initHash);

/* ---------- main loop ---------- */
const inView = id => { const e = $(id); if(!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < (window.innerHeight || 800); };
let prev = performance.now();
function loop(now){
  const dt = Math.min(.1, (now - prev) / 1000); prev = now;
  if(Sim.play) adv(dt * Sim.speed);
  Sim.fwPhaseTimer += dt;
  if(Sim.fwPhaseTimer > .55){ Sim.fwPhaseTimer = 0; const len = Sim.fwLang === "cpp" ? FW_CPP.length : FW_PY.length; Sim.fwLine = Sim.fwLine < 7 ? 7 : 7 + ((Sim.fwLine - 6) % Math.max(1, len - 8)); }
  const F = fc();
  try {
    if($("page-home").classList.contains("active")){
      if(inView("earth-host")){ if(!earth3d) initEarth3D(); updateEarth3D(now); }
      if(inView("cx-cv")) drawExplorer(now);
      if(inView("body-host")){ if(!body3d) initBody(); updateBody(now); }
      if(inView("dna-host")){ if(!dna3d) initDna(); updateDna(now); }
    }
    if($("page-hw").classList.contains("active")){ if(inView("hw-canvas-host")){ if(!hw3d) initHw3D(); updateHw3D(now); } draw(F); }
  } catch(err){ if(!window.__loopErr){ window.__loopErr = err; console.error("render error", err); } }
  if(now - uiT > 120){ ui(F); uiT = now; }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
