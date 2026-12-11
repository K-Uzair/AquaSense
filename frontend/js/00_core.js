"use strict";
const $ = id => document.getElementById(id);

/* ==================== THEME (BLACK-GOLD-WHITE DARK / LIGHT) ==================== */
(function initTheme(){
  const btn = $("theme-toggle");
  let isLight = false;
  btn.onclick = () => {
    isLight = !isLight;
    if(isLight) document.documentElement.setAttribute("data-theme", "light");
    else document.documentElement.removeAttribute("data-theme");
    btn.textContent = isLight ? "Surface: Light" : "Surface: Dark";
    if(window._chartsRefresh) window._chartsRefresh();
  };
})();

/* ==================== SHARED SIMULATION ENGINE (Sim / S) ==================== */
function rng(s){
  return () => {
    s |= 0; s = s + 0x6D2B79F5 | 0;
    let t = Math.imul(s ^ s >>> 15, 1 | s);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
let R = rng(42);
const storms = [];
{ let s = 60; while(s < 6000){ storms.push([s, 25 + R()*30]); s += 120 + R()*160; } }

const Sim = {
  t: 0, speed: 6, play: true, mean: 2, cloud: 0.4, fault: false, rs: false,
  turbBias: 12, dutySleep: false, batt: 84, rssi: -71,
  iot: [], sat: [], nI: 0, nS: 48, fv: 0, run: 0,
  serialLog: [], fwLang: "cpp", fwLine: 0, fwPhaseTimer: 0,
  pulseEvents: [], lastSatStatus: "No pass yet",
  zoomRange: null,
  layers: { iot: true, masked: true, sat: true, lu: true, fc: true }
};
const S = Sim;

function truth(t){
  let v = Sim.turbBias + 3 * Math.sin(2 * Math.PI * (t - 8) / 24);
  for(const [s, a] of storms) if(t > s) v += a * Math.exp(-(t - s) / 20);
  return v;
}
function pushSerial(line, bad){
  Sim.serialLog.push({ text: line, bad: !!bad });
  if(Sim.serialLog.length > 60) Sim.serialLog.shift();
}

function adv(dt){
  Sim.t += dt;
  const hour = ((Sim.t % 24) + 24) % 24;
  const sun = Math.max(0, Math.sin(Math.PI * (hour - 6) / 12)) * (1 - 0.65 * Sim.cloud);
  const drain = Sim.dutySleep ? 0.14 : 0.38;
  Sim.batt = Math.max(8, Math.min(100, Sim.batt + (sun * 0.9 - drain) * dt));

  while(Sim.nI <= Sim.t){
    const t = Sim.nI;
    let v = Math.max(1, truth(t) + (R() - 0.5) * 2);
    let ok = true;
    if(Sim.fault){
      if(!Sim.fv) Sim.fv = Sim.iot.length ? Sim.iot[Sim.iot.length - 1].v : v;
      v = Sim.fv; Sim.run++; ok = Sim.run < 4;
    } else { Sim.fv = 0; Sim.run = 0; }
    const temp = 22 + 3 * Math.sin(2 * Math.PI * (t - 15) / 24);
    const ph = 7.8 - 0.01 * v;
    const dox = 8.5 - 0.08 * (temp - 20) - 0.02 * v;
    const ec = Math.round(420 + 2 * v);
    Sim.rssi = Math.round(-68 - R() * 9);
    Sim.iot.push({ t, v, temp, ph, dox, ec, ok });

    const flag = ok ? "ok" : "masked(flatline)";
    pushSerial(`[t=${String(Math.floor(t)).padStart(4,"0")}h] turb=${v.toFixed(1)}FNU temp=${temp.toFixed(1)}C pH=${ph.toFixed(2)} ec=${ec} rssi=${Sim.rssi} batt=${Math.round(Sim.batt)}% qc=${flag}`, !ok);
    Sim.pulseEvents.push({ created: performance.now(), ok });
    if(Sim.pulseEvents.length > 16) Sim.pulseEvents.shift();

    Sim.nI = t + Math.max(0.15, -Math.log(1 - R()) * Sim.mean * (Sim.dutySleep ? 1.5 : 1.0));
  }
  while(Sim.nS <= Sim.t){
    const t = Sim.nS;
    const clear = R() > Sim.cloud;
    const v = Math.max(1, truth(t) * 0.9 + (R() - 0.5) * 5);
    Sim.sat.push({ t, clear, v });
    Sim.lastSatStatus = clear ? `Pass @ ${Math.floor(t)}h: CLEAR (usable)` : `Pass @ ${Math.floor(t)}h: CLOUDY (masked)`;
    Sim.nS += 120;
  }
  while(Sim.iot.length && Sim.iot[0].t < Sim.t - 450) Sim.iot.shift();
  while(Sim.sat.length && Sim.sat[0].t < Sim.t - 900) Sim.sat.shift();
}
for(let i = 0; i < 369; i++) adv(1);

const gate = (a, tau, k) => isFinite(a) ? 1 / (1 + Math.exp((a - tau) / k)) : 0;
function fc(){
  const ok = Sim.iot.filter(o => o.ok), last = ok[ok.length - 1], iAge = last ? Sim.t - last.t : Infinity;
  const cs = Sim.sat.filter(s => s.clear), ls = cs[cs.length - 1], sAge = ls ? Sim.t - ls.t : Infinity, lAge = 4200 + Sim.t;
  const gI = gate(iAge, 12, 3), gS = gate(sAge, 240, 60), gL = gate(lAge, 8760, 2000);
  const rec = ok.slice(-5);
  let lvl = rec.length ? rec.reduce((a, o) => a + o.v, 0) / rec.length : NaN;
  if(ls && isFinite(lvl)) lvl += 0.15 * gS * (ls.v - lvl);
  const sig = 2.2 * (1 + Math.min(iAge, 60) / 6) * (1 + 0.6 * (1 - gS)) * (1 + 0.15 * (1 - gL));
  return { iAge, sAge, lAge, gI, gS, gL, lvl, sig, okF: iAge <= 48 };
}
const med = (F, h) => F.lvl + (Sim.turbBias + 2 - F.lvl) * (1 - Math.exp(-h / 30));
const half = (F, h) => 1.64 * F.sig * Math.sqrt(1 + h / 6);
function fmtAge(h){ return !isFinite(h) ? "none yet" : (h < 48 ? h.toFixed(1) + " h" : (h / 24).toFixed(1) + " days"); }

/* ==================== TIMELINE CANVAS ==================== */
let cvPoints = [], cvBounds = { L: 46, Rr: 600, t0: 0, t1: 24, ym: 40 }, cvDrag = { active: false, x0: 0, x1: 0 };

function draw(F){
  const c = $("cv");
  if(!c || !c.clientWidth) return;
  const dpr = Math.min(2, devicePixelRatio || 1), W = c.clientWidth, H = c.clientHeight;
  if(c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)){
    c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
  }
  const g = c.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const css = getComputedStyle(document.documentElement), col = n => css.getPropertyValue(n).trim();
  const ink = col("--ink"), mut = col("--mut"), line = col("--line"), iot = col("--iot"), sat = col("--sat"), lu = col("--lu"), bad = col("--bad");

  const L = 46, Rr = W - 14;
  const t0 = Sim.zoomRange ? Sim.zoomRange[0] : (Sim.t - 336);
  const t1 = Sim.zoomRange ? Sim.zoomRange[1] : (Sim.t + 24);
  const X = t => L + (t - t0) / (t1 - t0) * (Rr - L);
  const vis = Sim.iot.filter(o => o.t >= t0 && o.t <= t1);
  let ym = 40; vis.forEach(o => ym = Math.max(ym, o.v * 1.15));
  const Y = v => 236 - v / ym * 222;
  cvBounds = { L, Rr, t0, t1, ym, X, Y }; cvPoints = [];

  g.font = "12px system-ui, sans-serif"; g.textBaseline = "middle"; g.strokeStyle = line; g.lineWidth = 1; g.fillStyle = mut;
  const spanH = t1 - t0, stepH = spanH <= 72 ? 6 : 24;
  for(let d = Math.ceil(t0 / stepH) * stepH; d <= t1; d += stepH){
    const x = X(d); if(x < L || x > Rr) continue;
    g.beginPath(); g.moveTo(x, 8); g.lineTo(x, H - 18); g.stroke();
    if(stepH === 6 || Math.round(d / 24) % 3 === 0){
      g.textAlign = "center";
      const relH = d - Sim.t;
      g.fillText(Math.abs(relH) < 24 && stepH === 6 ? (relH >= 0 ? "+" : "") + Math.round(relH) + "h" : Math.round(relH / 24) + " d", x, H - 6);
    }
  }
  g.textAlign = "right"; [0, 0.5, 1].forEach(f => g.fillText(Math.round(ym * f), L - 6, Y(ym * f)));
  g.save(); g.translate(12, 124); g.rotate(-Math.PI / 2); g.textAlign = "center"; g.fillText("Turbidity (FNU)", 0, 0); g.restore();
  g.textAlign = "left"; g.fillText("Satellite", L + 4, 252); g.fillText("Land use", L + 4, 306);

  if(Sim.rs && Sim.layers.iot){
    const ok = Sim.iot.filter(o => o.ok);
    g.strokeStyle = mut; g.lineWidth = 1.2; g.beginPath();
    let j = 0, s0 = false;
    for(let h = Math.ceil(t0); h <= Math.min(Sim.t, t1); h++){
      while(j + 1 < ok.length && ok[j + 1].t <= h) j++;
      if(!ok[j] || ok[j].t > h) continue;
      const x = X(h), y = Y(ok[j].v);
      s0 ? g.lineTo(x, y) : g.moveTo(x, y); s0 = true;
    }
    g.stroke();
  }

  if(F.okF && Sim.layers.fc){
    g.fillStyle = col("--band"); g.beginPath();
    for(let i = 0; i <= 24; i++){ const tt = Sim.t + i; if(tt >= t0 && tt <= t1) g.lineTo(X(tt), Y(med(F, i) + half(F, i))); }
    for(let i = 24; i >= 0; i--){ const tt = Sim.t + i; if(tt >= t0 && tt <= t1) g.lineTo(X(tt), Y(Math.max(0, med(F, i) - half(F, i)))); }
    g.closePath(); g.fill();
    g.strokeStyle = iot; g.lineWidth = 2; g.setLineDash([5, 3]); g.beginPath();
    let started = false;
    for(let i = 0; i <= 24; i++){ const tt = Sim.t + i; if(tt < t0 || tt > t1) continue; started ? g.lineTo(X(tt), Y(med(F, i))) : g.moveTo(X(tt), Y(med(F, i))); started = true; }
    g.stroke(); g.setLineDash([]);
  }

  vis.forEach(o => {
    const x = X(o.t), y = Y(o.v);
    if(o.ok && Sim.layers.iot){
      g.fillStyle = iot; g.beginPath(); g.arc(x, y, 2.8, 0, Math.PI * 2); g.fill();
      cvPoints.push({ x, y, r: 7, kind: "IoT Sensor", t: o.t, val: o.v.toFixed(1) + " FNU", qf: "ok", age: Sim.t - o.t });
    } else if(!o.ok && Sim.layers.masked){
      g.strokeStyle = bad; g.lineWidth = 1.6;
      g.beginPath(); g.moveTo(x - 3.5, y - 3.5); g.lineTo(x + 3.5, y + 3.5); g.moveTo(x + 3.5, y - 3.5); g.lineTo(x - 3.5, y + 3.5); g.stroke();
      cvPoints.push({ x, y, r: 7, kind: "IoT Sensor", t: o.t, val: o.v.toFixed(1) + " FNU (flatline)", qf: "masked", age: Sim.t - o.t });
    }
  });

  const sv = Sim.sat.filter(s => s.t >= t0 - 120 && s.t <= t1), cl = sv.filter(s => s.clear);
  if(Sim.layers.sat){
    if(Sim.rs){
      g.fillStyle = sat; g.globalAlpha = 0.2;
      cl.forEach((s, i) => {
        const e = i + 1 < cl.length ? Math.min(cl[i + 1].t, t1) : Math.min(Sim.t, t1);
        const sx = Math.max(L, X(s.t)), ex = Math.min(Rr, X(e));
        if(ex > sx) g.fillRect(sx, 242, ex - sx, 20);
      });
      g.globalAlpha = 1; g.fillStyle = sat; g.textAlign = "right"; g.fillText("old value held as if current", Rr, 269);
    }
    sv.forEach(s => {
      if(s.t < t0 || s.t > t1) return;
      const x = X(s.t);
      if(s.clear){
        g.fillStyle = sat; g.beginPath(); g.moveTo(x, 243); g.lineTo(x + 7, 252); g.lineTo(x, 261); g.lineTo(x - 7, 252); g.closePath(); g.fill();
        cvPoints.push({ x, y: 252, r: 10, kind: "Satellite (Sentinel-2)", t: s.t, val: s.v.toFixed(1) + " FNU proxy", qf: "ok (clear)", age: Sim.t - s.t });
      } else {
        g.strokeStyle = sat; g.lineWidth = 1.6; g.beginPath(); g.arc(x, 252, 6, 0, Math.PI * 2); g.stroke();
        cvPoints.push({ x, y: 252, r: 10, kind: "Satellite (Sentinel-2)", t: s.t, val: "—", qf: "masked (clouds)", age: Sim.t - s.t });
      }
    });
  }

  if(Sim.layers.lu){
    g.fillStyle = lu; g.globalAlpha = 0.32; g.fillRect(L, 298, Rr - L, 16); g.globalAlpha = 1;
    g.fillStyle = ink; g.textAlign = "right"; g.fillText("NLCD product 2021, age " + Math.round(F.lAge / 24) + " d", Rr - 4, 306);
  }
  if(Sim.t >= t0 && Sim.t <= t1){
    g.strokeStyle = ink; g.lineWidth = 1.5; g.beginPath(); g.moveTo(X(Sim.t), 6); g.lineTo(X(Sim.t), H - 18); g.stroke();
    g.fillStyle = ink; g.textAlign = "right"; g.fillText("forecast origin", X(Sim.t) - 6, H - 34);
  }
  if(cvDrag.active){
    const xA = Math.min(cvDrag.x0, cvDrag.x1), xB = Math.max(cvDrag.x0, cvDrag.x1);
    g.fillStyle = "rgba(212,162,76,0.22)"; g.fillRect(xA, 6, xB - xA, H - 24);
    g.strokeStyle = iot; g.strokeRect(xA, 6, xB - xA, H - 24);
  }
}

(function bindTimelineInteractions(){
  const cv = $("cv"), tip = $("cv-tip");
  cv.addEventListener("mousemove", e => {
    const rect = cv.getBoundingClientRect(), mx = e.clientX - rect.left, my = e.clientY - rect.top;
    if(cvDrag.active){ cvDrag.x1 = Math.max(cvBounds.L, Math.min(cvBounds.Rr, mx)); tip.style.display = "none"; return; }
    let best = null, bestD = 999;
    for(const p of cvPoints){ const d = Math.hypot(p.x - mx, p.y - my); if(d <= p.r && d < bestD){ best = p; bestD = d; } }
    if(best){
      tip.style.display = "block";
      tip.style.left = Math.min(window.innerWidth - 265, e.clientX + 12) + "px";
      tip.style.top = Math.max(8, e.clientY - 60) + "px";
      tip.innerHTML = `<strong>${best.kind}</strong><br>Sim time: t=${best.t.toFixed(1)}h<br>Value: ${best.val}<br>Age: ${fmtAge(best.age)}<br>Flag: <code>${best.qf}</code>`;
    } else tip.style.display = "none";
  });
  cv.addEventListener("mouseleave", () => { tip.style.display = "none"; });
  cv.addEventListener("mousedown", e => { const r = cv.getBoundingClientRect(), mx = e.clientX - r.left; if(mx >= cvBounds.L && mx <= cvBounds.Rr) cvDrag = { active: true, x0: mx, x1: mx }; });
  window.addEventListener("mouseup", () => {
    if(!cvDrag.active) return;
    const xA = Math.min(cvDrag.x0, cvDrag.x1), xB = Math.max(cvDrag.x0, cvDrag.x1); cvDrag.active = false;
    if(xB - xA > 18){
      const { L, Rr, t0, t1 } = cvBounds;
      const nt0 = t0 + (xA - L) / (Rr - L) * (t1 - t0), nt1 = t0 + (xB - L) / (Rr - L) * (t1 - t0);
      if(nt1 - nt0 >= 6){ Sim.zoomRange = [nt0, nt1]; $("zoom-reset").style.display = "inline-block"; }
    }
  });
  $("zoom-reset").onclick = () => { Sim.zoomRange = null; $("zoom-reset").style.display = "none"; };
  $("tl-legends").querySelectorAll(".leg-btn").forEach(btn => {
    btn.onclick = () => { const k = btn.dataset.layer; Sim.layers[k] = !Sim.layers[k]; btn.classList.toggle("off", !Sim.layers[k]); };
  });
  $("export-csv").onclick = () => {
    const origin = Sim.t, rows = ["site_id,modality,variable,timestamp,value,quality_flag,age_h"], baseMs = Date.UTC(2026, 0, 1);
    const iso = h => new Date(baseMs + h * 3600000).toISOString();
    Sim.iot.forEach(o => rows.push(`SIM-NODE-01,iot,turbidity_fnu,${iso(o.t)},${o.v.toFixed(3)},${o.ok ? "ok" : "masked"},${(origin - o.t).toFixed(2)}`));
    Sim.sat.forEach(s => rows.push(`SIM-NODE-01,satellite,s2_ndti_proxy,${iso(s.t)},${s.clear ? s.v.toFixed(3) : ""},${s.clear ? "ok" : "masked"},${(origin - s.t).toFixed(2)}`));
    rows.push(`SIM-NODE-01,land_use,nlcd_impervious_frac,2021-07-01T00:00:00.000Z,0.184,ok,${(4200 + origin).toFixed(2)}`);
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" })); a.download = "aquasense_simulated_tokens.csv"; a.click(); URL.revokeObjectURL(a.href);
  };
})();

/* ==================== SHARED UI UPDATE (ui) ==================== */
let lastLen = 0, ledT = 0, uiT = 0;
function ui(F){
  const d = Math.floor(Sim.t / 24), h = Math.floor(Sim.t % 24);
  const clk = "Simulated day " + d + ", " + String(h).padStart(2, "0") + ":00";
  $("clock").textContent = clk; $("hw-clock").textContent = clk;
  const o = Sim.iot[Sim.iot.length - 1];
  if(o){
    $("rd").innerHTML = [["Turbidity", o.v.toFixed(1) + " FNU"], ["Temperature", o.temp.toFixed(1) + " °C"], ["pH", o.ph.toFixed(2)], ["Dissolved oxygen", o.dox.toFixed(1) + " mg/L"], ["Conductivity", o.ec + " µS/cm"]].map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join("");
    $("pkt").textContent = "Last packet " + fmtAge(Sim.t - o.t) + " ago";
    if(Sim.iot.length !== lastLen || o.t !== ledT){ lastLen = Sim.iot.length; ledT = o.t; $("led").classList.add("ping"); setTimeout(() => $("led").classList.remove("ping"), 240); }
  }
  const qcHTML = Sim.fault ? (Sim.run >= 4 ? '<span class="fault">Flatline detected! Readings are now masked, not repaired.</span>' : '<span class="fault">Probe stuck. QC needs a few identical readings to confirm flatline.</span>') : "Probe working normally.";
  $("qc").innerHTML = qcHTML;
  $("hw-qc-banner").innerHTML = qcHTML + (F.okF ? ` · Forecast 90% band half-width: ±${half(F, 24).toFixed(1)} FNU` : ' · <span class="fault">Forecast withheld (stale stream)</span>');
  const m = (n, a, g, c) => `<div><b>${n}</b> · age ${fmtAge(a)}<div class="meter"><i style="width:${Math.round(g * 100)}%;background:${c}"></i></div></div>`;
  $("ages").innerHTML = m("Sensor", F.iAge, F.gI, "var(--iot)") + m("Satellite (newest clear view)", F.sAge, F.gS, "var(--sat)") + m("Land use", F.lAge, F.gL, "var(--lu)");
  if(!F.okF) $("fc").innerHTML = '<p class="fault">Insufficient data: the sensor stream is too old (&gt;48 h), so no forecast is made.</p>';
  else {
    const mm = med(F, 24), hh = half(F, 24);
    $("fc").innerHTML = `<div class="big">${mm.toFixed(1)} FNU</div><p>Likely range ${Math.max(0, mm - hh).toFixed(1)} to ${(mm + hh).toFixed(1)} FNU (about 90%)</p><p class="note">Band half-width: ±${hh.toFixed(1)} FNU${isFinite(F.sAge) ? "" : ". No clear satellite view available"}</p>`;
  }
  const hour = ((Sim.t % 24) + 24) % 24, isDay = hour >= 6 && hour <= 18;
  $("hw-hud-status").textContent = `Simulated · ${Sim.fault ? (Sim.run >= 4 ? "FAULT MASKED" : "FLATLINE...") : "OK"} · ${o ? o.v.toFixed(1) : "—"} FNU`;
  $("hw-hud-sat").textContent = Sim.lastSatStatus;
  $("hw-hud-batt").textContent = `Batt: ${Math.round(Sim.batt)}% · ${isDay ? "Solar charging" : "Night discharge"}`;

  const sBox = $("serial-box"), atBottom = sBox.scrollHeight - sBox.scrollTop - sBox.clientHeight < 28;
  sBox.innerHTML = Sim.serialLog.slice(-24).map(l => `<div class="serial-line${l.bad ? " bad" : ""}">${l.text.replace(/</g,"&lt;")}</div>`).join("");
  if(atBottom) sBox.scrollTop = sBox.scrollHeight;
  $("fw-box").querySelectorAll(".fw-line").forEach((n, i) => n.classList.toggle("active", i === Sim.fwLine));
}

function syncControls(){
  $("play").textContent = Sim.play ? "Pause" : "Play"; $("play").classList.toggle("on", Sim.play);
  $("hw-play").textContent = Sim.play ? "Pause" : "Play"; $("hw-play").classList.toggle("on", Sim.play);
  $("spd").value = String(Sim.speed); $("hw-spd").value = String(Sim.speed);
  $("mean").value = String(Sim.mean); $("meanv").textContent = Sim.mean + " h";
  $("hw-mean").value = String(Sim.mean); $("hw-mean-v").textContent = Sim.mean + " h";
  const cp = Math.round(Sim.cloud * 100);
  $("cloud").value = String(cp); $("cloudv").textContent = cp + "%";
  $("hw-cloud").value = String(cp); $("hw-cloud-v").textContent = cp + "%";
  $("hw-turb").value = String(Sim.turbBias); $("hw-turb-v").textContent = Sim.turbBias + " FNU";
  [$("fault"), $("hw-fault")].forEach(b => { b.classList.toggle("on", Sim.fault); b.textContent = Sim.fault ? "Repair the probe" : "Break the probe"; });
  $("hw-sleep").classList.toggle("on", Sim.dutySleep); $("hw-sleep").textContent = Sim.dutySleep ? "Duty: Deep-sleep" : "Duty: Active";
}
$("play").onclick = $("hw-play").onclick = () => { Sim.play = !Sim.play; syncControls(); };
$("spd").onchange = $("hw-spd").onchange = e => { Sim.speed = +e.target.value; syncControls(); };
$("skip").onclick = () => { for(let i = 0; i < 120; i++) adv(1); };
$("mean").oninput = $("hw-mean").oninput = e => { Sim.mean = +e.target.value; syncControls(); };
$("cloud").oninput = $("hw-cloud").oninput = e => { Sim.cloud = +e.target.value / 100; syncControls(); };
$("hw-turb").oninput = e => { Sim.turbBias = +e.target.value; syncControls(); };
$("fault").onclick = $("hw-fault").onclick = () => { Sim.fault = !Sim.fault; syncControls(); };
$("hw-sleep").onclick = () => { Sim.dutySleep = !Sim.dutySleep; syncControls(); };
$("rs").onclick = e => { Sim.rs = !Sim.rs; e.target.classList.toggle("on", Sim.rs); e.target.textContent = Sim.rs ? "Hide resampled-grid view" : "Show resampled-grid view"; };
syncControls();

