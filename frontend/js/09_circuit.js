/* ===== Circuit diagram card: 2D schematic <-> simple 3D model of the same schematic ===== */
(function circuitCard(){
  const SC = 100;                                   // schematic pixels per world unit
  const PXZ = (x, y) => [(x - 887) / SC, (y - 443) / SC];   // schematic pixel -> world X,Z (image centre = origin)
  const col = h => new THREE.Color(h).convertSRGBToLinear();
  const WALL = [0xd9534f, 0x2b2f38, 0xe3b664, 0x4caf50, 0x3a7bd5, 0xeeeeee];
  let view = "2d", C = null, raf = 0;

  /* ---------- 2D / 3D toggle ---------- */
  $("circ-img").src = CIRCUIT_IMG;
  const btns = document.querySelectorAll("[data-cview]");
  function setView(v){
    if(v === "3d" && !C){ C = build3d(); if(!C){ $("circ-fallback").hidden = false; return; } }
    view = v; $("circ-fallback").hidden = true;
    btns.forEach(b => b.setAttribute("aria-pressed", String(b.dataset.cview === v)));
    $("circ-2d").hidden = v !== "2d"; $("circ-3d").hidden = v !== "3d";
    if(v === "3d"){ C.resize(); kick(); }
  }
  btns.forEach(b => b.onclick = () => setView(b.dataset.cview));
  const visible = () => view === "3d" && C && !document.hidden && $("page-comp").classList.contains("active");
  function loop(now){ raf = 0; if(!visible()) return; C.frame(now / 1000); raf = requestAnimationFrame(loop); }
  function kick(){ if(!raf && visible()) raf = requestAnimationFrame(loop); }
  document.addEventListener("visibilitychange", kick);
  const _sw = switchPage; switchPage = function(id){ _sw(id); setTimeout(() => { if(C && view === "3d") C.resize(); kick(); }, 60); };

  /* ---------- the 3D scene ---------- */
  function build3d(){
    const host = $("circ-host"); let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch(e){ return null; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const cv = renderer.domElement; cv.setAttribute("role", "img"); cv.setAttribute("aria-label", "Interactive 3D model of the AquaSense circuit schematic. Drag to rotate, scroll to zoom.");
    host.appendChild(cv);
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(38, 2, .1, 120);
    scene.add(new THREE.HemisphereLight(0xdfeaff, 0x2a303b, 1.15));
    const sun = new THREE.DirectionalLight(0xffffff, 1.25); sun.position.set(-5, 12, 9); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 7, bottom: -7, near: 1, far: 40 }); sun.shadow.bias = -.0004; scene.add(sun);
    const fill = new THREE.DirectionalLight(0x9fc4ff, .4); fill.position.set(8, 5, -6); scene.add(fill);
    const root = new THREE.Group(); scene.add(root);

    /* small builders */
    const M = (hex, o) => new THREE.MeshStandardMaterial(Object.assign({ color: col(hex), roughness: .55, metalness: .1 }, o || {}));
    const add = (geo, mat, x, y, z, p) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; (p || root).add(m); return m; };
    const box = (w, h, d, mat, x, y, z, p) => add(new THREE.BoxGeometry(w, h, d), mat, x, y, z, p);
    const cyl = (r, l, mat, x, y, z, axis, p, seg) => { const m = add(new THREE.CylinderGeometry(r, r, l, seg || 20), mat, x, y, z, p); if(axis === "x") m.rotation.z = Math.PI / 2; if(axis === "z") m.rotation.x = Math.PI / 2; return m; };
    const R4 = (x0, y0, x1, y1) => { const [ax, az] = PXZ(x0, y0), [bx, bz] = PXZ(x1, y1); return { x: (ax + bx) / 2, z: (az + bz) / 2, w: bx - ax, d: bz - az }; };
    const tex = (w, h, draw) => cvTex(w, h, draw);
    const topMat = t => new THREE.MeshStandardMaterial({ map: t, roughness: .6, metalness: .1 });
    /* a flat board: box with a printed top face */
    const board = (r, hex, y0, h, t) => { const s = M(hex), mats = [s, s, t ? topMat(t) : s, s, s, s]; const m = add(new THREE.BoxGeometry(r.w, h, r.d), mats, r.x, y0 + h / 2, r.z); return m; };
    const feet = (r, y0, hex) => [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => cyl(.05, y0, M(hex || "#8b919c", { metalness: .6 }), r.x + a * (r.w / 2 - .12), y0 / 2, r.z + b * (r.d / 2 - .12)));

    /* ground slab with grid and dashed frame */
    const gridTex = tex(1856, 1024, (g, w, h) => {
      g.fillStyle = "#12151b"; g.fillRect(0, 0, w, h); g.strokeStyle = "rgba(255,255,255,.055)"; g.lineWidth = 1;
      for(let x = 0; x <= w; x += w / 19.2 / 2){ g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
      for(let y = 0; y <= h; y += h / 10.2 / 2){ g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
      g.setLineDash([22, 14]); g.strokeStyle = "rgba(227,182,100,.55)"; g.lineWidth = 3; g.strokeRect(26, 26, w - 52, h - 52);
    });
    { const s = M("#0e1116", { roughness: .9 }); add(new THREE.BoxGeometry(19.2, .24, 10.2), [s, s, topMat(gridTex), s, s, s], 0, -.12, 0).castShadow = false; }

    /* ---- parts (positions follow the schematic) ---- */
    const labels = [], pulses = [], wavers = [], blinkers = [];
    const label = (txt, sub, px, py, y) => { const [x, z] = PXZ(px, py);
      const c = document.createElement("canvas"); c.width = 640; c.height = 160; const g = c.getContext("2d");
      g.fillStyle = "rgba(16,19,24,.9)"; g.strokeStyle = "#d4a24c"; g.lineWidth = 3; const rr = (x0, y0, w, h, r) => { g.beginPath(); g.moveTo(x0 + r, y0); g.arcTo(x0 + w, y0, x0 + w, y0 + h, r); g.arcTo(x0 + w, y0 + h, x0, y0 + h, r); g.arcTo(x0, y0 + h, x0, y0, r); g.arcTo(x0, y0, x0 + w, y0, r); g.closePath(); };
      rr(6, 6, 628, 148, 26); g.fill(); g.stroke(); g.textAlign = "center"; g.fillStyle = "#f4efe3"; g.font = "700 50px system-ui,sans-serif"; g.fillText(txt, 320, sub ? 70 : 96);
      if(sub){ g.fillStyle = "#c9c3b4"; g.font = "400 34px system-ui,sans-serif"; g.fillText(sub, 320, 122); }
      const t = new THREE.CanvasTexture(c); t.anisotropy = 4; const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false })); sp.scale.set(2.35, .5875, 1); sp.position.set(x, y || .75, z); scene.add(sp); labels.push(sp); return sp;
    };
    const stamp = (w, h, lines, bg, fg) => tex(w, h, (g, W, H) => { g.fillStyle = bg; g.fillRect(0, 0, W, H); g.fillStyle = fg || "#eee"; g.textAlign = "center"; lines.forEach(([t, f, y]) => { g.font = f; g.fillText(t, W / 2, y); }); });

    /* water pools beside the two probes */
    const poolMat = new THREE.MeshStandardMaterial({ color: col("#2d9fc0"), roughness: .15, metalness: .1, transparent: true, opacity: .72 });
    const pool = r => { const wall = M("#3b4350", { roughness: .8 }); box(r.w, .2, .06, wall, r.x, .1, r.z - r.d / 2); box(r.w, .2, .06, wall, r.x, .1, r.z + r.d / 2); box(.06, .2, r.d, wall, r.x - r.w / 2, .1, r.z);
      const geo = new THREE.PlaneGeometry(r.w - .06, r.d - .06, 26, 10); geo.rotateX(-Math.PI / 2); const m = new THREE.Mesh(geo, poolMat); m.position.set(r.x, .17, r.z); m.receiveShadow = true; root.add(m); wavers.push({ m, base: Float32Array.from(geo.attributes.position.array) }); };
    pool(R4(38, 262, 160, 340)); pool(R4(38, 508, 160, 586));

    /* turbidity sensor */
    { const r = R4(160, 235, 332, 332); feet(r, .1); board(r, "#1b3f7a", .1, .08, stamp(512, 290, [["TURBIDITY", "700 44px monospace", 70], ["analog module", "400 26px monospace", 108]], "#1b3f7a", "#dfe8ff"));
      box(.2, .2, .7, M("#15181d"), r.x + 1.58 / 2 - .04, .28, r.z); box(.18, .2, .66, M("#15181d"), r.x + .05, .28, r.z - .18);
      const [bx] = PXZ(206, 0); box(.2, .2, .62, M("#262a31", { metalness: .5, roughness: .35 }), bx, .28, r.z - .12);
      const [, bz] = PXZ(0, 332); cyl(.115, .52, M("#f0c36d", { emissive: col("#7a4a00"), roughness: .2, transparent: true, opacity: .9 }), bx, .27, bz + .02, "z");
      label("Turbidity Sensor", "analog probe", 246, 205); }
    /* dissolved-oxygen sensor */
    { const r = R4(160, 487, 332, 583); feet(r, .1); board(r, "#1b3f7a", .1, .08, stamp(512, 290, [["DO", "700 56px monospace", 78], ["galvanic probe", "400 26px monospace", 114]], "#1b3f7a", "#dfe8ff"));
      box(.2, .2, .7, M("#15181d"), r.x + 1.58 / 2 - .04, .28, r.z);
      const [bx] = PXZ(206, 0); box(.14, .16, .8, M("#262a31", { metalness: .5 }), bx, .27, r.z - .1); const [, bz] = PXZ(0, 632);
      cyl(.085, 1.05, M("#cfd6e0", { metalness: .7, roughness: .25 }), bx, .27, bz - .5, "z"); add(new THREE.SphereGeometry(.1, 16, 12), M("#2a6fd0", { roughness: .3 }), bx, .27, bz + .02);
      cyl(.12, .1, M("#2a6fd0"), PXZ(256, 546)[0], .22, PXZ(256, 546)[1]); cyl(.06, .08, M("#2a6fd0"), PXZ(235, 534)[0], .22, PXZ(235, 534)[1]);
      label("Dissolved Oxygen (DO)", "Sensor", 246, 462); }
    /* pH sensor (glass electrode on an analog interface board) */
    { const r = R4(60, 690, 220, 770); feet(r, .1);
      board(r, "#0f5c8a", .1, .08, stamp(512, 256, [["pH", "700 72px monospace", 112], ["analog meter board", "400 26px monospace", 160]], "#0f5c8a", "#e4f2ff"));
      cyl(.1, .24, M("#c9ced6", { metalness: .9, roughness: .25 }), r.x + .42, .3, r.z, "x"); box(.3, .2, .3, M("#14161a"), r.x - .4, .28, r.z + .1);
      const px0 = PXZ(100, 0)[0], pz0 = PXZ(0, 690)[1];
      cyl(.07, .6, M("#dbe9f2", { transparent: true, opacity: .8, roughness: .1 }), px0, .13, pz0 - .3, "z"); cyl(.09, .2, M("#14161a"), px0, .13, pz0 + .02, "z");
      add(new THREE.SphereGeometry(.105, 16, 12), M("#6fd3a6", { transparent: true, opacity: .85, roughness: .15 }), px0, .13, pz0 - .62); }
    /* temperature sensor (waterproof DS18B20 probe on a 1-Wire breakout) */
    { const r = R4(260, 690, 420, 770); feet(r, .1);
      board(r, "#1f6f43", .1, .08, stamp(512, 256, [["TEMP", "700 64px monospace", 106], ["DS18B20 · 1-Wire", "400 28px monospace", 156]], "#1f6f43", "#e8ffe9"));
      box(.5, .2, .16, M("#14161a"), r.x, .28, r.z + .28); box(.16, .1, .3, M("#c9a96b"), r.x - .4, .24, r.z - .05);
      const px0 = PXZ(290, 0)[0], pz0 = PXZ(0, 690)[1];
      cyl(.055, .55, M("#c4c9d1", { metalness: .9, roughness: .25 }), px0, .12, pz0 - .3, "z"); add(new THREE.SphereGeometry(.055, 14, 10), M("#c4c9d1", { metalness: .9, roughness: .25 }), px0, .12, pz0 - .58);
      cyl(.03, .3, M("#14161a"), px0, .12, pz0 + .1, "z"); }
    /* slope (tilt) sensor: MPU6050 on I2C, with a plate that rocks to show the measured slope */
    let tiltPlate; { const r = R4(480, 700, 600, 770); feet(r, .1);
      board(r, "#2d4ba0", .1, .08, stamp(384, 256, [["SLOPE", "700 54px monospace", 98], ["MPU6050 · I2C", "400 30px monospace", 148]], "#2d4ba0", "#e6ecff"));
      box(.3, .1, .3, M("#101216"), r.x, .23, r.z + .12); box(.8, .2, .12, M("#14161a"), r.x, .28, r.z - r.d / 2 + .1); cyl(.03, .26, M("#c4c9d1", { metalness: .8 }), r.x, .31, r.z - .05);
      tiltPlate = new THREE.Group(); tiltPlate.position.set(r.x, .5, r.z - .05); root.add(tiltPlate);
      box(.78, .04, .5, M("#e3b664", { metalness: .4, roughness: .35 }), 0, 0, 0, tiltPlate); add(new THREE.ConeGeometry(.07, .2, 12), M("#d9534f"), 0, .05, -.18, tiltPlate).rotation.x = -Math.PI / 2; }

    /* Arduino Uno */
    { const r = R4(572, 282, 872, 512); feet(r, .1);
      board(r, "#00828f", .1, .08, tex(768, 590, (g, w, h) => { g.fillStyle = "#00828f"; g.fillRect(0, 0, w, h); g.strokeStyle = "rgba(255,255,255,.35)"; g.lineWidth = 3; g.strokeRect(14, 14, w - 28, h - 28); g.fillStyle = "#e9f6f7"; g.font = "700 74px system-ui"; g.fillText("ARDUINO", 120, 490); g.font = "700 46px system-ui"; g.fillText("UNO", 560, 490); g.font = "700 30px monospace"; g.fillText("ATmega328P", 232, 330); }));
      const T = .18; box(.65, .4, .52, M("#c4c9d1", { metalness: .8, roughness: .3 }), PXZ(577, 0)[0], T + .2, PXZ(0, 344)[1]);         // USB-B
      box(.58, .36, .62, M("#14161a"), PXZ(591, 0)[0], T + .18, PXZ(0, 481)[1]);                                                        // DC jack
      box(1.18, .16, .4, M("#101216"), PXZ(756, 0)[0], T + .08, PXZ(0, 416)[1]); box(1.22, .03, .46, M("#9aa0a8", { metalness: .9 }), PXZ(756, 0)[0], T + .02, PXZ(0, 416)[1]);
      const hdr = (x0, y0, x1, y1) => { const q = R4(x0, y0, x1, y1); box(q.w, .22, q.d, M("#14161a"), q.x, T + .11, q.z); };
      hdr(645, 283, 855, 296); hdr(718, 475, 855, 488); hdr(860, 365, 880, 410); hdr(860, 452, 880, 492);
      cyl(.07, .1, M("#d9534f"), PXZ(598, 436)[0], T + .05, PXZ(0, 436)[1]); cyl(.09, .18, M("#2b2f38"), PXZ(645, 478)[0], T + .09, PXZ(0, 478)[1]);
      label("Arduino Uno", "ATmega328P", 470, 238); }
    /* LCD (I2C) -- shows live readings from the virtual buoy simulation */
    let lcdCtx, lcdTex; { const r = R4(567, 68, 897, 178); feet(r, .1);
      board(r, "#0a5a34", .1, .1, null); box(r.w - .2, .09, r.d - .22, M("#0d0f12"), r.x, .245, r.z);
      const lc = document.createElement("canvas"); lc.width = 512; lc.height = 128; lcdCtx = lc.getContext("2d"); lcdTex = new THREE.CanvasTexture(lc);
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(r.w - .6, r.d - .5), new THREE.MeshBasicMaterial({ map: lcdTex })); scr.rotation.x = -Math.PI / 2; scr.position.set(r.x, .295, r.z); root.add(scr);
      const q = R4(715, 168, 780, 178); box(q.w, .2, .16, M("#14161a"), q.x, .24, q.z + .02);
      label("LCD Display (I2C)", "16x2 character display", 732, 36); }
    /* relay module */
    let relayLed; { const r = R4(1110, 283, 1313, 396); feet(r, .1);
      board(r, "#0f4c9a", .1, .08, null);
      const c = R4(1145, 305, 1245, 372); box(c.w, .55, c.d, M("#2a6fd0", { roughness: .35 }), c.x, .46, c.z);
      const lab = new THREE.Mesh(new THREE.PlaneGeometry(c.w * .8, c.d * .6), topMat(stamp(320, 200, [["SRD-05VDC", "700 40px monospace", 90], ["10A 250VAC", "400 28px monospace", 140]], "#2a6fd0", "#f3f6ff"))); lab.rotation.x = -Math.PI / 2; lab.position.set(c.x, .741, c.z); root.add(lab);
      const t = R4(1262, 305, 1290, 372); box(t.w, .36, t.d, M("#2fa04a"), t.x, .36, t.z); for(let i = 0; i < 3; i++) cyl(.07, .05, M("#c9ced6", { metalness: .8 }), t.x, .56, t.z - t.d / 2 + t.d * (i + .5) / 3);
      const h = R4(1111, 318, 1121, 358); box(h.w + .1, .2, h.d, M("#14161a"), h.x, .28, h.z);
      relayLed = add(new THREE.SphereGeometry(.06, 12, 10), new THREE.MeshStandardMaterial({ color: col("#ff3b30"), emissive: col("#ff3b30"), emissiveIntensity: 1.2 }), PXZ(1128, 0)[0], .26, PXZ(0, 300)[1]); blinkers.push(relayLed);
      label("Relay Module", "switches the loads", 1211, 428); }
    /* power supply */
    { const r = R4(1470, 68, 1712, 135), mm = M("#3a414c", { metalness: .5 });
      const psTop = topMat(stamp(480, 140, [["POWER SUPPLY", "700 46px system-ui", 70], ["5 V / 12 V DC", "400 28px monospace", 112]], "#3a414c", "#f0ece0"));
      box(r.w, .55, r.d, [mm, mm, psTop, mm, mm, mm], r.x, .275, r.z);
      cyl(.07, .14, M("#14161a"), r.x, .27, r.z + r.d / 2 + .05, "z"); }
    /* loads */
    { const r = R4(1556, 243, 1712, 327); box(r.w, .14, r.d, M("#2b3039"), r.x, .07, r.z);
      cyl(.27, .85, M("#2b6cb0", { metalness: .4, roughness: .35 }), r.x - .25, .42, r.z, "x"); cyl(.33, .3, M("#b4bcc8", { metalness: .8, roughness: .3 }), r.x + .38, .45, r.z, "x"); cyl(.09, .4, M("#b4bcc8", { metalness: .8 }), r.x + .38, .8, r.z);
      label("Load 1 (Pump)", null, 1634, 212); }
    { const r = R4(1556, 369, 1712, 453); box(r.w, .14, r.d, M("#2b3039"), r.x, .07, r.z);
      cyl(.2, 1.1, M("#c58f3a", { metalness: .7, roughness: .35 }), r.x, .34, r.z + .12, "x"); cyl(.27, .5, M("#14161a"), r.x - .1, .62, r.z + .12); cyl(.12, .1, M("#c58f3a", { metalness: .7 }), r.x - .1, .92, r.z + .12);
      label("Load 2 (Valve)", null, 1634, 487); }
    /* Wi-Fi / IoT module (ESP8266) */
    let waves = []; { const r = R4(1048, 558, 1240, 643); feet(r, .1);
      board(r, "#16191f", .1, .08, null);
      const s = R4(1090, 573, 1198, 628); box(s.w, .1, s.d, [M("#b8bdc6", { metalness: .9, roughness: .3 }), M("#b8bdc6", { metalness: .9, roughness: .3 }), topMat(stamp(432, 220, [["ESP8266", "700 58px monospace", 100], ["Wi-Fi SoC", "400 32px monospace", 156]], "#b8bdc6", "#23272e")), M("#b8bdc6"), M("#b8bdc6"), M("#b8bdc6")], s.x, .23, s.z);
      const h = R4(1040, 575, 1050, 625); box(h.w + .08, .2, h.d, M("#14161a"), h.x, .28, h.z);
      const [ax, az] = PXZ(1270, 568); cyl(.1, .12, M("#14161a"), ax, .24, az); cyl(.05, .78, M("#14161a"), ax, .69, az); add(new THREE.SphereGeometry(.06, 12, 10), M("#14161a"), ax, 1.08, az);
      const ring = document.createElement("canvas"); ring.width = ring.height = 128; const g = ring.getContext("2d"); g.strokeStyle = "#e3b664"; g.lineWidth = 7; g.lineCap = "round"; [26, 44, 62].forEach(rad => { g.beginPath(); g.arc(20, 64, rad, -.85, .85); g.stroke(); });
      const rt = new THREE.CanvasTexture(ring); for(let i = 0; i < 3; i++){ const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: rt, transparent: true, depthWrite: false })); sp.position.set(ax + .35, 1.08, az); sp.scale.set(.7, .7, 1); scene.add(sp); waves.push(sp); }
      label("Wi-Fi / IoT Module", "ESP8266", 1030, 676); }
    /* USB */
    { const [x, z0] = PXZ(697, 512), z1 = PXZ(0, 625)[1]; cyl(.1, z1 - z0, M("#23262c", { roughness: .8 }), x, .22, (z0 + z1) / 2, "z");
      const b = R4(672, 625, 732, 705); box(b.w, .3, b.d, M("#14161a"), b.x, .25, b.z); const m = R4(678, 705, 726, 740); box(m.w, .18, m.d, M("#c4c9d1", { metalness: .9, roughness: .25 }), m.x, .25, m.z);
      label("USB (Connection)", null, 545, 640); }
    /* cloud server */
    const cloud = new THREE.Group(); { const [cx, cz] = PXZ(1170, 800); cloud.position.set(cx, .9, cz); cloud.scale.setScalar(.82); root.add(cloud);
      const cm = new THREE.MeshStandardMaterial({ color: col("#f1f5fb"), roughness: .9, emissive: col("#5d7ea6"), emissiveIntensity: .25 });
      [[0, 0, 0, .78], [-.95, -.2, .05, .55], [.95, -.2, 0, .6], [.3, .35, -.1, .55], [-.45, .25, 0, .5], [-1.55, -.35, 0, .38], [1.55, -.35, 0, .4]].forEach(([x, y, z, s]) => { const m = add(new THREE.SphereGeometry(s, 24, 18), cm, x, y, z, cloud); m.scale.y = .85; m.castShadow = false; });
      const sh = new THREE.Mesh(new THREE.CircleGeometry(1.25, 32), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: .16, depthWrite: false })); sh.rotation.x = -Math.PI / 2; sh.position.set(cx, .01, cz); root.add(sh);
      label("Cloud Server", "Data Analytics & Forecasting", 1170, 920, .6); }

    label("pH Sensor", "glass electrode", 130, 897); label("Temperature Sensor", "DS18B20 probe", 375, 897); label("Slope (Tilt) Sensor", "MPU6050 · I2C", 620, 897);

    /* ---- wires: orthogonal bundles from the schematic, rounded corners ---- */
    const wireGroup = new THREE.Group(); root.add(wireGroup);
    function offsetPath(pts, k){                               // offset an axis-aligned polyline by k world units (left of travel)
      const seg = []; for(let i = 0; i < pts.length - 1; i++){ const a = pts[i], b = pts[i + 1], dx = Math.sign(b[0] - a[0]), dz = Math.sign(b[1] - a[1]); seg.push({ a, b, nx: -dz, nz: dx }); }
      const out = [[pts[0][0] + seg[0].nx * k, pts[0][1] + seg[0].nz * k]];
      for(let i = 1; i < seg.length; i++){ const p = seg[i - 1], q = seg[i], v = p.nx !== 0 ? 0 : 1;     // p is vertical when its normal points in x
        const horizP = p.nz !== 0; const x = horizP ? q.a[0] + q.nx * k : p.a[0] + p.nx * k, z = horizP ? p.a[1] + p.nz * k : q.a[1] + q.nz * k; out.push([x, z]); }
      const L = seg[seg.length - 1]; out.push([L.b[0] + L.nx * k, L.b[1] + L.nz * k]); return out;
    }
    function rounded(p3, r){
      const path = new THREE.CurvePath(); let cur = p3[0].clone();
      for(let i = 1; i < p3.length - 1; i++){ const a = p3[i - 1], v = p3[i], b = p3[i + 1], la = a.distanceTo(v), lb = v.distanceTo(b), rr = Math.min(r, la / 2.1, lb / 2.1);
        const p1 = v.clone().add(a.clone().sub(v).setLength(rr)), p2 = v.clone().add(b.clone().sub(v).setLength(rr));
        if(cur.distanceTo(p1) > 1e-4) path.add(new THREE.LineCurve3(cur.clone(), p1)); path.add(new THREE.QuadraticBezierCurve3(p1, v.clone(), p2)); cur = p2; }
      path.add(new THREE.LineCurve3(cur.clone(), p3[p3.length - 1].clone())); return path;
    }
    /* bundle(px polyline, n wires, spacing px, start height, end height, colours, {pulse, rev}) */
    function bundle(px, n, gap, hs, he, colors, o){
      o = o || {}; const base = px.map(p => PXZ(p[0], p[1]));
      for(let i = 0; i < n; i++){
        const k = (i - (n - 1) / 2) * gap / SC, pts = n > 1 ? offsetPath(base, k) : base, FL = .16;
        const p3 = [new THREE.Vector3(pts[0][0], hs, pts[0][1]), new THREE.Vector3(pts[0][0], FL, pts[0][1])];
        for(let j = 1; j < pts.length - 1; j++) p3.push(new THREE.Vector3(pts[j][0], FL, pts[j][1]));
        const L = pts[pts.length - 1]; p3.push(new THREE.Vector3(L[0], FL, L[1]), new THREE.Vector3(L[0], he, L[1]));
        const curve = rounded(p3, .16); const m = new THREE.Mesh(new THREE.TubeGeometry(curve, 90, o.r || .032, 8, false), new THREE.MeshStandardMaterial({ color: col(colors[i % colors.length]), roughness: .45 })); m.castShadow = true; wireGroup.add(m);
        if(o.pulse && i === Math.floor(n / 2)) pulses.push({ curve, t: Math.random(), v: .09 + Math.random() * .03, rev: !!o.rev, mesh: null });
      }
    }
    const sig = ["#e3b664", "#4caf50", "#3a7bd5", "#eeeeee"];
    bundle([[332, 285], [426, 285], [426, 342], [545, 342]], 3, 13, .26, .43, sig, { pulse: true });          // turbidity -> Arduino
    bundle([[332, 535], [426, 535], [426, 470], [562, 470]], 3, 13, .26, .42, sig, { pulse: true });          // DO -> Arduino
    bundle([[747, 296], [747, 178]], 4, 20, .34, .26, ["#d9534f", "#2b2f38", "#4caf50", "#e3b664"], { pulse: true });   // Arduino -> LCD (I2C)
    bundle([[880, 388], [990, 388], [990, 344], [1110, 344]], 3, 13, .3, .3, ["#e3b664", "#4caf50", "#3a7bd5"], { pulse: true });   // Arduino -> relay
    bundle([[880, 472], [950, 472], [950, 596], [1040, 596]], 4, 11, .3, .3, ["#e3b664", "#4caf50", "#3a7bd5", "#eeeeee"], { pulse: true }); // Arduino <-> ESP8266
    bundle([[1592, 135], [1592, 147], [1137, 147], [1137, 283]], 1, 0, .27, .2, ["#d9534f"], { r: .045 });   // power supply -> relay
    bundle([[1300, 330], [1432, 330], [1432, 290], [1556, 290]], 2, 14, .3, .1, ["#d9534f", "#2b2f38"]);     // relay -> pump
    bundle([[1300, 345], [1442, 345], [1442, 400], [1556, 400]], 2, 14, .3, .1, ["#d9534f", "#2b2f38"]);     // relay -> valve
    bundle([[140, 770], [140, 860], [840, 860], [840, 488]], 3, 12, .26, .3, ["#e3b664", "#d9534f", "#2b2f38"], { pulse: true });     // pH -> Arduino (analog)
    bundle([[340, 770], [340, 830], [805, 830], [805, 488]], 3, 12, .26, .3, ["#4caf50", "#d9534f", "#2b2f38"], { pulse: true });     // temperature -> Arduino (1-Wire)
    bundle([[540, 770], [540, 800], [765, 800], [765, 488]], 4, 12, .26, .3, ["#3a7bd5", "#e3b664", "#d9534f", "#2b2f38"], { pulse: true }); // slope -> Arduino (I2C)
    /* wireless hop to the cloud (dashed) */
    const [wx, wz0] = PXZ(1158, 643), wz1 = PXZ(0, 745)[1], wp = [new THREE.Vector3(wx, .3, wz0), new THREE.Vector3(wx + .1, .85, wz1 - .25)];
    { const lg = new THREE.BufferGeometry().setFromPoints(wp), ln = new THREE.Line(lg, new THREE.LineDashedMaterial({ color: col("#e3b664"), dashSize: .14, gapSize: .1 })); ln.computeLineDistances(); wireGroup.add(ln);
      const cc = new THREE.LineCurve3(wp[0], wp[1]); pulses.push({ curve: { getPointAt: t => cc.getPoint(t) }, t: .2, v: .16, rev: false, mesh: null }); }
    const pg = new THREE.SphereGeometry(.075, 12, 10), pm = new THREE.MeshBasicMaterial({ color: 0xffd98a });
    pulses.forEach(p => { p.mesh = new THREE.Mesh(pg, pm); scene.add(p.mesh); });

    /* ---- orbit camera ---- */
    const HOME = { th: 0, ph: .8, r: 15 }, TOP = { th: 0, ph: .02, r: 15 }, cur = Object.assign({}, HOME), goal = Object.assign({}, HOME);
    let auto = false, userZoom = false, flowOn = true, lblOn = true, drag = null, W = 2, Hh = 1;
    const fitR = () => { const t = Math.tan(38 * Math.PI / 360); return Math.max(10.3 / (t * W / Hh), 5.6 / t) + .6; };
    function resize(){
      W = Math.max(host.clientWidth, 10); Hh = Math.max(host.clientHeight, 10); renderer.setSize(W, Hh, false); camera.aspect = W / Hh; camera.updateProjectionMatrix();
      HOME.r = TOP.r = fitR(); if(!userZoom){ goal.r = HOME.r; if(cur.r < 2 || Math.abs(cur.r - HOME.r) > 8) cur.r = HOME.r; }
    }
    new ResizeObserver(() => { if(view === "3d"){ resize(); kick(); } }).observe(host);
    cv.style.touchAction = "pan-y";
    cv.addEventListener("pointerdown", e => { drag = { x: e.clientX, y: e.clientY }; cv.setPointerCapture(e.pointerId); cv.style.cursor = "grabbing"; auto = false; syncBtns(); });
    cv.addEventListener("pointermove", e => { if(!drag) return; goal.th -= (e.clientX - drag.x) * .0055; goal.ph = Math.min(1.5, Math.max(.02, goal.ph - (e.clientY - drag.y) * .0055)); drag = { x: e.clientX, y: e.clientY }; kick(); });
    const up = () => { drag = null; cv.style.cursor = "grab"; }; cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up); cv.style.cursor = "grab";
    cv.addEventListener("wheel", e => { e.preventDefault(); userZoom = true; goal.r = Math.min(30, Math.max(6, goal.r * Math.exp(e.deltaY * .0012))); kick(); }, { passive: false });
    const go = v => { goal.th = Math.round(cur.th / (Math.PI * 2)) * Math.PI * 2 + v.th; goal.ph = v.ph; goal.r = fitR(); userZoom = false; kick(); };
    function syncBtns(){ $("circ-auto").setAttribute("aria-pressed", String(auto)); $("circ-flow").setAttribute("aria-pressed", String(flowOn)); $("circ-lbl").setAttribute("aria-pressed", String(lblOn)); }
    $("circ-reset").onclick = () => go(HOME); $("circ-top").onclick = () => go(TOP);
    $("circ-auto").onclick = () => { auto = !auto; syncBtns(); kick(); }; $("circ-flow").onclick = () => { flowOn = !flowOn; syncBtns(); }; $("circ-lbl").onclick = () => { lblOn = !lblOn; syncBtns(); };
    syncBtns();

    /* ---- per-frame ---- */
    let last = 0, lcdAt = -9;
    function drawLcd(){
      const g = lcdCtx, v = Sim.iot.length ? Sim.iot[Sim.iot.length - 1] : null;
      g.fillStyle = "#1f5fbf"; g.fillRect(0, 0, 512, 128); g.fillStyle = "#e9f2ff"; g.font = "700 46px monospace"; g.textBaseline = "middle";
      g.fillText(("AquaSense  " + (v && !v.ok ? "FAULT" : "OK")).padEnd(16, " "), 8, 36); g.fillText(v ? ("T" + v.v.toFixed(1) + "FNU DO" + v.dox.toFixed(1)).padEnd(16, " ") : "no data yet     ", 8, 92);
      lcdTex.needsUpdate = true;
    }
    function frame(t){
      const dt = Math.min(.05, last ? t - last : .016); last = t;
      if(auto) goal.th += dt * .22;
      const k = 1 - Math.exp(-dt * 8); cur.th += (goal.th - cur.th) * k; cur.ph += (goal.ph - cur.ph) * k; cur.r += (goal.r - cur.r) * k;
      const sp = Math.sin(cur.ph); camera.position.set(Math.sin(cur.th) * sp * cur.r, Math.cos(cur.ph) * cur.r, Math.cos(cur.th) * sp * cur.r + .1); camera.lookAt(0, .1, .1);
      wavers.forEach(w => { const a = w.m.geometry.attributes.position; for(let i = 0; i < a.count; i++){ const x = w.base[i * 3], z = w.base[i * 3 + 2]; a.setY(i, Math.sin(x * 5 + t * 2.2) * .018 + Math.sin(z * 6 + t * 1.7) * .014); } a.needsUpdate = true; });
      cloud.position.y = .9 + Math.sin(t * 1.2) * .05;
      tiltPlate.rotation.x = Math.sin(t * .9) * .2; tiltPlate.rotation.z = Math.sin(t * .6 + 1) * .16;
      blinkers.forEach(b => { b.material.emissiveIntensity = .2 + (Math.sin(t * 4) > 0 ? 1.2 : 0); });
      waves.forEach((s, i) => { const ph = ((t * .7 + i / 3) % 1); s.scale.setScalar(.35 + ph * .8); s.material.opacity = (1 - ph) * .9; });
      pulses.forEach(p => { p.mesh.visible = flowOn; if(!flowOn) return; p.t = (p.t + dt * p.v) % 1; const q = p.curve.getPointAt(p.rev ? 1 - p.t : p.t); p.mesh.position.set(q.x, q.y + .02, q.z); });
      labels.forEach(l => l.visible = lblOn);
      if(t - lcdAt > .7){ lcdAt = t; drawLcd(); }
      renderer.render(scene, camera);
    }
    drawLcd();
    return { resize, frame, renderer, scene, camera, cur, goal };
  }
  window.__circ = { setView, get C(){ return C; } };   // handy for tests
})();
