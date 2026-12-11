/* ===== Realistic buoy lab: PBR materials, shadows, animated water, sky cycle, orbiting Sentinel-2 ===== */
let hw3d = null, hwExploded = false, hwHigh = true, stormUntil = 0;
const cvTex = (w, h, draw, rep) => { const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h); const t = new THREE.CanvasTexture(c); t.anisotropy = 4; t.encoding = THREE.sRGBEncoding; if(rep){ t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep[0], rep[1]); } return t; };

function pcbTexture(){ return cvTex(560, 280, (g, w, h) => {
  g.fillStyle = "#0e1b2a"; g.fillRect(0, 0, w, h); g.strokeStyle = "#16314a"; g.lineWidth = 1;
  for(let i = 0; i < 60; i++){ g.beginPath(); g.moveTo(Math.random() * w, Math.random() * h); g.lineTo(Math.random() * w, Math.random() * h); g.stroke(); }
  g.fillStyle = "#c8ccd2"; g.fillRect(250, 40, 220, 200); g.fillStyle = "#aeb3ba"; g.fillRect(256, 46, 208, 188);
  g.fillStyle = "#30343b"; g.font = "bold 20px monospace"; g.fillText("ESP-WROOM-32", 262, 100); g.font = "13px monospace"; g.fillText("FCC ID 2AC7Z-ESPWROOM32", 262, 124); g.fillText("CE  0700", 262, 144);
  g.strokeStyle = "#d4a24c"; g.lineWidth = 6; g.beginPath(); for(let x = 40; x < 240; x += 20){ g.moveTo(x, 30); g.lineTo(x, 60); g.lineTo(x + 10, 60); g.lineTo(x + 10, 30); } g.stroke();
  g.fillStyle = "#e8e6df"; g.font = "bold 14px monospace"; g.fillText("ESP32 DevKit V1", 20, 240); g.font = "10px monospace"; ["3V3","EN","VP","VN","D34","D35","D32","D33","D25","D26","D27","D14","D12","D13"].forEach((s, i) => g.fillText(s, 20 + i * 16, 18));
  g.fillStyle = "#101319"; g.fillRect(480, 90, 60, 100); g.fillStyle = "#2a2f38"; g.fillRect(14, 120, 40, 40); g.fillStyle = "#e8e6df"; g.fillText("CP2102", 488, 142);
}); }
function adcTexture(){ return cvTex(256, 160, (g, w, h) => { g.fillStyle = "#1456a8"; g.fillRect(0, 0, w, h); g.fillStyle = "#0b2f5e"; g.fillRect(10, 10, w - 20, h - 20); g.fillStyle = "#111"; g.fillRect(90, 50, 76, 50); g.fillStyle = "#e8e6df"; g.font = "bold 16px monospace"; g.fillText("ADS1115", 96, 80); g.font = "11px monospace"; ["VDD","GND","SCL","SDA","ADDR","ALRT","A0","A1","A2","A3"].forEach((s, i) => g.fillText(s, 14 + i * 22, 140)); }); }
function breadTexture(){ return cvTex(1024, 400, (g, w, h) => {
  g.fillStyle = "#efece4"; g.fillRect(0, 0, w, h); g.fillStyle = "#d6d2c6"; g.fillRect(0, h / 2 - 16, w, 32);
  g.fillStyle = "#c9635b"; g.fillRect(30, 18, w - 60, 4); g.fillStyle = "#3a4da0"; g.fillRect(30, 30, w - 60, 4); g.fillStyle = "#c9635b"; g.fillRect(30, h - 22, w - 60, 4); g.fillStyle = "#3a4da0"; g.fillRect(30, h - 34, w - 60, 4);
  g.fillStyle = "#1b1e24"; for(let x = 40; x < w - 40; x += 20){ for(let r = 0; r < 5; r++){ g.fillRect(x, 64 + r * 22, 8, 8); g.fillRect(x, h / 2 + 24 + r * 22, 8, 8); } g.fillRect(x, 44, 7, 7); g.fillRect(x, h - 48, 7, 7); }
  g.fillStyle = "#7c8088"; g.font = "bold 12px monospace"; for(let i = 1; i <= 30; i += 5) g.fillText(String(i), 36 + (i - 1) * 20, 56);
}); }
function solarTexture(){ return cvTex(512, 384, (g, w, h) => {
  g.fillStyle = "#0b1230"; g.fillRect(0, 0, w, h);
  const cw = (w - 20) / 6, ch = (h - 20) / 4;
  for(let i = 0; i < 6; i++) for(let j = 0; j < 4; j++){ const x = 10 + i * cw, y = 10 + j * ch; const gr = g.createLinearGradient(x, y, x + cw, y + ch); gr.addColorStop(0, "#1b2a6b"); gr.addColorStop(1, "#0f1a46"); g.fillStyle = gr; g.fillRect(x + 2, y + 2, cw - 4, ch - 4);
    g.strokeStyle = "#8a93b8"; g.lineWidth = 1.4; for(let k = 1; k < 4; k++){ g.beginPath(); g.moveTo(x + 2, y + k * ch / 4); g.lineTo(x + cw - 2, y + k * ch / 4); g.stroke(); } g.strokeStyle = "#b8bfd8"; g.lineWidth = 2; g.beginPath(); g.moveTo(x + cw / 3, y + 2); g.lineTo(x + cw / 3, y + ch - 2); g.moveTo(x + 2 * cw / 3, y + 2); g.lineTo(x + 2 * cw / 3, y + ch - 2); g.stroke(); }
}); }
function hullTexture(){ return cvTex(512, 128, (g, w, h) => { g.fillStyle = "#e9ecef"; g.fillRect(0, 0, w, h); g.fillStyle = "#ff7a1a"; g.fillRect(0, 0, w, 40); g.fillRect(0, 88, w, 40); g.fillStyle = "#1b2430"; g.font = "bold 40px system-ui"; g.fillText("AQUASENSE  N-01", 50, 82); g.fillStyle = "#fff"; g.globalAlpha = .1; for(let i = 0; i < 400; i++) g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }, [1, 1]); }
function sandTexture(){ return cvTex(512, 512, (g, w, h) => { g.fillStyle = "#6b5a43"; g.fillRect(0, 0, w, h); for(let i = 0; i < 9000; i++){ const v = 70 + Math.random() * 90; g.fillStyle = `rgba(${v + 30},${v + 12},${v - 20},${.25 + Math.random() * .25})`; g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 3, 2 + Math.random() * 3); } }, [10, 10]); }

const SKY_FS = `uniform vec3 top; uniform vec3 hor; uniform vec3 sunDir; uniform float night; varying vec3 vD;
float hash(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719))) * 43758.5453); }
void main(){ vec3 d = normalize(vD); float h = clamp(d.y, -0.1, 1.0); vec3 c = mix(hor, top, pow(max(h,0.0), 0.55));
  float s = max(dot(d, normalize(sunDir)), 0.0); c += vec3(1.0,0.85,0.55) * (pow(s, 600.0) * 3.0 + pow(s, 12.0) * 0.28);
  float st = step(0.9965, hash(floor(d * 260.0))) * night * smoothstep(0.0, 0.35, d.y); c += vec3(st);
  gl_FragColor = vec4(c, 1.0); }`;
const WATER_VS = `uniform float time; varying vec3 vW; varying vec3 vN; void main(){ vec3 p = position; float w = sin(p.x*0.9+time*1.3)*0.025 + sin(p.z*1.3+time*1.7)*0.02 + sin((p.x+p.z)*2.1+time*2.3)*0.01; p.y += w;
  vN = normalize(vec3(-(cos(p.x*0.9+time*1.3)*0.9*0.025 + cos((p.x+p.z)*2.1+time*2.3)*2.1*0.01), 1.0, -(cos(p.z*1.3+time*1.7)*1.3*0.02 + cos((p.x+p.z)*2.1+time*2.3)*2.1*0.01)));
  vec4 wp = modelMatrix * vec4(p,1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`;
const WATER_FS = `uniform vec3 sunDir; uniform vec3 skyCol; uniform float turb; uniform float night; varying vec3 vW; varying vec3 vN;
void main(){ vec3 V = normalize(cameraPosition - vW); vec3 N = normalize(vN); if(!gl_FrontFacing) N = -N;
  float f = pow(1.0 - max(dot(N, V), 0.0), 4.0); vec3 clear = vec3(0.06, 0.32, 0.4), mud = vec3(0.36, 0.27, 0.15); vec3 body = mix(clear, mud, clamp(turb / 55.0, 0.0, 1.0)) * (0.35 + 0.65 * (1.0 - night * 0.8));
  vec3 R = reflect(-V, N); float sp = pow(max(dot(R, normalize(sunDir)), 0.0), 240.0) * (1.0 - night); vec3 col = mix(body, skyCol, f * 0.85) + vec3(1.0, 0.92, 0.75) * sp * 1.6;
  float ripple = sin(vW.x * 6.0 + vW.z * 4.0) * 0.5 + 0.5; col += vec3(0.02) * ripple * (1.0 - night);
  gl_FragColor = vec4(col, 0.8 + f * 0.18); }`;

function pm(opts){ return new THREE.MeshStandardMaterial(opts); }

function buildBuoy(Mats){
  const hw = { parts: {}, blink: [], leds: {}, probeTips: {} };
  const root = new THREE.Group();
  const reg = (id, g, home, ex) => { g.userData.part = id; g.userData.home = home.clone(); g.userData.ex = ex ? ex.clone() : new THREE.Vector3(); g.position.copy(home); hw.parts[id] = g; root.add(g); g.traverse(o => { if(o.isMesh){ o.castShadow = true; o.receiveShadow = true; } }); return g; };
  const box = (w, h, d, mat) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  const cyl = (r1, r2, h, mat, seg) => new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, seg || 24), mat);

  // --- hull (not a selectable part)
  const hull = new THREE.Group(); root.add(hull);
  const hm = pm({ map: hullTexture(), roughness: .55, metalness: .05 });
  const lower = cyl(.62, .5, .42, hm, 48); lower.position.y = -.05; hull.add(lower);
  const keel = cyl(.5, .2, .5, pm({ color: 0xff7a1a, roughness: .5 }), 32); keel.position.y = -.5; hull.add(keel);
  const deck = cyl(.64, .64, .04, pm({ color: 0xcfd4da, roughness: .8, metalness: .1 }), 48); deck.position.y = .17; hull.add(deck);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(.62, .02, 8, 64), pm({ color: 0x9aa1ab, roughness: .3, metalness: .8 })); rim.rotation.x = Math.PI / 2; rim.position.y = .19; hull.add(rim);
  for(let i = 0; i < 4; i++){ const a = i * Math.PI / 2 + .6; const cl = box(.1, .05, .03, pm({ color: 0x9aa1ab, metalness: .9, roughness: .25 })); cl.position.set(Math.cos(a) * .54, .22, Math.sin(a) * .54); cl.rotation.y = -a; hull.add(cl); }
  for(let i = 0; i < 3; i++){ const rf = cyl(.625, .625, .03, pm({ color: 0xf2f6ff, roughness: .2, metalness: .1, emissive: 0x222222 }), 48); rf.position.y = -.1 + i * .05; rf.scale.set(1.002, 1, 1.002); /* reflective bands */ }
  hull.traverse(o => { if(o.isMesh){ o.castShadow = true; o.receiveShadow = true; } });
  const mastM = pm({ color: 0xaab0b8, metalness: .85, roughness: .3 });
  const mast = cyl(.035, .035, 1.5, mastM, 14); mast.position.set(-.28, .92, -.2); mast.castShadow = true; hull.add(mast);
  const eye = new THREE.Mesh(new THREE.TorusGeometry(.07, .015, 8, 20), mastM); eye.position.set(0, -.3, .55); eye.rotation.y = Math.PI / 2; hull.add(eye);
  const lightBulb = new THREE.Mesh(new THREE.SphereGeometry(.05, 16, 12), pm({ color: 0xffb020, emissive: 0xffa010, emissiveIntensity: 0, roughness: .2, transparent: true, opacity: .95 })); lightBulb.position.set(-.28, 1.7, -.2); hull.add(lightBulb); hw.navLight = lightBulb;
  const navPL = new THREE.PointLight(0xffa020, 0, 4, 2); navPL.position.copy(lightBulb.position); hull.add(navPL); hw.navPL = navPL;

  // --- enclosure (IP67 tray with hinged transparent lid)
  const encG = new THREE.Group(); encG.position.set(0, .31, .02); root.add(encG); hw.enc = encG;
  const wallM = pm({ color: 0x5b6470, roughness: .5, metalness: .2 });
  const floor = box(.56, .02, .36, pm({ color: 0x242a33, roughness: .9 })); floor.position.y = -.04; encG.add(floor);
  [[.56,.1,.02,0,.01,.17],[.56,.1,.02,0,.01,-.17],[.02,.1,.36,.27,.01,0],[.02,.1,.36,-.27,.01,0]].forEach(w => { const m = box(w[0], w[1], w[2], wallM); m.position.set(w[3], w[4], w[5]); m.castShadow = m.receiveShadow = true; encG.add(m); });
  [[-.24,-.14],[.24,-.14],[-.24,.14],[.24,.14]].forEach(p => { const st = cyl(.012, .012, .1, pm({ color: 0xcdd2d9, metalness: .9, roughness: .3 }), 10); st.position.set(p[0], .01, p[1]); encG.add(st); });
  const lidPivot = new THREE.Group(); lidPivot.position.set(0, .065, -.18); encG.add(lidPivot); hw.lid = lidPivot;
  const lid = box(.56, .02, .36, new THREE.MeshPhysicalMaterial({ color: 0xbfd4e0, roughness: .05, metalness: 0, transparent: true, opacity: .28, side: THREE.DoubleSide, depthWrite: false })); lid.position.set(0, 0, .18); lidPivot.add(lid);
  const lidFr = box(.56, .03, .02, pm({ color: 0x3a414c, roughness: .6 })); lidFr.position.set(0, 0, .35); lidPivot.add(lidFr);
  [-.15, 0, .15].forEach(x => { const gl = cyl(.022, .022, .05, pm({ color: 0x20252d, roughness: .6 }), 12); gl.position.set(x, -.0, .2); gl.rotation.x = Math.PI / 2; encG.add(gl); });

  // --- breadboard + modules inside (selectable)
  const bb = new THREE.Group(); bb.add(Object.assign(box(.46, .02, .19, pm({ map: breadTexture(), roughness: .6 })), {})); bb.children[0].position.y = 0;
  reg("breadboard", bb, new THREE.Vector3(0, .295, .02), new THREE.Vector3(0, .55, .0));
  const esp = new THREE.Group(); const pcb = box(.2, .012, .1, pm({ map: pcbTexture(), roughness: .45, metalness: .25 })); esp.add(pcb);
  const sh = box(.075, .012, .075, pm({ color: 0xc9ced6, metalness: .95, roughness: .22 })); sh.position.set(.043, .012, 0); esp.add(sh);
  const usb = box(.026, .014, .02, pm({ color: 0xb9bfc7, metalness: .95, roughness: .3 })); usb.position.set(-.1, .012, 0); esp.add(usb);
  for(let s = -1; s <= 1; s += 2) for(let i = 0; i < 15; i++){ const pin = box(.004, .018, .004, pm({ color: 0xe6c36a, metalness: 1, roughness: .25 })); pin.position.set(-.09 + i * .0125, -.007, s * .046); esp.add(pin); }
  const eLed = new THREE.Mesh(new THREE.SphereGeometry(.004, 8, 6), pm({ color: 0x3a8cff, emissive: 0x3a8cff, emissiveIntensity: 1 })); eLed.position.set(-.07, .012, .03); esp.add(eLed); hw.leds.esp = eLed;
  const pl = new THREE.PointLight(0x3a8cff, .25, .8, 2); pl.position.set(-.07, .04, .03); esp.add(pl); hw.espLight = pl;
  reg("esp32", esp, new THREE.Vector3(-.09, .314, .02), new THREE.Vector3(-.25, 1.15, .15));
  const adc = new THREE.Group(); adc.add(box(.07, .01, .05, pm({ map: adcTexture(), roughness: .5, metalness: .2 })));
  for(let i = 0; i < 10; i++){ const pin = box(.003, .014, .003, pm({ color: 0xe6c36a, metalness: 1, roughness: .25 })); pin.position.set(-.03 + i * .0066, -.006, .022); adc.add(pin); }
  reg("ads1115", adc, new THREE.Vector3(.12, .314, .02), new THREE.Vector3(.35, 1.0, .2));
  // jumper wires
  const wire = (pts, col) => { const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p))), 20, .0032, 6), pm({ color: col, roughness: .5 })); m.castShadow = true; root.add(m); hw.wires = hw.wires || []; hw.wires.push(m); };
  wire([[-.03,.32,.065],[-.0,.37,.07],[.09,.37,.045],[.1,.32,.045]], 0xe8c820); wire([[-.02,.32,.07],[.02,.38,.09],[.1,.38,.06],[.11,.32,.045]], 0x2c8c3c); wire([[-.04,.32,-.02],[0,.36,-.05],[.1,.36,-.04],[.12,.32,-.01]], 0xc9302c); wire([[-.045,.32,.0],[0,.35,-.06],[.12,.35,-.06],[.135,.32,-.01]], 0x20242a);

  // --- solar panel + bracket
  const sol = new THREE.Group(); const panel = box(.9, .03, .62, pm({ map: solarTexture(), roughness: .18, metalness: .55 })); sol.add(panel);
  const frame = new THREE.Mesh(new THREE.BoxGeometry(.93, .025, .65), pm({ color: 0xaeb4bc, metalness: .9, roughness: .35 })); frame.position.y = -.015; sol.add(frame);
  const jb = box(.07, .03, .05, pm({ color: 0x14171c, roughness: .6 })); jb.position.set(0, -.04, -.25); sol.add(jb);
  sol.rotation.x = -.42; reg("solar", sol, new THREE.Vector3(0, 1.0, .05), new THREE.Vector3(0, 1.5, .05));
  [-.3, .3].forEach(x => { const st = cyl(.014, .014, .8, mastM, 8); st.position.set(x, .58, -.2); st.castShadow = true; root.add(st); });

  // --- antenna
  const ant = new THREE.Group(); const sma = cyl(.016, .016, .04, pm({ color: 0xe6c36a, metalness: 1, roughness: .25 }), 12); ant.add(sma);
  const whip = cyl(.007, .004, .9, pm({ color: 0x1a1d22, roughness: .5 }), 10); whip.position.y = .47; ant.add(whip); const tip = new THREE.Mesh(new THREE.SphereGeometry(.012, 8, 6), pm({ color: 0xe6c36a, metalness: 1, roughness: .25 })); tip.position.y = .93; ant.add(tip);
  const lora = box(.06, .006, .05, pm({ color: 0x113a2a, roughness: .5 })); lora.position.set(0, -.03, 0); ant.add(lora);
  reg("antenna", ant, new THREE.Vector3(.2, .41, -.1), new THREE.Vector3(.75, .9, -.2)); hw.antTip = tip;

  // --- underwater probe frame
  const pole = cyl(.03, .03, 1.4, pm({ color: 0xf0f2f5, roughness: .35 }), 14); pole.position.set(0, -.95, 0); pole.castShadow = true; root.add(pole);
  const bracket = box(.5, .03, .5, pm({ color: 0x2a303a, roughness: .5, metalness: .4 })); bracket.position.set(0, -1.58, 0); root.add(bracket);
  const cable = (a, b, col) => { const c = new THREE.CatmullRomCurve3([new THREE.Vector3(...a), new THREE.Vector3((a[0] + b[0]) / 2 + .05, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2 + .04), new THREE.Vector3(...b)]); const m = new THREE.Mesh(new THREE.TubeGeometry(c, 14, .006, 6), pm({ color: col, roughness: .6 })); root.add(m); };
  const tur = new THREE.Group(); const tb = cyl(.038, .038, .24, pm({ color: 0x15181d, roughness: .4, metalness: .3 }), 24); tur.add(tb);
  const wnd = cyl(.02, .02, .03, new THREE.MeshPhysicalMaterial({ color: 0x331111, emissive: 0xff2200, emissiveIntensity: .35, roughness: .05, transparent: true, opacity: .9 }), 16); wnd.rotation.z = Math.PI / 2; wnd.position.set(.04, -.09, 0); tur.add(wnd);
  const wnd2 = wnd.clone(); wnd2.position.set(-.04, -.09, 0); tur.add(wnd2); hw.probeTips.turbidity = [wnd.material, wnd2.material];
  const ring = new THREE.Mesh(new THREE.TorusGeometry(.04, .006, 8, 20), pm({ color: 0xb9bfc7, metalness: .9, roughness: .3 })); ring.rotation.x = Math.PI / 2; ring.position.y = .09; tur.add(ring);
  reg("turbidity", tur, new THREE.Vector3(.23, -1.35, .0), new THREE.Vector3(.9, -1.2, .3)); cable([.23,-1.23,0], [.04,-.4,.0], 0x20242a);
  const ph = new THREE.Group(); const pb = cyl(.022, .022, .26, pm({ color: 0x2a62d6, roughness: .35 }), 20); ph.add(pb); const bulb = new THREE.Mesh(new THREE.SphereGeometry(.024, 18, 14), new THREE.MeshPhysicalMaterial({ color: 0xcfeaf5, roughness: .05, transparent: true, opacity: .75 })); bulb.position.y = -.14; ph.add(bulb);
  const bnc = cyl(.014, .014, .04, pm({ color: 0xdadfe6, metalness: 1, roughness: .25 }), 10); bnc.position.y = .15; ph.add(bnc);
  reg("ph", ph, new THREE.Vector3(-.23, -1.34, .0), new THREE.Vector3(-.9, -1.2, .3)); cable([-.23,-1.18,0], [-.04,-.4,.0], 0x20242a);
  const ds = new THREE.Group(); ds.add(cyl(.011, .011, .22, pm({ color: 0xd8dde3, metalness: 1, roughness: .18 }), 16)); const dsc = cyl(.014, .014, .03, pm({ color: 0x20242a, roughness: .6 }), 12); dsc.position.y = .12; ds.add(dsc);
  reg("ds18b20", ds, new THREE.Vector3(0, -1.36, .24), new THREE.Vector3(.3, -1.9, .9)); cable([0,-1.22,.24], [0,-.4,.03], 0x20242a);
  const td = new THREE.Group(); td.add(cyl(.03, .03, .2, pm({ color: 0xe9ecef, roughness: .5 }), 18)); [-.012, .012].forEach(x => { const e = cyl(.004, .004, .1, pm({ color: 0xdadfe6, metalness: 1, roughness: .18 }), 8); e.position.set(x, -.14, 0); td.add(e); });
  reg("tds", td, new THREE.Vector3(0, -1.34, -.24), new THREE.Vector3(.3, -1.9, -.9)); cable([0,-1.2,-.24], [0,-.4,-.03], 0x20242a);

  // --- mooring chain + anchor
  const chainM = pm({ color: 0x8a919b, metalness: .95, roughness: .35 });
  const A = new THREE.Vector3(0, -.3, .55), Bp = new THREE.Vector3(1.7, -3.1, 1.2), n = 20;
  for(let i = 0; i < n; i++){ const t = (i + .5) / n, p = A.clone().lerp(Bp, t), l = new THREE.Mesh(new THREE.TorusGeometry(.03, .008, 6, 12), chainM); l.scale.set(1, 1.5, 1); l.position.copy(p); l.lookAt(Bp); if(i % 2) l.rotateZ(Math.PI / 2); l.castShadow = true; root.add(l); }
  const anchor = box(.6, .28, .5, pm({ color: 0x7b7f86, roughness: .95 })); anchor.position.set(1.7, -3.05, 1.2); anchor.castShadow = anchor.receiveShadow = true; root.add(anchor);
  hw.mooring = { A, Bp };
  return { group: root, hw };
}

function buildSatellite(){
  const g = new THREE.Group(), gold = new THREE.MeshStandardMaterial({ color: 0xd4a24c, metalness: 1, roughness: .28 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(.5, .5, 1.1), gold); g.add(body);
  const msi = new THREE.Mesh(new THREE.CylinderGeometry(.14, .17, .45, 20), new THREE.MeshStandardMaterial({ color: 0x15181d, metalness: .6, roughness: .35 })); msi.position.set(0, -.4, .1); g.add(msi);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(.12, 20), new THREE.MeshStandardMaterial({ color: 0x2255aa, emissive: 0x112244, metalness: .9, roughness: .1 })); lens.rotation.x = Math.PI / 2; lens.position.set(0, -.63, .1); g.add(lens);
  const arr = new THREE.Mesh(new THREE.BoxGeometry(2.6, .02, .7), new THREE.MeshStandardMaterial({ map: solarTexture(), metalness: .6, roughness: .25 })); arr.position.set(1.55, .12, -.2); g.add(arr);
  const boom = new THREE.Mesh(new THREE.CylinderGeometry(.02, .02, .4, 8), new THREE.MeshStandardMaterial({ color: 0xaaa, metalness: .9 })); boom.rotation.z = Math.PI / 2; boom.position.set(.45, .12, -.2); g.add(boom);
  const dish = new THREE.Mesh(new THREE.SphereGeometry(.2, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xe8e8e8, metalness: .7, roughness: .3, side: THREE.DoubleSide })); dish.position.set(-.1, .38, .0); g.add(dish);
  g.traverse(o => { if(o.isMesh) o.castShadow = true; }); g.scale.setScalar(.6); return g;
}

function disposeHw3D(){
  if(!hw3d) return; window.removeEventListener("resize", hw3d.onResize); hw3d.host.removeEventListener("pointerdown", hw3d.onDown); window.removeEventListener("pointermove", hw3d.onMove); window.removeEventListener("pointerup", hw3d.onUp); hw3d.host.removeEventListener("wheel", hw3d.onWheel);
  hw3d.scene.traverse(o => { if(o.geometry) o.geometry.dispose(); if(o.material){ (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { if(m.map) m.map.dispose(); m.dispose(); }); } });
  hw3d.renderer.dispose(); hw3d.host.innerHTML = ""; hw3d = null;
}

function initHw3D(){
  if(hw3d || typeof THREE === "undefined") return;
  const host = $("hw-canvas-host"); if(!host || !host.clientWidth) return;
  let renderer; try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" }); } catch { return; }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.outputEncoding = THREE.sRGBEncoding; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  host.innerHTML = ""; host.appendChild(renderer.domElement);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(42, host.clientWidth / host.clientHeight, .05, 200);

  // sky dome
  const skyU = { top: { value: new THREE.Color(0x2a6cc0) }, hor: { value: new THREE.Color(0xbfd8ee) }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, night: { value: 0 } };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(90, 32, 20), new THREE.ShaderMaterial({ uniforms: skyU, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: "varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }", fragmentShader: SKY_FS })); scene.add(sky);
  // image-based lighting: small gradient dome so metals and glass have something to reflect
  try {
    const gt = cvTex(4, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, "#6fa6dc"); gr.addColorStop(.48, "#dfeaf5"); gr.addColorStop(.52, "#4a4034"); gr.addColorStop(1, "#1d1a16"); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
    const envScene = new THREE.Scene(); envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 24, 16), new THREE.MeshBasicMaterial({ map: gt, side: THREE.BackSide })));
    const pmrem = new THREE.PMREMGenerator(renderer); scene.environment = pmrem.fromScene(envScene, 0.04).texture; pmrem.dispose();
  } catch(e) { console.warn("env map skipped", e); }

  const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x3a3224, .6); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d0, 2.2); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); const sc = sun.shadow.camera; sc.left = -3; sc.right = 3; sc.top = 3; sc.bottom = -3; sc.near = .5; sc.far = 30; sun.shadow.bias = -.0005; sun.shadow.normalBias = .02; scene.add(sun, sun.target);
  const moon = new THREE.DirectionalLight(0x6f8fff, .0); scene.add(moon);

  // water surface
  const waterU = { time: { value: 0 }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, skyCol: { value: new THREE.Color(0x9cc4e8) }, turb: { value: 12 }, night: { value: 0 } };
  const water = new THREE.Mesh(new THREE.PlaneGeometry(40, 40, 120, 120), new THREE.ShaderMaterial({ uniforms: waterU, vertexShader: WATER_VS, fragmentShader: WATER_FS, transparent: true, side: THREE.DoubleSide, depthWrite: false })); water.rotation.x = -Math.PI / 2; water.renderOrder = 2; scene.add(water);
  // riverbed
  const sandT = sandTexture(); const bed = new THREE.Mesh(new THREE.PlaneGeometry(40, 40, 40, 40), pm({ map: sandT, roughness: 1 })); bed.rotation.x = -Math.PI / 2; bed.position.y = -3.2; bed.receiveShadow = true;
  { const p = bed.geometry.attributes.position; for(let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * .5) * .12 + Math.cos(p.getY(i) * .7) * .1); bed.geometry.computeVertexNormals(); } scene.add(bed);
  for(let i = 0; i < 26; i++){ const r = new THREE.Mesh(new THREE.DodecahedronGeometry(.12 + Math.random() * .35, 0), pm({ color: new THREE.Color().setHSL(.08, .12, .25 + Math.random() * .2), roughness: .95 })); r.position.set((Math.random() - .5) * 12, -3.15, (Math.random() - .5) * 12); r.scale.y = .6; r.rotation.set(Math.random() * 3, Math.random() * 3, 0); r.castShadow = r.receiveShadow = true; scene.add(r); }
  const weeds = []; for(let i = 0; i < 40; i++){ const h = .6 + Math.random() * 1.0, m = new THREE.Mesh(new THREE.PlaneGeometry(.07, h, 1, 6), pm({ color: new THREE.Color().setHSL(.28, .5, .25 + Math.random() * .1), roughness: .8, side: THREE.DoubleSide })); m.position.set((Math.random() - .5) * 8, -3.2 + h / 2, (Math.random() - .5) * 8); m.rotation.y = Math.random() * 3; m.userData.h = h; m.userData.p = Math.random() * 6; weeds.push(m); scene.add(m); }

  const { group: buoy, hw } = buildBuoy(); const buoyRoot = new THREE.Group(); buoyRoot.add(buoy); scene.add(buoyRoot);
  const satG = buildSatellite(); scene.add(satG);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(.05, .6, 1, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0xe3b664, transparent: true, opacity: .16, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending })); scene.add(beam);
  // clouds
  const clouds = []; const cm = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, transparent: true, opacity: .93, flatShading: true });
  for(let i = 0; i < 16; i++){ const g = new THREE.Group(); for(let k = 0; k < 5; k++){ const s = new THREE.Mesh(new THREE.IcosahedronGeometry(.5 + Math.random() * .5, 1), cm); s.position.set((k - 2) * .6 + Math.random() * .3, Math.random() * .25, (Math.random() - .5) * .6); s.scale.y = .55; g.add(s); } g.position.set((Math.random() - .5) * 18, 5.2 + Math.random() * 1.5, (Math.random() - .5) * 14); g.userData.v = .15 + Math.random() * .25; g.userData.rank = i / 16; clouds.push(g); scene.add(g); }
  // suspended sediment / bubbles
  const N = 500, sp = new Float32Array(N * 3); for(let i = 0; i < N; i++){ sp[i * 3] = (Math.random() - .5) * 6; sp[i * 3 + 1] = -Math.random() * 3.1; sp[i * 3 + 2] = (Math.random() - .5) * 6; }
  const sGeo = new THREE.BufferGeometry(); sGeo.setAttribute("position", new THREE.BufferAttribute(sp, 3)); const sedM = new THREE.PointsMaterial({ color: 0xb59a6a, size: .03, transparent: true, opacity: .3, depthWrite: false }); const sed = new THREE.Points(sGeo, sedM); scene.add(sed);
  // rain
  const RN = 700, rp = new Float32Array(RN * 6); const rGeo = new THREE.BufferGeometry(); rGeo.setAttribute("position", new THREE.BufferAttribute(rp, 3)); const rain = new THREE.LineSegments(rGeo, new THREE.LineBasicMaterial({ color: 0xaec6dd, transparent: true, opacity: .5 })); rain.visible = false; scene.add(rain);
  // ripples
  const ripples = []; for(let i = 0; i < 3; i++){ const r = new THREE.Mesh(new THREE.RingGeometry(.62, .66, 48), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .0, side: THREE.DoubleSide, depthWrite: false })); r.rotation.x = -Math.PI / 2; r.position.y = .02; r.renderOrder = 3; scene.add(r); ripples.push(r); }
  // exploded-view leader lines
  const lineGeo = new THREE.BufferGeometry(); const parts = Object.keys(hw.parts); lineGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(parts.length * 6), 3));
  const leaders = new THREE.LineSegments(lineGeo, new THREE.LineDashedMaterial({ color: 0xe3b664, dashSize: .05, gapSize: .04, transparent: true, opacity: .8 })); leaders.visible = false; scene.add(leaders);
  // highlight
  const hiBox = new THREE.Box3Helper(new THREE.Box3(), 0xe3b664); hiBox.visible = false; scene.add(hiBox);

  const cam = { th: .75, ph: 1.28, r: 6.4, tgt: new THREE.Vector3(0, .35, 0), g: { th: .75, ph: 1.28, r: 6.4, tgt: new THREE.Vector3(0, .35, 0) } };
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(), tipEl = $("hw-tooltip"); let hover = null, drag = null, moved = 0;
  const pickPart = (e) => { const r = renderer.domElement.getBoundingClientRect(); mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(mouse, camera);
    const meshes = []; Object.values(hw.parts).forEach(g => g.traverse(o => { if(o.isMesh) meshes.push(o); })); satG.userData.part = "satellite"; satG.traverse(o => { if(o.isMesh) meshes.push(o); }); const h = ray.intersectObjects(meshes, false)[0]; if(!h) return null; let o = h.object; while(o && !o.userData.part) o = o.parent; return o ? o.userData.part : null; };
  const onDown = e => { drag = { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey }; moved = 0; try { host.setPointerCapture(e.pointerId); } catch {} };
  const onMove = e => {
    if(drag){ const dx = e.clientX - drag.x, dy = e.clientY - drag.y; moved += Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY;
      if(drag.pan){ const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0), up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1); cam.g.tgt.addScaledVector(right, -dx * .004 * cam.r / 5).addScaledVector(up, dy * .004 * cam.r / 5); }
      else { cam.g.th -= dx * .008; cam.g.ph = Math.max(.12, Math.min(3.0, cam.g.ph - dy * .006)); } return; }
    const r = renderer.domElement.getBoundingClientRect(); if(e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom){ tipEl.style.display = "none"; hover = null; return; }
    const id = pickPart(e); hover = id; renderer.domElement.style.cursor = id ? "pointer" : "grab";
    if(id){ const p = PARTS.find(x => x.id === id); tipEl.textContent = p ? p.name : id; tipEl.style.display = "block"; tipEl.style.left = (e.clientX + 14) + "px"; tipEl.style.top = (e.clientY + 12) + "px"; } else tipEl.style.display = "none";
  };
  const onUp = e => { if(drag && moved < 5 && e.target === renderer.domElement){ const id = pickPart(e); if(id) selectPart(id); } drag = null; };
  const onWheel = e => { e.preventDefault(); cam.g.r = Math.max(.7, Math.min(16, cam.g.r * (1 + e.deltaY * .0012))); };
  const onResize = () => { const w = host.clientWidth || 640, h = host.clientHeight || 400; camera.aspect = w / h; camera.updateProjectionMatrix(); renderer.setSize(w, h); };
  host.addEventListener("pointerdown", onDown); window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp); host.addEventListener("wheel", onWheel, { passive: false }); host.addEventListener("contextmenu", e => e.preventDefault()); window.addEventListener("resize", onResize);

  hw3d = { host, renderer, scene, camera, skyU, waterU, sun, moon, hemi, water, sky, buoyRoot, hw, satG, beam, clouds, sed, sedM, rain, ripples, leaders, hiBox, cam, weeds, onDown, onMove, onUp, onWheel, onResize, lastPulse: 0, highlight: null, lidOpen: 0, lidTarget: 0, ex: 0, sel: "esp32", sedPos: sp, rainPos: rp, flashUntil: 0 };
  document.querySelectorAll(".hud-btn[data-cam]").forEach(b => b.onclick = () => hwCamPreset(b.dataset.cam));
}

const CAM_PRESETS = {
  overview: { th: .75, ph: 1.28, r: 6.4, t: [0, .35, 0], lid: 0 },
  electronics: { th: .3, ph: .85, r: 1.05, t: [0, .33, .03], lid: 1 },
  probes: { th: .9, ph: 1.62, r: 2.5, t: [0, -1.35, 0], lid: 0 },
  explode: { th: .75, ph: 1.3, r: 7.6, t: [0, .95, 0], lid: 1 },
  mooring: { th: 1.2, ph: 1.6, r: 5.4, t: [.8, -1.8, .6], lid: 0 },
  satellite: { th: .25, ph: 1.4, r: 9.5, t: [1.2, 4.2, 0], lid: 0 }
};
function hwCamPreset(k){ if(!hw3d) return; const p = CAM_PRESETS[k]; Object.assign(hw3d.cam.g, { th: p.th, ph: p.ph, r: p.r }); hw3d.cam.g.tgt.set(...p.t); hw3d.lidTarget = p.lid; }
const _selectPart0 = selectPart;
selectPart = function(id){ _selectPart0(id); if(!hw3d) return; hw3d.sel = id; const g = hw3d.hw.parts[id]; if(!g) return;
  if(id === "esp32" || id === "ads1115" || id === "breadboard") hw3d.lidTarget = 1;
  if(id === "satellite") hwCamPreset("satellite"); else if(["turbidity", "ph", "tds", "ds18b20"].includes(id)) hwCamPreset("probes"); else if(["esp32", "ads1115", "breadboard"].includes(id)) hwCamPreset("electronics"); };
$("hw-explode").onclick = e => { hwExploded = !hwExploded; e.target.classList.toggle("on", hwExploded); e.target.textContent = hwExploded ? "Assemble" : "Exploded view"; if(hwExploded) hwCamPreset("explode"); else hwCamPreset("overview"); };
$("hw-quality").onclick = e => { hwHigh = !hwHigh; e.target.classList.toggle("on", hwHigh); e.target.textContent = "Graphics: " + (hwHigh ? "High" : "Low"); if(hw3d){ hw3d.renderer.shadowMap.enabled = hwHigh; hw3d.sun.castShadow = hwHigh; hw3d.renderer.setPixelRatio(hwHigh ? Math.min(2, window.devicePixelRatio || 1) : 1); hw3d.scene.traverse(o => { if(o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.needsUpdate = true); }); } };
$("hw-storm").onclick = () => { storms.push([Sim.t + .5, 40]); stormUntil = performance.now() + 14000; $("hw-storm").classList.add("on"); setTimeout(() => $("hw-storm").classList.remove("on"), 14000); };

function updateHw3D(now){
  if(!hw3d) return; const H = hw3d, t = now / 1000, hw = H.hw, cam = H.cam;
  const hour = ((Sim.t % 24) + 24) % 24, ang = Math.PI * (hour - 6) / 12, el = Math.sin(ang), dayF = Math.max(0, Math.min(1, el * 2.2 + .15)), night = 1 - dayF;
  const storm = now < stormUntil, sk = Math.max(Sim.cloud, storm ? 1 : 0);
  const sunDir = new THREE.Vector3(-Math.cos(ang) * .9, Math.max(el, -.3), .45).normalize();
  const dayTop = new THREE.Color(0x2a6cc0), dayHor = new THREE.Color(0xbfd8ee), nTop = new THREE.Color(0x05070f), nHor = new THREE.Color(0x182036), dusk = new THREE.Color(0xf29a5a), grey = new THREE.Color(0x6c7684);
  const sunset = Math.max(0, 1 - Math.abs(el) * 3.2);
  H.skyU.top.value.copy(nTop).lerp(dayTop, dayF).lerp(grey, sk * .75 * dayF); H.skyU.hor.value.copy(nHor).lerp(dayHor, dayF).lerp(dusk, sunset * .6).lerp(grey, sk * .8); H.skyU.sunDir.value.copy(sunDir); H.skyU.night.value = night;
  H.sun.position.copy(sunDir).multiplyScalar(14); H.sun.intensity = Math.max(0, el) * 2.6 * (1 - .75 * sk); H.sun.color.set(0xfff0d0).lerp(dusk, sunset * .7);
  H.moon.position.set(sunDir.x * -10, 10, -sunDir.z * 6); H.moon.intensity = night * 1.1; H.hemi.intensity = .32 + dayF * .4 * (1 - .3 * sk); H.hemi.color.copy(H.skyU.hor.value);
  H.renderer.toneMappingExposure = .8 + dayF * .35;
  H.waterU.time.value = t; H.waterU.sunDir.value.copy(sunDir); H.waterU.night.value = night; H.waterU.skyCol.value.copy(H.skyU.hor.value);
  const turb = truth(Sim.t) + (Sim.fault ? 0 : 0); H.waterU.turb.value += (turb - H.waterU.turb.value) * .05;
  // fog
  const under = H.camera.position.y < 0; const mud = new THREE.Color(0x120d08).lerp(new THREE.Color(0x4a3a22), Math.min(1, H.waterU.turb.value / 55)); const clear = new THREE.Color(0x0b3a46); const fogc = clear.lerp(mud, Math.min(1, H.waterU.turb.value / 40)).multiplyScalar(.35 + .65 * dayF);
  if(under){ if(!H.scene.fog) H.scene.fog = new THREE.FogExp2(0x0b3a46, .2); H.scene.fog.color.copy(fogc); H.scene.fog.density = .18 + H.waterU.turb.value * .012; H.scene.background = fogc; }
  else { if(H.scene.fog) H.scene.fog = null; H.scene.background = null; }
  H.sky.visible = !under;

  // buoy bob + sway
  const bob = Math.sin(t * 1.3) * .03 + Math.sin(t * 2.1) * .012; H.buoyRoot.position.y = bob; H.buoyRoot.rotation.z = Math.sin(t * .9) * .025; H.buoyRoot.rotation.x = Math.cos(t * 1.1) * .02; H.buoyRoot.rotation.y = Math.sin(t * .15) * .12;
  H.ripples.forEach((r, i) => { const p = ((t * .4 + i / 3) % 1); r.scale.setScalar(1 + p * 1.2); r.material.opacity = (1 - p) * .28 * (1 - night * .6); });
  // nav light
  const nl = (Math.sin(t * 3.1) > .6) ? 1 : 0; hw.navLight.material.emissiveIntensity = nl * (.4 + night * 3); hw.navPL.intensity = nl * night * 2.2;
  // leds / lid / explode
  const flash = (now < H.flashUntil); hw.leds.esp.material.emissiveIntensity = flash ? 3 : .4 + .6 * (Math.sin(t * 5) > 0 ? 1 : 0); hw.espLight.intensity = flash ? .9 : .15;
  hw.leds.esp.material.color.set(Sim.fault && Sim.run >= 4 ? 0xff3a2a : 0x3a8cff); hw.leds.esp.material.emissive.set(Sim.fault && Sim.run >= 4 ? 0xff3a2a : 0x3a8cff);
  const wantLid = (hwExploded ? 1 : H.lidTarget); H.lidOpen += (wantLid - H.lidOpen) * .1; hw.lid.rotation.x = -H.lidOpen * 1.7;
  H.ex += ((hwExploded ? 1 : 0) - H.ex) * .08;
  Object.values(hw.parts).forEach(g => g.position.copy(g.userData.home).addScaledVector(g.userData.ex, H.ex));
  hw.wires.forEach(w => w.visible = H.ex < .15);
  const lp = H.leaders.geometry.attributes.position; Object.values(hw.parts).forEach((g, i) => { lp.setXYZ(i * 2, g.userData.home.x, g.userData.home.y, g.userData.home.z); lp.setXYZ(i * 2 + 1, g.position.x, g.position.y, g.position.z); }); lp.needsUpdate = true; H.leaders.computeLineDistances(); H.leaders.visible = H.ex > .2; H.leaders.position.copy(H.buoyRoot.position);

  // turbidity probe glow on pulses
  hw.probeTips.turbidity.forEach(m => m.emissiveIntensity = flash ? 2.2 : .35);
  // satellite orbit + beam
  const orb = Sim.t / 120 * Math.PI * 2 * 3; const sx = Math.sin(orb) * 6.5, sy = 8.4 + Math.cos(orb) * .5; H.satG.position.set(sx, sy, -1 + Math.cos(orb) * 1.5); H.satG.lookAt(0, 0, 0); H.satG.rotation.z += 0;
  const sp = H.satG.position, cl = /CLEAR/.test(Sim.lastSatStatus); const bcol = cl ? 0xe3b664 : 0xc9635b; H.beam.material.color.set(bcol);
  const target = new THREE.Vector3(0, .1, 0), dir = target.clone().sub(sp), len = dir.length(); H.beam.position.copy(sp).add(target).multiplyScalar(.5); H.beam.scale.set(1, len, 1); H.beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.normalize());
  const near = Math.max(0, 1 - Math.abs(sx) / 5); H.beam.material.opacity = (.05 + near * .22) * (.7 + .3 * Math.sin(t * 5));
  // clouds
  H.clouds.forEach((c, i) => { c.visible = c.userData.rank < sk + .03 && sk > .02; c.position.x += c.userData.v * .01; if(c.position.x > 10) c.position.x = -10; c.children.forEach(s => s.material.color.set(storm ? 0x59606e : (night > .5 ? 0x3a4258 : 0xffffff))); });
  // water plants, sediment, rain
  H.weeds.forEach(w => { w.rotation.z = Math.sin(t * .9 + w.userData.p) * .12; });
  const sp3 = H.sedPos; for(let i = 0; i < sp3.length; i += 3){ sp3[i] += Math.sin(t * .3 + i) * .0007; sp3[i + 1] += .0006; if(sp3[i + 1] > -.05) sp3[i + 1] = -3.1; } H.sed.geometry.attributes.position.needsUpdate = true; H.sedM.opacity = Math.min(.8, .08 + H.waterU.turb.value / 55 * .7); H.sedM.color.set(0xb59a6a).lerp(new THREE.Color(0x4a3a22), Math.min(1, H.waterU.turb.value / 55));
  H.rain.visible = storm; if(storm){ const r = H.rainPos; for(let i = 0; i < r.length; i += 6){ if(r[i + 1] === 0 && r[i] === 0){ r[i] = (Math.random() - .5) * 14; r[i + 1] = Math.random() * 9; r[i + 2] = (Math.random() - .5) * 14; } r[i + 1] -= .45; if(r[i + 1] < 0){ r[i] = (Math.random() - .5) * 14; r[i + 1] = 9; r[i + 2] = (Math.random() - .5) * 14; } r[i + 3] = r[i] - .03; r[i + 4] = r[i + 1] + .35; r[i + 5] = r[i + 2]; } H.rain.geometry.attributes.position.needsUpdate = true; if(Math.random() < .015){ H.skyU.top.value.set(0xdde6ff); H.sun.intensity = 4; } }

  // packet pulses
  Sim.pulseEvents.forEach(ev => { if(ev.created > H.lastPulse){ H.lastPulse = ev.created; H.flashUntil = now + 450; ev.mesh = null; } });
  H.pulseMeshes = H.pulseMeshes || []; Sim.pulseEvents.forEach(ev => { if(!ev.m3){ ev.m3 = new THREE.Mesh(new THREE.SphereGeometry(.05, 10, 8), new THREE.MeshBasicMaterial({ color: ev.ok ? 0xe3b664 : 0xc9635b, transparent: true })); H.scene.add(ev.m3); H.pulseMeshes.push(ev); } });
  const tipW = hw.antTip.getWorldPosition(new THREE.Vector3());
  H.pulseMeshes = H.pulseMeshes.filter(ev => { const a = (now - ev.created) / 2400; if(a >= 1){ H.scene.remove(ev.m3); ev.m3.geometry.dispose(); ev.m3.material.dispose(); return false; } ev.m3.position.copy(tipW).lerp(H.satG.position, a); ev.m3.material.opacity = 1 - a * .6; ev.m3.scale.setScalar(1 + Math.sin(a * 12) * .2); return true; });

  // camera
  cam.th += (cam.g.th - cam.th) * .08; cam.ph += (cam.g.ph - cam.ph) * .08; cam.r += (cam.g.r - cam.r) * .08; cam.tgt.lerp(cam.g.tgt, .08);
  H.camera.position.set(cam.tgt.x + cam.r * Math.sin(cam.ph) * Math.sin(cam.th), cam.tgt.y + cam.r * Math.cos(cam.ph), cam.tgt.z + cam.r * Math.sin(cam.ph) * Math.cos(cam.th)); H.camera.lookAt(cam.tgt);
  if(H.camera.position.y < -3.0) H.camera.position.y = -3.0;
  // selection highlight
  const sg = H.sel === "satellite" ? H.satG : hw.parts[H.sel]; if(sg){ const b = new THREE.Box3().setFromObject(sg).expandByScalar(.02); H.hiBox.box.copy(b); H.hiBox.visible = true; H.hiBox.material.opacity = .6 + .4 * Math.sin(t * 5); } else H.hiBox.visible = false;
  H.renderer.render(H.scene, H.camera);
}
