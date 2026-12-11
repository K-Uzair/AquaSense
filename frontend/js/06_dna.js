/* ===== Zoom cascade: tissue -> cell -> nucleus -> chromosome -> DNA double helix ===== */
let dna3d = null;
const DNA_STAGES = [
  { n:"Tissue", ok:"Cells in the gut lining and liver sit against tiny blood vessels that deliver whatever the water carried in.", bad:"Contaminants cross the lining; inflamed, damaged cells (red) appear among healthy ones." },
  { n:"Cell", ok:"Intact membrane, mitochondria making ATP, nucleus protected at the centre.", bad:"Reactive oxygen species (red) attack the membrane and mitochondria; the cell swells irregularly." },
  { n:"Nucleus", ok:"Chromatin is neatly packed inside the nuclear envelope.", bad:"Chromatin shows fragmentation; oxidative stress reaches the nucleus." },
  { n:"Chromosome", ok:"Two sister chromatids joined at the centromere, packed for division.", bad:"Breaks and gaps appear in a chromatid: chromosomal instability." },
  { n:"DNA", ok:"Intact double helix: A–T and G–C pairs held by hydrogen bonds; a repair enzyme (green) proofreads it.", bad:"Oxidised bases (red), a strand break and missing base pairs. Repair enzymes are overwhelmed." }
];
const BASE_COL = [0xe3b664, 0x6fb8d6, 0x8bc34a, 0xc58af9];
let dnaP = 0, dnaTarget = 0, dnaAuto = true, dnaTimer = 0;

function tm(color, opacity, extra){ const m = new THREE.MeshPhongMaterial(Object.assign({ color, transparent: true, opacity: opacity == null ? 1 : opacity, shininess: 60 }, extra || {})); m.userData.base = m.opacity; return m; }
function bm(color, opacity){ const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: opacity == null ? 1 : opacity, depthWrite: false }); m.userData.base = m.opacity; return m; }

function buildCascade(){
  const R = THREE, groups = [], tickers = [];
  const rnd = (() => { let s = 11; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
  const ht = haloTex();
  // 0: tissue
  { const g = new R.Group(), cells = [];
    for(let i = 0; i < 46; i++){ const a = rnd() * 6.28, r = Math.sqrt(rnd()) * 1.55, y = (rnd() - .5) * 2.4; const x = Math.cos(a) * r, z = Math.sin(a) * r * .6 - .3;
      const c = new R.Mesh(new R.SphereGeometry(.2 + rnd() * .08, 18, 14), tm(0xe8a0b0, .85)); c.position.set(x, y, z); c.userData.bad = rnd() < .35; c.userData.b = new R.Color(0xe8a0b0);
      const n = new R.Mesh(new R.SphereGeometry(.09, 12, 10), tm(0x7a3d6a, .95)); c.add(n); g.add(c); cells.push(c); }
    const vess = new R.Mesh(new R.TubeGeometry(new R.CatmullRomCurve3([new R.Vector3(-2, -.9, .6), new R.Vector3(-.6, -.3, .75), new R.Vector3(.8, .3, .75), new R.Vector3(2, .9, .6)]), 40, .1, 10), tm(0xd0453a, .55)); g.add(vess);
    const pts = []; for(let i = 0; i < 36; i++) pts.push({ t: rnd(), s: .1 + rnd() * .08 }); const geo = new R.BufferGeometry(); geo.setAttribute("position", new R.BufferAttribute(new Float32Array(36 * 3), 3));
    const pm = new R.PointsMaterial({ color: 0xff7a5a, size: .09, map: ht, transparent: true, depthWrite: false, blending: R.AdditiveBlending }); pm.userData.base = 1; const flow = new R.Points(geo, pm); g.add(flow);
    const curve = new R.CatmullRomCurve3([new R.Vector3(-2, -.9, .6), new R.Vector3(-.6, -.3, .75), new R.Vector3(.8, .3, .75), new R.Vector3(2, .9, .6)]);
    tickers.push((t, bad, dt) => { cells.forEach(c => { const h = bad && c.userData.bad; c.material.color.copy(c.userData.b).lerp(new R.Color(0xe0403a), h ? .75 : 0); c.scale.setScalar(1 + (h ? .12 * Math.sin(t * 4 + c.position.x * 5) : .02 * Math.sin(t * 1.5 + c.position.y * 3))); });
      const p = geo.attributes.position; pts.forEach((q, i) => { q.t = (q.t + q.s * dt) % 1; const v = curve.getPoint(q.t); p.setXYZ(i, v.x, v.y, v.z); }); p.needsUpdate = true; pm.color.set(bad ? 0xa5703a : 0xff7a5a); });
    groups.push(g); }
  // 1: cell
  { const g = new R.Group(), mem = new R.Mesh(new R.SphereGeometry(1.45, 40, 30), new R.ShaderMaterial({ transparent: true, depthWrite: false, side: R.DoubleSide, uniforms: { col: { value: new R.Color(0x6fc5e8) }, alpha: { value: 1 } },
      vertexShader: `varying vec3 n; varying vec3 v; void main(){ n = normalize(normalMatrix*normal); vec4 m = modelViewMatrix*vec4(position,1.0); v = normalize(-m.xyz); gl_Position = projectionMatrix*m; }`,
      fragmentShader: `uniform vec3 col; uniform float alpha; varying vec3 n; varying vec3 v; void main(){ float f = pow(1.0-abs(dot(n,v)),2.0); gl_FragColor = vec4(col, (0.07+f*0.6)*alpha); }` }));
    mem.material.userData.shader = true; g.add(mem);
    const nuc = new R.Mesh(new R.SphereGeometry(.5, 24, 20), tm(0x5b4aa8, .95)); nuc.position.set(.1, .05, 0); g.add(nuc);
    const mito = []; for(let i = 0; i < 7; i++){ const a = i / 7 * 6.28 + .4, r = .85 + rnd() * .3; const m = new R.Mesh((R.CapsuleGeometry ? new R.CapsuleGeometry(.07, .22, 6, 10) : new R.CylinderGeometry(.08, .08, .34, 10)), tm(0xe3b664, .95)); m.position.set(Math.cos(a) * r, (rnd() - .5) * 1.0, Math.sin(a) * r * .8); m.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3); g.add(m); mito.push(m); }
    const er = new R.Mesh(new R.TorusKnotGeometry(.7, .035, 120, 6, 2, 3), tm(0x8bc34a, .6)); er.position.set(-.1, .0, 0); er.scale.set(1, .9, .9); g.add(er);
    const ribs = new R.Points(new R.BufferGeometry(), new R.PointsMaterial({ color: 0xffffff, size: .035, transparent: true, depthWrite: false })); ribs.material.userData.base = .9;
    { const p = []; for(let i = 0; i < 160; i++){ const a = rnd() * 6.28, b = Math.acos(2 * rnd() - 1), r = .6 + rnd() * .75; p.push(r * Math.sin(b) * Math.cos(a), r * Math.cos(b), r * Math.sin(b) * Math.sin(a)); } ribs.geometry.setAttribute("position", new R.Float32BufferAttribute(p, 3)); } g.add(ribs);
    const ros = rosCloud(60, 1.9, ht); g.add(ros.pts);
    tickers.push((t, bad) => { mem.material.uniforms.col.value.set(bad ? 0xe0584a : 0x6fc5e8); mem.scale.set(1 + (bad ? .07 * Math.sin(t * 3) : .015 * Math.sin(t)), 1 + (bad ? .06 * Math.cos(t * 2.4) : .015 * Math.cos(t)), 1); mito.forEach(m => m.material.color.set(bad ? 0x8a5a3a : 0xe3b664)); ros.update(t, bad); });
    groups.push(g); }
  // 2: nucleus
  { const g = new R.Group(), env = new R.Mesh(new R.SphereGeometry(1.4, 36, 28), new R.MeshPhongMaterial({ color: 0x5b4aa8, transparent: true, opacity: .22, side: R.DoubleSide, depthWrite: false })); env.material.userData.base = .22; g.add(env);
    for(let i = 0; i < 70; i++){ const b = Math.acos(2 * rnd() - 1), a = rnd() * 6.28; const p = new R.Mesh(new R.SphereGeometry(.035, 6, 6), bm(0xcfc4ff, .9)); p.position.set(1.4 * Math.sin(b) * Math.cos(a), 1.4 * Math.cos(b), 1.4 * Math.sin(b) * Math.sin(a)); g.add(p); }
    const nuc = new R.Mesh(new R.SphereGeometry(.28, 14, 12), tm(0xb48cf0, .95)); nuc.position.set(.5, .3, .2); g.add(nuc);
    const chrom = []; for(let k = 0; k < 6; k++){ const pts = []; let x = (rnd() - .5) * 1.2, y = (rnd() - .5) * 1.2, z = (rnd() - .5) * 1.2; for(let i = 0; i < 26; i++){ x += (rnd() - .5) * .5; y += (rnd() - .5) * .5; z += (rnd() - .5) * .5; const l = Math.hypot(x, y, z); if(l > .95){ x *= .95 / l; y *= .95 / l; z *= .95 / l; } pts.push(new R.Vector3(x, y, z)); }
      const m = new R.Mesh(new R.TubeGeometry(new R.CatmullRomCurve3(pts), 80, .035, 6), tm([0xe3b664, 0x6fb8d6, 0x8bc34a, 0xc58af9, 0xe8a0b0, 0x9fd8ee][k], .95)); g.add(m); chrom.push(m); }
    const ros = rosCloud(40, 1.6, ht); g.add(ros.pts);
    tickers.push((t, bad) => { chrom.forEach((c, i) => { c.material.color.set(bad && i % 2 === 0 ? 0xb4503a : [0xe3b664, 0x6fb8d6, 0x8bc34a, 0xc58af9, 0xe8a0b0, 0x9fd8ee][i]); c.rotation.y = Math.sin(t * .5 + i) * .08; }); ros.update(t, bad); });
    groups.push(g); }
  // 3: chromosome
  { const g = new R.Group(), arms = [];
    [-1, 1].forEach(s => { const pts = [[0, .0, 0], [s * .12, .5, 0], [s * .2, 1.0, 0], [s * .12, 1.4, 0]].map(p => new R.Vector3(...p)); const pts2 = pts.map(p => new R.Vector3(p.x, -p.y, p.z));
      [pts, pts2].forEach((pp, q) => { const m = new R.Mesh(new R.TubeGeometry(new R.CatmullRomCurve3(pp), 40, .13, 12), tm(s < 0 ? 0xe3b664 : 0x6fb8d6, .96)); g.add(m); arms.push({ m, s, q }); for(let b = 0; b < 8; b++){ const t = (b + 1) / 9, p = new R.CatmullRomCurve3(pp).getPoint(t); const band = new R.Mesh(new R.TorusGeometry(.134, .02, 6, 16), tm(b % 2 ? 0x1b1730 : 0xffffff, .55)); band.position.copy(p); band.rotation.x = Math.PI / 2; g.add(band); } }); });
    const cen = new R.Mesh(new R.SphereGeometry(.17, 16, 14), tm(0xfff2cc, .95)); g.add(cen);
    const gap = new R.Mesh(new R.TorusGeometry(.17, .03, 8, 20), tm(0xff3a2a, .95)); gap.position.set(.18, .8, 0); gap.rotation.x = 1.4; g.add(gap);
    const ros = rosCloud(30, 1.7, ht); g.add(ros.pts); g.scale.setScalar(1.15);
    tickers.push((t, bad) => { gap.visible = bad; gap.material.opacity = .5 + .4 * Math.sin(t * 6); arms.forEach(a => { if(bad && a.s > 0 && a.q === 0){ a.m.material.color.set(0xa05040); a.m.rotation.z = .05 * Math.sin(t * 8); } else { a.m.material.color.set(a.s < 0 ? 0xe3b664 : 0x6fb8d6); a.m.rotation.z = 0; } }); ros.update(t, bad); });
    groups.push(g); }
  // 4: DNA
  { const g = new R.Group(), N = 30, rise = .15, rad = .42, tw = .62, BR = 11, BG = 14, brk = [12, 13, 14, 15];
    const pt = (i, off) => new R.Vector3(Math.cos(i * tw + off) * rad, (i - N / 2) * rise, Math.sin(i * tw + off) * rad);
    const rungs = [], dmg = [];
    for(let strand = 0; strand < 2; strand++){ const off = strand * Math.PI; let seg = []; const flush = () => { if(seg.length > 1){ const pts = []; for(let a = 0; a < seg.length; a++) for(let f = 0; f < 4; f++) pts.push(pt(seg[a] + f / 4, off)); const m = new R.Mesh(new R.TubeGeometry(new R.CatmullRomCurve3(pts), pts.length * 3, .045, 8), tm(strand ? 0xcfe9f5 : 0xf2dca0, .95)); g.add(m); } seg = []; };
      for(let i = 0; i < N; i++){ if(strand === 0 && brk.includes(i)){ flush(); continue; } seg.push(i); } flush(); }
    for(let i = 0; i < N; i++){
      const a = pt(i, 0), b = pt(i, Math.PI), k4 = (i * 7 + 3) % 4, c1 = BASE_COL[k4], c2 = BASE_COL[k4 ^ 1];
      const mid = a.clone().add(b).multiplyScalar(.5), len = a.distanceTo(b), q = new R.Quaternion().setFromUnitVectors(new R.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      const h1 = new R.Mesh(new R.CylinderGeometry(.028, .028, len / 2, 8), tm(c1, .95)), h2 = new R.Mesh(new R.CylinderGeometry(.028, .028, len / 2, 8), tm(c2, .95));
      h1.position.copy(a.clone().add(mid).multiplyScalar(.5)); h2.position.copy(b.clone().add(mid).multiplyScalar(.5)); h1.quaternion.copy(q); h2.quaternion.copy(q);
      const s1 = new R.Mesh(new R.SphereGeometry(.065, 10, 8), tm(c1, .95)), s2 = new R.Mesh(new R.SphereGeometry(.065, 10, 8), tm(c2, .95)); s1.position.copy(a); s2.position.copy(b);
      const gp = new R.Group(); gp.add(h1, h2, s1, s2); g.add(gp); rungs.push({ gp, i, hs: [h1, h2] });
    }
    const markers = [BR, BG].map(i => { const m = new R.Sprite(new R.SpriteMaterial({ map: ht, color: 0xff3a2a, transparent: true, blending: R.AdditiveBlending, depthWrite: false })); m.material.userData.base = 1; m.position.copy(pt(i, 0)); m.scale.set(.55, .55, 1); g.add(m); return m; });
    const rep = new R.Mesh(new R.TorusGeometry(.24, .07, 10, 24), tm(0x6fe39a, .9)); rep.rotation.x = Math.PI / 2; g.add(rep);
    const ros = rosCloud(70, 1.2, ht, true); g.add(ros.pts);
    tickers.push((t, bad) => {
      rungs.forEach(r => { const missing = bad && (brk.includes(r.i) && r.i % 2 === 0); r.gp.visible = !(bad && (r.i === 13 || r.i === 14)); const ox = bad && (r.i === BR || r.i === BG); r.hs.forEach((h, k) => { if(ox && k === 0) h.material.color.set(0xff3a2a); }); });
      markers.forEach(m => { m.visible = bad; m.material.opacity = .5 + .5 * Math.sin(t * 6); });
      const yy = ((t * .25) % 1) * (N * rise) - (N * rise) / 2; rep.position.y = bad ? 99 : yy; rep.rotation.z = t * 2; rep.visible = !bad;
      ros.update(t, bad); });
    g.userData.helix = true; g.scale.setScalar(1.0); groups.push(g); }
  return { groups, tickers };
}
function rosCloud(n, rad, ht, tight){
  const geo = new THREE.BufferGeometry(), pos = new Float32Array(n * 3), seed = Array.from({ length: n }, (_, i) => ({ a: Math.random() * 6.28, b: Math.random() * 3.14, r: (tight ? .55 : .5) * rad + Math.random() * rad * .6, s: .5 + Math.random() }));
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const m = new THREE.PointsMaterial({ color: 0xff4a3a, size: .13, map: ht, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }); m.userData.base = 1; const pts = new THREE.Points(geo, m);
  return { pts, update(t, bad){ pts.visible = bad; if(!bad) return; const p = geo.attributes.position; seed.forEach((q, i) => { const a = q.a + t * q.s * .6, b = q.b + Math.sin(t * q.s + i) * .4, r = q.r * (1 + .12 * Math.sin(t * 2 * q.s + i)); p.setXYZ(i, r * Math.sin(b) * Math.cos(a), r * Math.cos(b), r * Math.sin(b) * Math.sin(a)); }); p.needsUpdate = true; } };
}
function setGroupAlpha(g, a){
  g.visible = a > .01;
  g.traverse(o => { const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []; ms.forEach(m => {
    if(m.uniforms && m.uniforms.alpha) m.uniforms.alpha.value = a; else if(m.userData.base !== undefined) m.opacity = m.userData.base * a; }); });
}

function initDna(){
  if(dna3d || typeof THREE === "undefined") return;
  const host = $("dna-host"); if(!host || !host.clientWidth) return;
  let renderer; try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { return; }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); renderer.setSize(host.clientWidth, host.clientHeight); host.innerHTML = ""; host.appendChild(renderer.domElement);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(40, host.clientWidth / host.clientHeight, .1, 40); camera.position.set(0, 0, 6.4);
  scene.add(new THREE.AmbientLight(0xffffff, .7)); const kl = new THREE.DirectionalLight(0xffffff, 1); kl.position.set(2, 3, 4); scene.add(kl); const rl = new THREE.DirectionalLight(0x6fb8d6, .6); rl.position.set(-3, -1, -2); scene.add(rl);
  const { groups, tickers } = buildCascade(); const holder = new THREE.Group(); groups.forEach(g => holder.add(g)); scene.add(holder);
  const st = { dragging: false, px: 0, rot: 0, last: 0 };
  host.addEventListener("pointerdown", e => { st.dragging = true; st.px = e.clientX; });
  window.addEventListener("pointermove", e => { if(st.dragging){ st.rot += (e.clientX - st.px) * .012; st.px = e.clientX; } });
  window.addEventListener("pointerup", () => { st.dragging = false; });
  window.addEventListener("resize", () => { const w = host.clientWidth || 300, h = host.clientHeight || 400; camera.aspect = w / h; camera.updateProjectionMatrix(); renderer.setSize(w, h); });
  dna3d = { renderer, scene, camera, groups, tickers, st, holder };
  $("dna-rail").innerHTML = DNA_STAGES.map((s, i) => `<button type="button" class="stage-pill" data-i="${i}">${i + 1}. ${s.n}</button>`).join("");
  $("dna-rail").querySelectorAll(".stage-pill").forEach(b => b.onclick = () => { dnaTarget = +b.dataset.i; dnaAuto = false; $("dna-play").classList.remove("on"); });
  $("dna-play").onclick = e => { dnaAuto = !dnaAuto; e.target.classList.toggle("on", dnaAuto); dnaTimer = 0; };
  dnaRefresh();
}
function dnaRefresh(){
  const cur = Math.round(dnaP), s = DNA_STAGES[Math.max(0, Math.min(DNA_STAGES.length - 1, cur))], bad = WATER.bad;
  const lab = $("dna-label"); if(lab) lab.innerHTML = `<b>${cur + 1}/${DNA_STAGES.length} ${s.n}</b> · ${bad ? s.bad : s.ok}`;
  document.querySelectorAll("#dna-rail .stage-pill").forEach((b, i) => b.classList.toggle("on", i === cur));
  const d = $("dna-detail"); if(d) d.innerHTML = bad
    ? `<h2>What the damage looks like</h2><p>${DNA_STAGES[4].bad}</p><p>Oxidative stress, metal ions and toxins attack DNA in several ways: oxidised bases (8-oxoguanine), single- and double-strand breaks, and cross-links. Cells repair most of it, but chronic exposure outpaces repair.</p><p class="note">Educational illustration, not a clinical or quantitative model.</p>`
    : `<h2>Why DNA stays intact</h2><p>${DNA_STAGES[4].ok}</p><p>Clean water delivers nutrients and removes waste without adding oxidants or metals, so the cell's own repair machinery keeps up with normal background damage.</p><p class="note">Educational illustration, not a clinical or quantitative model.</p>`;
}
let dnaLastStage = -1;
function updateDna(now){
  if(!dna3d) return; const { renderer, scene, camera, groups, tickers, st, holder } = dna3d, t = now / 1000, dt = Math.min(.05, st.last ? t - st.last : .016); st.last = t;
  if(dnaAuto){ dnaTimer += dt; if(dnaTimer > 3.4){ dnaTimer = 0; dnaTarget = (dnaTarget + 1) % groups.length; } }
  dnaP += (dnaTarget - dnaP) * Math.min(1, dt * (dnaTarget === 0 && dnaP > 2 ? 3.2 : 2.1));
  groups.forEach((g, i) => { const d = dnaP - i; let s, a; if(d > 0){ s = 1 + d * 2.6; a = Math.max(0, 1 - d * 1.15); } else { s = 1 + d * .72; a = Math.max(0, 1 + d * 1.25); } g.scale.setScalar(s * (i === 3 ? 1.15 : 1)); setGroupAlpha(g, a); });
  holder.rotation.y = st.rot + t * .25; holder.rotation.x = .12;
  const bad = WATER.bad; tickers.forEach(f => f(t, bad, dt));
  const cur = Math.round(dnaP); if(cur !== dnaLastStage){ dnaLastStage = cur; dnaRefresh(); }
  renderer.render(scene, camera);
}
