/* ===== Hologram human anatomy: lofted skin, skeleton, organs, blood flow (all procedural WebGL) ===== */
let body3d = null;
const WATER = { bad: false, stressor: "turbidity" };

const ORGANS = {
  brain:   { name:"Brain", ok:"Protected by the blood–brain barrier; steady oxygen supply.", bad:"Oxidative stress from metals and low oxygen damages neurons." },
  heart:   { name:"Heart", ok:"Beats ~72 per minute at rest.", bad:"Salt and ion load raises blood pressure; heart works harder." },
  lungs:   { name:"Lungs", ok:"Gas exchange unaffected by drinking water.", bad:"Little direct effect; shown for reference." },
  liver:   { name:"Liver", ok:"Filters blood and detoxifies normally.", bad:"Filters metals and toxins; overload causes inflammation." },
  stomach: { name:"Stomach", ok:"Acid barrier and mucosa intact.", bad:"Pathogens carried by sediment survive and irritate the gut." },
  kidneys: { name:"Kidneys", ok:"Filter ~180 L of blood plasma per day.", bad:"Concentrate metals and salts; filtration strain." },
  gut:     { name:"Intestines", ok:"Absorb water and nutrients, host a healthy microbiome.", bad:"Mucosal inflammation and infection from waterborne microbes." },
  bladder: { name:"Bladder", ok:"Stores filtered urine.", bad:"Reference only." }
};
const STRESS_ORGANS = { turbidity: ["stomach", "gut"], ph_metals: ["kidneys", "liver", "brain"], conductivity: ["kidneys", "heart"], hypoxia: ["liver", "brain"] };

function loft(secs, seg){
  seg = seg || 32; const pos = [], idx = [];
  secs.forEach(s => { for(let j = 0; j <= seg; j++){ const a = j / seg * Math.PI * 2; pos.push((s.x || 0) + Math.cos(a) * s.rx, s.y, (s.z || 0) + Math.sin(a) * s.rz); } });
  const row = seg + 1;
  for(let i = 0; i < secs.length - 1; i++) for(let j = 0; j < seg; j++){ const a = i * row + j, b = a + 1, c = a + row, d = c + 1; idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
function taperTube(pts, radii, seg, rad){
  seg = seg || 28; rad = rad || 14;
  const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p))); const pos = [], idx = [];
  const up = new THREE.Vector3(0, 0, 1);
  for(let i = 0; i <= seg; i++){
    const t = i / seg, p = curve.getPoint(t), tan = curve.getTangent(t).normalize();
    const f = Math.abs(tan.dot(up)) > .95 ? new THREE.Vector3(1, 0, 0) : up;
    const n = new THREE.Vector3().crossVectors(tan, f).normalize(), b = new THREE.Vector3().crossVectors(tan, n).normalize();
    const ft = t * (radii.length - 1), k = Math.min(radii.length - 2, Math.floor(ft)), r = radii[k] + (radii[k + 1] - radii[k]) * (ft - k);
    for(let j = 0; j <= rad; j++){ const a = j / rad * Math.PI * 2; pos.push(p.x + (Math.cos(a) * n.x + Math.sin(a) * b.x) * r, p.y + (Math.cos(a) * n.y + Math.sin(a) * b.y) * r, p.z + (Math.cos(a) * n.z + Math.sin(a) * b.z) * r); }
  }
  const row = rad + 1;
  for(let i = 0; i < seg; i++) for(let j = 0; j < rad; j++){ const a = i * row + j, b = a + 1, c = a + row, d = c + 1; idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
const HOLO_VS = `varying vec3 vN; varying vec3 vV; varying vec3 vW; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vW = (modelMatrix * vec4(position,1.0)).xyz; gl_Position = projectionMatrix * mv; }`;
const HOLO_FS = `uniform vec3 col; uniform float time; uniform float alpha; varying vec3 vN; varying vec3 vV; varying vec3 vW;
void main(){ float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.7);
  float scan = 0.55 + 0.45 * sin(vW.y * 90.0 - time * 3.0); float sweep = smoothstep(0.015, 0.0, abs(fract(vW.y * 0.28 - time * 0.12) - 0.5) - 0.48);
  float a = (0.05 + f * 0.8) * (0.7 + 0.3 * scan) + sweep * 0.25;
  gl_FragColor = vec4(col * (0.7 + f * 1.1), a * alpha); }`;
function haloTex(){ const c = document.createElement("canvas"); c.width = c.height = 64; const g = c.getContext("2d"); const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(.4, "rgba(255,255,255,.35)"); gr.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); }

function buildBody(){
  const root = new THREE.Group(), layers = { skin: new THREE.Group(), bones: new THREE.Group(), organs: new THREE.Group(), vessels: new THREE.Group() };
  Object.values(layers).forEach(g => root.add(g));
  const holoU = { col: { value: new THREE.Color(0x3aa7b8) }, time: { value: 0 }, alpha: { value: 1 } };
  const holo = new THREE.ShaderMaterial({ vertexShader: HOLO_VS, fragmentShader: HOLO_FS, uniforms: holoU, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });

  // ---- skin: head+neck+torso loft, arms, legs
  const torso = loft([
    { y:1.80, rx:.001, rz:.001, z:.0 }, { y:1.785, rx:.07, rz:.08 }, { y:1.73, rx:.125, rz:.15, z:-.01 }, { y:1.65, rx:.152, rz:.185, z:-.005 }, { y:1.57, rx:.158, rz:.19, z:.0 },
    { y:1.50, rx:.15, rz:.18, z:.01 }, { y:1.44, rx:.125, rz:.15, z:.025 }, { y:1.395, rx:.075, rz:.09, z:.03 }, { y:1.34, rx:.07, rz:.08 }, { y:1.28, rx:.078, rz:.085 }, { y:1.23, rx:.11, rz:.1 },
    { y:1.19, rx:.22, rz:.105 }, { y:1.14, rx:.37, rz:.12 }, { y:1.07, rx:.4, rz:.14 }, { y:.96, rx:.36, rz:.17, z:.01 }, { y:.82, rx:.32, rz:.17, z:.01 }, { y:.65, rx:.285, rz:.155 },
    { y:.48, rx:.26, rz:.14 }, { y:.34, rx:.27, rz:.14 }, { y:.18, rx:.315, rz:.165 }, { y:.02, rx:.335, rz:.175, z:-.005 }, { y:-.12, rx:.3, rz:.16, z:-.01 }, { y:-.2, rx:.24, rz:.13 }
  ], 40);
  layers.skin.add(new THREE.Mesh(torso, holo));
  [1, -1].forEach(s => {
    layers.skin.add(new THREE.Mesh(taperTube([[s*.38,1.1,0],[s*.46,.84,0],[s*.52,.57,-.01],[s*.55,.34,.02],[s*.58,.13,.04],[s*.6,-.04,.05],[s*.61,-.2,.06]], [.085,.07,.058,.052,.034,.04,.012]), holo));
    layers.skin.add(new THREE.Mesh(taperTube([[s*.17,-.12,0],[s*.19,-.5,.01],[s*.19,-.85,.02],[s*.18,-1.2,0],[s*.17,-1.6,0],[s*.17,-1.72,.08],[s*.17,-1.76,.2]], [.128,.108,.078,.068,.04,.038,.02]), holo));
  });

  // ---- skeleton
  const boneM = new THREE.MeshPhongMaterial({ color: 0xdfeaf0, emissive: 0x28444f, shininess: 70, transparent: true, opacity: .93 });
  const add = (m, g) => { g.add(m); return m; };
  const bone = (a, b, r, g, mat) => { const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), L = A.distanceTo(B);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.12, L, 10), mat || boneM); m.position.copy(A).add(B).multiplyScalar(.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize()); g.add(m);
    [A, B].forEach(p => { const s = new THREE.Mesh(new THREE.SphereGeometry(r * 1.45, 10, 8), mat || boneM); s.position.copy(p); g.add(s); }); };
  const ell = (x, y, z, sx, sy, sz, g, mat, geo) => { const m = new THREE.Mesh(geo || new THREE.SphereGeometry(1, 18, 14), mat || boneM); m.position.set(x, y, z); m.scale.set(sx, sy, sz); g.add(m); return m; };
  const B = layers.bones;
  ell(0, 1.59, 0, .14, .175, .165, B); ell(0, 1.5, .055, .09, .06, .09, B); ell(0, 1.43, .07, .075, .045, .08, B);          // cranium, face, jaw
  [-1, 1].forEach(s => ell(s * .05, 1.57, .125, .034, .028, .02, B, new THREE.MeshBasicMaterial({ color: 0x06141b })));       // orbits
  const spineY = i => 1.3 - i * .0475, spineZ = y => -.045 + .03 * Math.sin((y - .1) * 2.6) - (y > 1 ? .0 : 0);
  for(let i = 0; i < 24; i++){ const y = spineY(i), w = .03 + (i / 24) * .03; ell(0, y, spineZ(y), w, .017, w * .85, B, boneM, new THREE.CylinderGeometry(1, 1, 1, 10)); }
  const sacrum = ell(0, .04, -.075, .055, .09, .03, B);
  // rib cage
  for(let i = 0; i < 10; i++){
    const y0 = 1.06 - i * .065, rx = .17 + Math.sin(i / 9 * Math.PI) * .1 + .0, rz = .105 + Math.sin(i / 9 * Math.PI) * .04;
    [1, -1].forEach(s => { const pts = []; for(let k = 0; k <= 14; k++){ const t = k / 14, th = t * Math.PI * (i < 7 ? .93 : .8);
      pts.push(new THREE.Vector3(s * rx * Math.sin(th), y0 - .06 * t - (i > 6 ? .04 * t : 0), spineZ(y0) + rz * (1 - Math.cos(th)) * 1.0 - .0)); }
      B.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 18, i < 7 ? .0085 : .0065, 6, false), boneM)); });
  }
  ell(0, .93, .135, .022, .15, .01, B);                                                                                       // sternum
  [1, -1].forEach(s => {
    bone([s*.025,1.12,.1], [s*.36,1.12,.02], .009, B);                                                                         // clavicle
    ell(s*.22, .95, -.1, .085, .1, .012, B);                                                                                   // scapula
    bone([s*.4,1.07,0], [s*.52,.56,0], .02, B);                                                                                // humerus
    bone([s*.52,.56,0], [s*.57,.12,.05], .012, B); bone([s*.535,.56,.03], [s*.6,.12,.03], .009, B);                           // radius, ulna
    ell(s*.6,-.03,.05, .035, .06, .015, B); for(let f = 0; f < 5; f++) bone([s*(.585+f*.01),-.08,.05], [s*(.585+f*.012),-.2 - (f===2?.03:f===0?-.04:0),.055], .004, B);
    ell(s*.2, .14, -.015, .125, .1, .05, B).rotation.z = s * .5;                                                               // ilium
    bone([s*.17,-.04,.015], [s*.19,-.85,.02], .029, B);                                                                        // femur
    ell(s*.19,-.865,.045,.025,.03,.012, B);                                                                                    // patella
    bone([s*.19,-.89,.02], [s*.17,-1.6,.0], .02, B); bone([s*.215,-.9,.01], [s*.2,-1.58,-.01], .01, B);                       // tibia, fibula
    ell(s*.17,-1.7,.07,.035,.02,.09, B);                                                                                       // foot
  });
  const pub = new THREE.Mesh(new THREE.TorusGeometry(.065, .014, 8, 20), boneM); pub.position.set(0, -.1, .08); pub.rotation.x = 1.2; B.add(pub);

  // ---- organs
  const O = layers.organs, organMeshes = [];
  const om = (hex) => new THREE.MeshPhongMaterial({ color: hex, emissive: 0x000000, shininess: 55, transparent: true, opacity: .92 });
  const mk = (key, mesh, base) => { mesh.userData = { organ: key, base: new THREE.Color(base) }; O.add(mesh); organMeshes.push(mesh); return mesh; };
  const brainGeo = new THREE.IcosahedronGeometry(1, 4); { const p = brainGeo.attributes.position; for(let i = 0; i < p.count; i++){ const x = p.getX(i), y = p.getY(i), z = p.getZ(i); const n = 1 + .06 * Math.sin(x * 9 + y * 5) * Math.cos(z * 8) + .035 * Math.sin(y * 14 + z * 7); p.setXYZ(i, x * n, y * n, z * n); } brainGeo.computeVertexNormals(); }
  const brain = mk("brain", new THREE.Mesh(brainGeo, om(0xe8a0b0)), 0xe8a0b0); brain.position.set(0, 1.62, -.005); brain.scale.set(.118, .092, .135);
  const heart = new THREE.Group(); heart.position.set(.065, .88, .06); heart.rotation.z = -.5;
  const hm = om(0xc2332f); const h1 = new THREE.Mesh(new THREE.SphereGeometry(.07, 20, 16), hm); h1.scale.set(1, 1.18, .95); h1.userData = { organ: "heart", base: new THREE.Color(0xc2332f) };
  const h2 = new THREE.Mesh(new THREE.ConeGeometry(.058, .1, 16), hm); h2.position.set(0, -.085, 0); h2.rotation.z = Math.PI; h2.userData = h1.userData;
  const h3 = new THREE.Mesh(new THREE.SphereGeometry(.035, 12, 10), hm); h3.position.set(-.04, .07, 0); h3.userData = h1.userData;
  heart.add(h1, h2, h3); O.add(heart); organMeshes.push(h1, h2, h3);
  const lungG = new THREE.CylinderGeometry(.075, .115, .3, 18, 1); const lungM = om(0xe58a9a); lungM.opacity = .62;
  const lungs = []; [-1, 1].forEach(s => { const l = mk("lungs", new THREE.Mesh(lungG, om(0xe58a9a)), 0xe58a9a); l.material.opacity = .6; l.position.set(s * .15, .93, -.005); l.scale.set(s > 0 ? .85 : 1, 1, .85); lungs.push(l); });
  const liver = mk("liver", new THREE.Mesh(new THREE.SphereGeometry(1, 22, 16), om(0x8a3b2a)), 0x8a3b2a); liver.position.set(-.1, .66, .05); liver.scale.set(.17, .07, .09); liver.rotation.z = .12;
  const stomach = mk("stomach", new THREE.Mesh(new THREE.SphereGeometry(1, 20, 16), om(0xd88a6a)), 0xd88a6a); stomach.position.set(.1, .62, .06); stomach.scale.set(.085, .07, .065); stomach.rotation.z = -.9;
  [-1, 1].forEach(s => { const k = mk("kidneys", new THREE.Mesh(new THREE.SphereGeometry(1, 14, 12), om(0x7a2d3a)), 0x7a2d3a); k.position.set(s * .1, .45, -.09); k.scale.set(.03, .058, .03); });
  // intestines
  const gutM = om(0xd9a38f), big = [[-.15,.1,.04],[-.16,.28,.04],[-.15,.38,.05],[-.05,.4,.07],[.05,.4,.07],[.15,.38,.05],[.16,.28,.04],[.14,.12,.04],[.08,.06,.05]];
  const gutBig = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(big.map(p => new THREE.Vector3(...p))), 50, .028, 10), gutM); gutBig.userData = { organ: "gut", base: new THREE.Color(0xd9a38f) }; O.add(gutBig); organMeshes.push(gutBig);
  const coil = []; for(let i = 0; i < 90; i++){ const t = i / 89; coil.push(new THREE.Vector3(Math.sin(t * 26) * .09, .34 - t * .24 + Math.sin(t * 40) * .02, .06 + Math.cos(t * 19) * .03)); }
  const gutSmall = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coil), 160, .017, 8), om(0xe3b1a0)); gutSmall.userData = { organ: "gut", base: new THREE.Color(0xe3b1a0) }; O.add(gutSmall); organMeshes.push(gutSmall);
  const bladder = mk("bladder", new THREE.Mesh(new THREE.SphereGeometry(.05, 14, 12), om(0xd9c25a)), 0xd9c25a); bladder.position.set(0, -.02, .07);
  const trachea = new THREE.Mesh(new THREE.CylinderGeometry(.014, .014, .3, 10), new THREE.MeshPhongMaterial({ color: 0xbfd7e0, transparent: true, opacity: .6 })); trachea.position.set(0, 1.18, .0); O.add(trachea);

  // halo sprites on organs when stressed
  const ht = haloTex(); const halos = {};
  Object.keys(ORGANS).forEach(k => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: ht, color: 0xff5a4a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 })); s.visible = false; halos[k] = s; O.add(s); });
  const hp = { brain:[0,1.62,.05,.5], heart:[.065,.88,.12,.38], lungs:[0,.93,.1,.6], liver:[-.1,.66,.1,.5], stomach:[.1,.62,.1,.3], kidneys:[0,.45,-.02,.5], gut:[0,.24,.1,.6], bladder:[0,-.02,.12,.2] };
  Object.entries(hp).forEach(([k, v]) => { halos[k].position.set(v[0], v[1], v[2]); halos[k].scale.set(v[3], v[3], 1); });

  // ---- vessels and flowing blood
  const V = layers.vessels, art = [], ven = [];
  const curve = (pts) => new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)));
  const aorta = curve([[.06,.93,.05],[.03,1.07,.03],[-.04,1.08,0],[-.05,.98,-.04],[-.03,.7,-.05],[-.02,.35,-.05],[-.02,.1,-.04]]);
  art.push(aorta);
  art.push(curve([[.03,1.07,.03],[.04,1.2,.03],[.04,1.36,.03],[.035,1.52,.02],[.03,1.62,-.01]]));
  [1, -1].forEach(s => {
    art.push(curve([[-.02,.1,-.04],[s*.1,.0,.03],[s*.17,-.3,.04],[s*.185,-.85,.04],[s*.175,-1.3,.03],[s*.17,-1.65,.04]]));
    art.push(curve([[.03,1.07,.03],[s*.25,1.1,.03],[s*.43,1.0,.03],[s*.5,.6,.03],[s*.56,.15,.07],[s*.6,-.05,.08]]));
    ven.push(curve([[s*.17,-1.65,-.02],[s*.165,-1.3,-.03],[s*.175,-.85,-.04],[s*.16,-.3,-.04],[s*.09,.0,-.03],[.0,.1,-.06]]));
    ven.push(curve([[s*.6,-.05,.0],[s*.56,.15,.0],[s*.5,.6,-.02],[s*.42,1.0,-.03],[s*.2,1.1,-.03],[.02,1.05,.0]]));
  });
  ven.push(curve([[.0,.1,-.06],[.0,.5,-.06],[.0,.8,-.05],[.01,1.02,.0],[.04,.95,.04]]));
  ven.push(curve([[.03,1.6,-.03],[.0,1.45,-.02],[.0,1.2,-.02],[.0,1.04,.0]]));
  const vm = c => c; const tubeMat = col => new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: .5 });
  art.forEach(c => V.add(new THREE.Mesh(new THREE.TubeGeometry(c, 64, .0075, 6), tubeMat(0xd0453a))));
  ven.forEach(c => V.add(new THREE.Mesh(new THREE.TubeGeometry(c, 64, .0065, 6), tubeMat(0x3f6fd0))));
  function flow(curves, n, col){
    const parts = [], pos = new Float32Array(n * 3);
    for(let i = 0; i < n; i++) parts.push({ c: curves[i % curves.length], t: Math.random(), s: .06 + Math.random() * .08 });
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({ color: col, size: .03, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, map: ht });
    const pts = new THREE.Points(g, m); V.add(pts); return { parts, g, m, pts };
  }
  const flowA = flow(art, 170, 0xff6a5a), flowV = flow(ven, 170, 0x6a96ff);

  return { root, layers, holoU, holo, organMeshes, heart, lungs, halos, flowA, flowV, brain, boneM };
}

function initBody(){
  if(body3d || typeof THREE === "undefined") return;
  const host = $("body-host"); if(!host || !host.clientWidth) return;
  let renderer; try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { return; }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); renderer.setSize(host.clientWidth, host.clientHeight);
  host.innerHTML = ""; host.appendChild(renderer.domElement);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(34, host.clientWidth / host.clientHeight, .1, 40);
  camera.position.set(0, .0, 7.4); camera.lookAt(0, -.02, 0);
  scene.add(new THREE.AmbientLight(0x8fb8c8, .75)); const kl = new THREE.DirectionalLight(0xffffff, 1.0); kl.position.set(2, 3, 5); scene.add(kl);
  const rl = new THREE.DirectionalLight(0x3aa7b8, .8); rl.position.set(-3, 1, -3); scene.add(rl);
  const b = buildBody(); const pivot = new THREE.Group(); pivot.add(b.root); b.root.position.y = -.02; scene.add(pivot);
  // base ring
  const ring = new THREE.Mesh(new THREE.RingGeometry(.7, .75, 64), new THREE.MeshBasicMaterial({ color: 0x3aa7b8, transparent: true, opacity: .8, side: THREE.DoubleSide })); ring.rotation.x = -Math.PI / 2; ring.position.y = -1.82; scene.add(ring);
  const ring2 = new THREE.Mesh(new THREE.RingGeometry(.95, .965, 64), new THREE.MeshBasicMaterial({ color: 0x3aa7b8, transparent: true, opacity: .4, side: THREE.DoubleSide })); ring2.rotation.x = -Math.PI / 2; ring2.position.y = -1.82; scene.add(ring2);
  const st = { dragging: false, px: 0, py: 0, rotY: .5, rotX: 0, spin: true, zoom: 7.4 };
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(), tip = $("organ-tip"), pane = $("body-pane");
  const down = e => { st.dragging = true; st.px = e.clientX; st.py = e.clientY; };
  const move = e => {
    if(st.dragging){ st.rotY += (e.clientX - st.px) * .011; st.rotX = Math.max(-.4, Math.min(.4, st.rotX + (e.clientY - st.py) * .004)); st.px = e.clientX; st.py = e.clientY; }
    const r = renderer.domElement.getBoundingClientRect(); if(e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom){ tip.style.display = "none"; return; }
    mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(mouse, camera);
    const vis = b.organMeshes.filter(m => b.layers.organs.visible); const hit = ray.intersectObjects(vis)[0];
    if(hit && !st.dragging){ const o = ORGANS[hit.object.userData.organ], aff = WATER.bad && STRESS_ORGANS[WATER.stressor].includes(hit.object.userData.organ);
      tip.innerHTML = `<b>${o.name}</b><br>${aff ? o.bad : o.ok}`; tip.style.display = "block"; const pr = pane.getBoundingClientRect(); tip.style.left = Math.min(pr.width - 240, e.clientX - pr.left + 14) + "px"; tip.style.top = (e.clientY - pr.top + 12) + "px"; }
    else tip.style.display = "none";
  };
  const up = () => { st.dragging = false; };
  const wheel = e => { e.preventDefault(); st.zoom = Math.max(4.6, Math.min(9, st.zoom + e.deltaY * .004)); };
  const onResize = () => { const w = host.clientWidth || 300, h = host.clientHeight || 400; camera.aspect = w / h; camera.updateProjectionMatrix(); renderer.setSize(w, h); };
  host.addEventListener("pointerdown", down); window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); host.addEventListener("wheel", wheel, { passive: false }); window.addEventListener("resize", onResize);
  body3d = { renderer, scene, camera, pivot, b, st, ring, ring2 };
  document.querySelectorAll("#body-layers .layer-btn").forEach(btn => btn.onclick = () => { const on = !btn.classList.contains("on"); btn.classList.toggle("on", on); b.layers[btn.dataset.layer].visible = on; });
  $("body-spin").onclick = e => { st.spin = !st.spin; e.target.textContent = st.spin ? "Pause rotation" : "Resume rotation"; };
}

const _cOk = new THREE.Color(0x3aa7b8), _cBad = new THREE.Color(0xe0584a);
function updateBody(now){
  if(!body3d) return; const { renderer, scene, camera, pivot, b, st } = body3d, t = now / 1000, bad = WATER.bad;
  if(st.spin && !st.dragging) st.rotY += .004;
  pivot.rotation.y = st.rotY; pivot.rotation.x = st.rotX; camera.position.z += (st.zoom - camera.position.z) * .12;
  const tgt = bad ? _cBad : _cOk; b.holoU.col.value.lerp(tgt, .06); b.holoU.time.value = t;
  body3d.ring.material.color.lerp(tgt, .06); body3d.ring2.material.color.lerp(tgt, .06);
  const hr = bad ? (WATER.stressor === "conductivity" ? 96 : 86) : 72, beat = Math.abs(Math.sin(t * Math.PI * hr / 60)); const k = 1 + .09 * Math.pow(beat, 6);
  b.heart.scale.setScalar(k); b.lungs.forEach((l, i) => l.scale.y = 1 + .05 * Math.sin(t * (bad ? 1.9 : 1.2) + i * .2));
  const aff = bad ? STRESS_ORGANS[WATER.stressor] : [];
  b.organMeshes.forEach(m => {
    const key = m.userData.organ, hit = aff.includes(key), base = m.userData.base;
    const pulse = hit ? .5 + .5 * Math.sin(t * 5 + key.length) : 0;
    m.material.color.copy(base).lerp(new THREE.Color(0xff3a2a), hit ? .35 + pulse * .25 : 0);
    m.material.emissive.setRGB(hit ? .35 + .35 * pulse : 0, hit ? .02 : 0, hit ? .02 : 0);
  });
  Object.entries(b.halos).forEach(([key, s]) => { const hit = aff.includes(key); s.visible = hit; if(hit) s.material.opacity = .35 + .3 * Math.sin(t * 5 + key.length); });
  const speed = bad && WATER.stressor === "conductivity" ? 1.35 : 1, step = (F, dt) => {
    const p = F.g.attributes.position; F.parts.forEach((q, i) => { q.t = (q.t + q.s * dt * speed * (bad ? .9 : 1)) % 1; const v = q.c.getPoint(q.t); p.setXYZ(i, v.x, v.y, v.z); }); p.needsUpdate = true; };
  const dt = Math.min(.05, (st.last ? t - st.last : .016)); st.last = t; step(b.flowA, dt); step(b.flowV, dt);
  const pc = bad ? (WATER.stressor === "turbidity" ? 0x9a6a3a : 0xb0603a) : null;
  b.flowA.m.color.set(bad ? 0xc86a3a : 0xff6a5a); b.flowV.m.color.set(bad ? 0x7a6a8a : 0x6a96ff);
  renderer.render(scene, camera);
}

/* Water lab controller: HUD, table, detail cards, buttons */
const BIO_STRESSORS = [
  { id:"turbidity", title:"High Turbidity & Pathogens", param:"Turbidity (> 25 FNU)", organ:"Gastrointestinal tract & immune barrier", cellular:"Suspended clay shields pathogens and disinfection byproducts, driving mucosal inflammation and reactive oxygen species (ROS) that damage cellular DNA.", aquasense:"Forecasts storm-driven turbidity spikes 24 h ahead using hourly IoT plus clear Sentinel-2 passes." },
  { id:"ph_metals", title:"Acidic pH & Heavy Metals", param:"pH (< 6.0) + leached Pb / As / Cd", organ:"Kidneys, nervous system & liver", cellular:"Low pH mobilises toxic metal ions that inhibit DNA-repair enzymes, cross-link chromatin proteins and destabilise chromosomes.", aquasense:"Monitors continuous pH streams alongside catchment land-use runoff signatures." },
  { id:"conductivity", title:"High Salinity / TDS", param:"Conductivity (> 1000 µS/cm)", organ:"Cardiovascular & renal filtration", cellular:"Excess dissolved ions and nitrates cause osmotic stress, nitrosative DNA base damage and chronic renal strain.", aquasense:"Tracks continuous conductance and flags agricultural-discharge anomalies." },
  { id:"hypoxia", title:"Low Dissolved Oxygen & Blooms", param:"DO (< 4 mg/L) + cyanotoxins", organ:"Hepatic & neurological tissue", cellular:"Warm, stagnant, low-oxygen water fuels cyanobacterial blooms whose toxins trigger oxidative chromatin fragmentation.", aquasense:"Fuses temperature, DO and multi-day satellite reflectance." }
];
const PARAM_ROWS = [
  ["Turbidity", "< 5 FNU", "> 25 FNU", "turbidity"], ["pH", "6.5 – 8.5", "< 6.0", "ph_metals"], ["Conductivity", "< 500 µS/cm", "> 1000 µS/cm", "conductivity"],
  ["Dissolved O₂", "> 6 mg/L", "< 4 mg/L", "hypoxia"], ["Heavy metals", "Not detected", "Pb / As / Cd present", "ph_metals"], ["Microbes", "Low", "Elevated (sediment-borne)", "turbidity"]
];
function renderLab(){
  const s = BIO_STRESSORS.find(x => x.id === WATER.stressor) || BIO_STRESSORS[0], bad = WATER.bad;
  $("bio-stressors").innerHTML = BIO_STRESSORS.map(x => `<button type="button" class="stressor-btn${x.id === WATER.stressor ? " active" : ""}" data-bio="${x.id}"${bad ? "" : " disabled style='opacity:.5'"}><strong>${x.title}</strong><span class="small muted">${x.param}</span></button>`).join("");
  $("bio-stressors").querySelectorAll(".stressor-btn").forEach(b => b.onclick = () => { WATER.stressor = b.dataset.bio; renderLab(); });
  document.querySelectorAll(".seg button").forEach(b => b.setAttribute("aria-pressed", String((b.dataset.water === "bad") === bad)));
  $("body-pane").classList.toggle("bad", bad); $("dna-pane").classList.toggle("bad", bad);
  $("bio-detail").innerHTML = bad
    ? `<h2>${s.title}</h2><p><strong>Organs affected:</strong> ${s.organ}</p><p>${s.cellular}</p><p class="note"><strong>AquaSense role:</strong> ${s.aquasense}</p>`
    : `<h2>Healthy water</h2><p>Clear, near-neutral, well-oxygenated water with low sediment and no metals. Organs shown in natural colour, blood flows clean and the DNA helix stays intact while repair enzymes patrol it.</p><p class="note"><strong>AquaSense role:</strong> confirms conditions stay in this regime and warns when a storm is about to push turbidity out of it.</p>`;
  $("param-table").innerHTML = `<tr><th>Indicator</th><th>Healthy</th><th>Stressed</th></tr>` + PARAM_ROWS.map(r => `<tr><td>${r[0]}</td><td class="ok">${r[1]}</td><td class="${bad && r[3] === WATER.stressor ? "no" : ""}">${r[2]}</td></tr>`).join("");
  $("v-hr").textContent = bad ? (WATER.stressor === "conductivity" ? 96 : 86) : 72; $("v-ox").textContent = bad ? "High" : "Low";
  const ws = $("v-water"); ws.innerHTML = bad ? `<i style="background:#e0584a"></i>Contaminated` : `<i style="background:#3aa7b8"></i>Safe`;
  if(typeof dnaRefresh === "function") dnaRefresh();
}
document.querySelectorAll(".seg button").forEach(b => b.onclick = () => { WATER.bad = b.dataset.water === "bad"; renderLab(); });
