/* ===== Component explorer: four small interactive illustrations ===== */
let cxId = "iot";
const CX = { cloud: 0.5, drop: 0.3, fault: false, dev: 25, level: 80, stale: 2 };
function cxRand(i){ const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

function selectComp(id, fromTag){
  cxId = id; const c = COMP_INFO[id];
  document.querySelectorAll(".cx-tab").forEach(b => b.setAttribute("aria-selected", String(b.dataset.comp === id)));
  $("cx-title").textContent = c.title; $("cx-summary").textContent = c.summary;
  $("cx-facts").innerHTML = c.facts.map(f => `<dt>${f[0]}</dt><dd>${f[1]}</dd>`).join("");
  $("cx-chips").innerHTML = c.chips.map(x => `<span class="chip"><i style="background:${c.color}"></i>${x}</span>`).join("");
  $("cx-caption").textContent = c.caption;
  const ctl = $("cx-controls");
  const sl = (key, label, min, max, step, unit) => `<label>${label} <input type="range" data-k="${key}" min="${min}" max="${max}" step="${step}" value="${CX[key]}"> <b id="cxv-${key}">${CX[key]}${unit}</b></label>`;
  ctl.innerHTML = id === "iot" ? sl("drop", "Dropout rate", 0, 0.8, 0.05, "") + `<button type="button" id="cx-fault" class="warn">${CX.fault ? "Repair probe" : "Break probe"}</button>`
    : id === "s2" ? sl("cloud", "Cloud cover", 0, 1, 0.05, "")
    : id === "nlcd" ? sl("dev", "Developed land", 0, 80, 1, " %")
    : sl("level", "Nominal coverage", 50, 95, 5, " %") + sl("stale", "Satellite age", 0, 12, 1, " d");
  ctl.querySelectorAll("input").forEach(i => i.oninput = e => { CX[e.target.dataset.k] = +e.target.value; const v = $("cxv-" + e.target.dataset.k); if(v) v.textContent = e.target.value + (e.target.dataset.k === "dev" ? " %" : e.target.dataset.k === "stale" ? " d" : e.target.dataset.k === "level" ? " %" : ""); });
  const fb = $("cx-fault"); if(fb) fb.onclick = () => { CX.fault = !CX.fault; fb.textContent = CX.fault ? "Repair probe" : "Break probe"; };
  if(fromTag || true) setGlobeMode(c.globe);
}
document.querySelectorAll(".cx-tab").forEach(b => b.onclick = () => selectComp(b.dataset.comp));
document.querySelectorAll(".hero-tag").forEach(b => b.onclick = () => {
  if(globeMode === b.dataset.comp && cxId === b.dataset.comp && b.getAttribute("aria-pressed") === "true"){ setGlobeMode(null); return; }
  selectComp(b.dataset.comp, true);
  const el = $("cx-section"); if(el && el.scrollIntoView) setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "start" }), 250);
});

function cxCtx(){
  const cv = $("cx-cv"); if(!cv) return null;
  const w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
  if(cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)){ cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); return { g, w, h };
}
const CXF = "12px system-ui,sans-serif";

function cxIot(g, w, h, t){
  const col = "#e3b664", n = 40, spanH = 24, off = (t * 0.5) % 1;
  g.fillStyle = "#9aa0ab"; g.font = CXF; g.fillText("USGS / buoy stream: last 24 h (moving left)", 10, 18);
  const y0 = 60, y1 = h - 64;
  g.strokeStyle = "#232834"; g.lineWidth = 1; for(let i = 0; i <= 4; i++){ const y = y0 + (y1 - y0) * i / 4; g.beginPath(); g.moveTo(10, y); g.lineTo(w - 10, y); g.stroke(); }
  const k0 = Math.floor(t * 0.5); const pts = [];
  for(let i = 0; i < n; i++){
    const idx = k0 - n + i + 1; const x = 10 + (w - 20) * ((i + 1 - off) / n);
    const v = 0.5 + 0.28 * Math.sin(idx * 0.33) + 0.12 * Math.sin(idx * 0.9 + 1);
    const dropped = cxRand(idx) < CX.drop; const flat = CX.fault && i > n - 12;
    pts.push({ x, v: flat ? pts.length ? pts[pts.length - 1].v : v : v, dropped, flat });
  }
  g.strokeStyle = col; g.lineWidth = 2; g.beginPath(); let started = false;
  pts.forEach(p => { if(p.dropped){ started = false; return; } const y = y1 - p.v * (y1 - y0); if(!started){ g.moveTo(p.x, y); started = true; } else g.lineTo(p.x, y); }); g.stroke();
  pts.forEach(p => {
    const y = y1 - p.v * (y1 - y0);
    if(p.dropped){ g.fillStyle = "#4a4f5c"; g.fillRect(p.x - 1, y1 + 8, 2, 8); return; }
    g.beginPath(); g.arc(p.x, y, 3.4, 0, 6.3);
    if(p.flat){ g.strokeStyle = "#c9635b"; g.setLineDash([3, 3]); g.lineWidth = 1.6; g.arc(p.x, y, 7, 0, 6.3); g.stroke(); g.setLineDash([]); g.fillStyle = "#c9635b"; } else g.fillStyle = col; g.fill();
  });
  const last = pts.filter(p => !p.dropped && !p.flat).pop(); const age = last ? ((n - pts.indexOf(last) - 1) * spanH / n) : NaN;
  g.fillStyle = "#cfd3da"; g.fillText(`Gaps = dropouts (grey ticks). Last usable reading: ${isFinite(age) ? age.toFixed(1) + " h ago" : "none"}`, 10, h - 28);
  if(CX.fault){ g.fillStyle = "#c9635b"; g.fillText("Flatline detected: values masked, not imputed", 10, h - 10); }
  else { g.fillStyle = "#8b8f99"; g.fillText("Age of each reading becomes a model input", 10, h - 10); }
}

function cxS2(g, w, h, t){
  g.fillStyle = "#9aa0ab"; g.font = CXF; g.fillText("Sentinel-2 passes over one river reach (60 days)", 10, 18);
  const days = 60, pass = 5, x0 = 14, x1 = w - 14, yb = 110; let lastGood = -1; const marks = [];
  for(let d = 0; d <= days; d += pass){ const x = x0 + (x1 - x0) * d / days; const clear = cxRand(d + 3) >= CX.cloud; marks.push({ x, clear, d }); if(clear) lastGood = d; }
  g.strokeStyle = "#2a3040"; g.lineWidth = 2; g.beginPath(); g.moveTo(x0, yb); g.lineTo(x1, yb); g.stroke();
  marks.forEach(m => {
    if(m.clear){ g.fillStyle = "#6fb8d6"; g.beginPath(); g.arc(m.x, yb, 8, 0, 6.3); g.fill(); }
    else { g.fillStyle = "#3a4050"; g.beginPath(); g.ellipse(m.x, yb - 18, 11, 6, 0, 0, 6.3); g.ellipse(m.x - 6, yb - 22, 7, 5, 0, 0, 6.3); g.fill(); g.strokeStyle = "#c9635b"; g.lineWidth = 2; g.beginPath(); g.arc(m.x, yb, 8, 0, 6.3); g.stroke(); }
  });
  const now = days, ageD = lastGood < 0 ? NaN : now - lastGood; const nx = x1; g.strokeStyle = "#e3b664"; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(nx, 50); g.lineTo(nx, yb + 30); g.stroke(); g.setLineDash([]);
  g.fillStyle = "#e3b664"; g.fillText("now", nx - 24, 46);
  // NDTI strip
  const sy = 170, sh = 54, sw = w - 28; g.fillStyle = "#cfd3da"; g.fillText("River reach, NDTI from last usable pass", 14, sy - 8);
  const grd = g.createLinearGradient(14, 0, 14 + sw, 0); grd.addColorStop(0, "#1d4a66"); grd.addColorStop(.5, "#3b7e96"); grd.addColorStop(1, "#b08a52");
  g.fillStyle = grd; g.fillRect(14, sy, sw, sh);
  const stale = isFinite(ageD) ? Math.min(1, ageD / 20) : 1; g.fillStyle = `rgba(14,16,22,${0.1 + stale * 0.7})`; g.fillRect(14, sy, sw, sh);
  g.fillStyle = "#fff"; g.font = "600 13px system-ui"; g.fillText(isFinite(ageD) ? `Age of last clear image: ${ageD} days` : "No usable image in the window", 22, sy + 31); g.font = CXF;
  g.fillStyle = "#8b8f99"; g.fillText("Dimmer = staler. The model sees this age and trusts the image less.", 14, h - 12);
  const clearN = marks.filter(m => m.clear).length; g.fillStyle = "#cfd3da"; g.fillText(`${clearN} of ${marks.length} passes usable`, 14, h - 36);
}

function cxNlcd(g, w, h, t){
  const dev = CX.dev, rest = 100 - dev, agr = rest * 0.35, forest = rest * 0.4, wet = rest * 0.1, water = rest * 0.15;
  const cls = [["Developed", dev, "#c9635b"], ["Agriculture", agr, "#e3b664"], ["Forest", forest, "#3f8a4a"], ["Wetland", wet, "#2d6e55"], ["Water", water, "#6fb8d6"]];
  g.fillStyle = "#9aa0ab"; g.font = CXF; g.fillText("Upstream catchment of one gauge (30 m pixels)", 10, 18);
  const gx = 14, gy = 30, cell = Math.min((w - 28) / 28, 9), cols = 28, rows = 13; let order = [];
  cls.forEach(c => { const n = Math.round(c[1] / 100 * cols * rows); for(let i = 0; i < n; i++) order.push(c[2]); }); while(order.length < cols * rows) order.push("#6fb8d6");
  // scatter deterministically so classes look like patches
  const idxs = Array.from({ length: cols * rows }, (_, i) => i).sort((a, b) => (Math.floor(a / 4) % 7 + cxRand(Math.floor(a / 6) * 3 + 1)) - (Math.floor(b / 4) % 7 + cxRand(Math.floor(b / 6) * 3 + 1)));
  idxs.forEach((cellI, k) => { const cx_ = cellI % cols, cy_ = Math.floor(cellI / cols); g.fillStyle = order[k]; g.fillRect(gx + cx_ * (cell + 1.5), gy + cy_ * (cell + 1.5), cell, cell); });
  let x = 14; const by = 190, bw = w - 28; cls.forEach(c => { const ww = bw * c[1] / 100; g.fillStyle = c[2]; g.fillRect(x, by, ww, 22); x += ww; });
  g.fillStyle = "#cfd3da"; g.font = CXF; let lx = 14; cls.forEach(c => { g.fillStyle = c[2]; g.fillRect(lx, by + 36, 9, 9); g.fillStyle = "#cfd3da"; g.fillText(`${c[0]} ${c[1].toFixed(0)}%`, lx + 13, by + 45); lx += 13 + g.measureText(`${c[0]} ${c[1].toFixed(0)}%`).width + 10; });
  const runoff = 0.25 + 0.0065 * dev + 0.0015 * agr; g.fillStyle = "#fff"; g.font = "600 13px system-ui"; g.fillText(`Runoff tendency (illustrative): ${runoff.toFixed(2)}`, 14, by + 76); g.font = CXF;
  g.fillStyle = "#8b8f99"; g.fillText("Updates once a year, so it is a slow background token.", 14, h - 10);
}

function cxConf(g, w, h, t){
  g.fillStyle = "#9aa0ab"; g.font = CXF; g.fillText("24 h turbidity forecast with calibrated band", 10, 18);
  const n = 48, x0 = 16, x1 = w - 16, y0 = 40, y1 = h - 56;
  const zmap = { 50: 0.67, 55: 0.76, 60: 0.84, 65: 0.93, 70: 1.04, 75: 1.15, 80: 1.28, 85: 1.44, 90: 1.64, 95: 1.96 };
  const z = zmap[CX.level] || 1.28, sig = 0.06 * (1 + 0.09 * CX.stale), calib = 1 + 0.02 * CX.stale;
  const med = i => 0.5 + 0.2 * Math.sin(i / 7) + 0.08 * Math.sin(i / 3);
  const X = i => x0 + (x1 - x0) * i / (n - 1), Y = v => y1 - v * (y1 - y0);
  g.fillStyle = "rgba(197,138,249,.22)"; g.beginPath();
  for(let i = 0; i < n; i++) g.lineTo(X(i), Y(med(i) + z * sig * calib * (1 + i / 36)));
  for(let i = n - 1; i >= 0; i--) g.lineTo(X(i), Y(med(i) - z * sig * calib * (1 + i / 36))); g.fill();
  g.strokeStyle = "#c58af9"; g.lineWidth = 2; g.beginPath(); for(let i = 0; i < n; i++) g.lineTo(X(i), Y(med(i))); g.stroke();
  let inside = 0;
  for(let i = 0; i < n; i++){
    const u = (cxRand(i * 3 + 5) + cxRand(i * 3 + 6) + cxRand(i * 3 + 7)) / 3 - 0.5, truth = med(i) + u * 3.46 * sig * (1 + i / 36) * (1 + 0.0 * CX.stale);
    const inb = Math.abs(truth - med(i)) <= z * sig * calib * (1 + i / 36); if(inb) inside++;
    g.fillStyle = inb ? "#e3b664" : "#c9635b"; g.beginPath(); g.arc(X(i), Y(truth), 2.6, 0, 6.3); g.fill();
  }
  g.fillStyle = "#cfd3da"; g.fillText(`Observed inside band: ${(inside / n * 100).toFixed(0)}%  (nominal ${CX.level}%)`, 14, h - 30);
  g.fillStyle = "#8b8f99"; g.fillText(CX.stale > 6 ? "Staler inputs → conformal widens the band to keep its promise" : "Gold = inside, red = outside the band", 14, h - 10);
}

function drawExplorer(now){
  const c = cxCtx(); if(!c) return; const t = now / 1000;
  ({ iot: cxIot, s2: cxS2, nlcd: cxNlcd, conf: cxConf })[cxId](c.g, c.w, c.h, t);
}
selectComp("iot");
setGlobeMode(null);
