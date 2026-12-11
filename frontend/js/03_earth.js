/* ===== Realistic Earth. Geometry unchanged from v1: sphere r=1.48, icosahedron cage 2.02, 8 orbiting spheres, pedestal, station pins ===== */
let earth3d = null, globeMode = null;
const STATIONS = [
  { name:"Delaware River, NJ", lat:40.2, lon:-74.8 },
  { name:"Potomac River, DC", lat:38.9, lon:-77.1 },
  { name:"Willamette River, OR", lat:45.5, lon:-122.7 }
];
const MORE_STATIONS = [[35.1,-90.1],[41.9,-87.6],[30.0,-90.1],[47.6,-122.3],[33.7,-84.4],[39.7,-104.9]];
function ll2v(lat, lon, r){
  const phi = (90 - lat) * Math.PI / 180, theta = (lon + 180) * Math.PI / 180;
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
}

const EARTH_VS = `varying vec2 vUv; varying vec3 vN; varying vec3 vP;
void main(){ vUv = uv; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position,1.0); vP = -mv.xyz; gl_Position = projectionMatrix * mv; }`;
const EARTH_FS = `uniform sampler2D dayT, nightT, specT; uniform vec3 sun; varying vec2 vUv; varying vec3 vN; varying vec3 vP;
void main(){
  vec3 n = normalize(vN);
  float d = dot(n, normalize(sun));
  float dayMix = smoothstep(-0.12, 0.28, d);
  vec3 day = texture2D(dayT, vUv).rgb;
  vec3 night = texture2D(nightT, vUv).rgb;
  float spec = texture2D(specT, vUv).r;
  vec3 v = normalize(vP);
  vec3 h = normalize(normalize(sun) + v);
  float s = pow(max(dot(n, h), 0.0), 60.0) * spec * 0.9;
  vec3 lit = day * (0.18 + 0.95 * max(d, 0.0)) + vec3(0.9,0.95,1.0) * s * max(d, 0.0);
  vec3 dark = day * 0.045 + night * vec3(1.15, 0.95, 0.6) * 1.35;
  vec3 col = mix(dark, lit, dayMix);
  float tw = smoothstep(0.0, 0.35, d) * (1.0 - smoothstep(0.35, 0.8, d));
  col += vec3(1.0, 0.55, 0.3) * tw * 0.08;
  float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  col += vec3(0.25, 0.55, 1.0) * fres * (0.25 + 0.6 * max(d + 0.2, 0.0));
  gl_FragColor = vec4(col, 1.0);
}`;
const CLOUD_FS = `uniform sampler2D cloudT; uniform vec3 sun; varying vec2 vUv; varying vec3 vN; varying vec3 vP;
void main(){ float c = texture2D(cloudT, vUv).r; float d = dot(normalize(vN), normalize(sun)); float l = 0.12 + 0.95 * smoothstep(-0.15, 0.35, d);
  gl_FragColor = vec4(vec3(l), c * 0.85 * (0.25 + 0.75 * smoothstep(-0.2, 0.3, d))); }`;
const ATMO_FS = `varying vec3 vN; varying vec3 vP; uniform vec3 sun;
void main(){ float f = pow(0.72 - dot(normalize(vN), normalize(vP)), 3.2); float d = 0.35 + 0.65 * clamp(dot(normalize(vN), normalize(sun)) + 0.4, 0.0, 1.0);
  gl_FragColor = vec4(0.35, 0.62, 1.0, 1.0) * clamp(f, 0.0, 1.0) * d * 1.6; }`;

function makeNlcdOverlay(){
  const cv = document.createElement("canvas"); cv.width = 1024; cv.height = 512; const g = cv.getContext("2d");
  const cls = ["#c9635b", "#e3b664", "#4f9a4a", "#2d6e55", "#6fb8d6"]; let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for(let i = 0; i < 520; i++){
    const lon = -125 + rnd() * 60, lat = 25 + rnd() * 24, x = (lon + 180) / 360 * 1024, y = (90 - lat) / 180 * 512;
    g.fillStyle = cls[Math.floor(rnd() * cls.length)]; g.globalAlpha = 0.55;
    g.beginPath(); g.ellipse(x, y, 3 + rnd() * 9, 2 + rnd() * 5, rnd() * 3, 0, 6.3); g.fill();
  }
  const t = new THREE.CanvasTexture(cv); return t;
}

function initEarth3D(){
  if(earth3d || typeof THREE === "undefined") return;
  const host = $("earth-host"); if(!host || !host.clientWidth) return;
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { return; }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.outputEncoding = THREE.sRGBEncoding;
  host.innerHTML = ""; host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, host.clientWidth / host.clientHeight, 0.1, 50);
  camera.position.set(0, 0.55, 6.2); camera.lookAt(0, -0.1, 0);
  scene.add(new THREE.HemisphereLight(0xf5f3ee, 0x1a1d24, 1.0));
  const key = new THREE.DirectionalLight(0xfff1d6, 1.25); key.position.set(4, 5, 5); scene.add(key);
  const rim = new THREE.DirectionalLight(0xd4a24c, 0.7); rim.position.set(-5, -2, -3); scene.add(rim);

  const globeRoot = new THREE.Group(); globeRoot.position.y = 0.18; scene.add(globeRoot);

  const loader = new THREE.TextureLoader();
  const tex = k => { const t = loader.load(TEX[k]); t.anisotropy = 4; return t; };
  const sun = new THREE.Vector3(0.55, 0.45, 0.85);
  const earthMat = new THREE.ShaderMaterial({ vertexShader: EARTH_VS, fragmentShader: EARTH_FS, uniforms: { dayT:{value:tex("day")}, nightT:{value:tex("night")}, specT:{value:tex("spec")}, sun:{value:sun} } });
  const earthMesh = new THREE.Mesh(new THREE.SphereGeometry(1.48, 96, 64), earthMat);
  globeRoot.add(earthMesh);

  const cloudMesh = new THREE.Mesh(new THREE.SphereGeometry(1.5, 72, 48),
    new THREE.ShaderMaterial({ vertexShader: EARTH_VS, fragmentShader: CLOUD_FS, transparent: true, depthWrite: false, uniforms: { cloudT:{value:tex("clouds")}, sun:{value:sun} } }));
  globeRoot.add(cloudMesh);
  const atmo = new THREE.Mesh(new THREE.SphereGeometry(1.62, 48, 36),
    new THREE.ShaderMaterial({ vertexShader: EARTH_VS, fragmentShader: ATMO_FS, transparent: true, blending: THREE.AdditiveBlending, side: THREE.BackSide, depthWrite: false, uniforms: { sun:{value:sun} } }));
  globeRoot.add(atmo);

  // station pins (same gold pins, r=1.52)
  const pinMat = new THREE.MeshBasicMaterial({ color: 0xe3b664 }); const pins = [];
  STATIONS.forEach(s => {
    const pin = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 10), pinMat);
    pin.position.copy(ll2v(s.lat, s.lon, 1.52)); pin.userData = s; earthMesh.add(pin); pins.push(pin);
  });

  // per-mode overlays (children of the globe so they turn with it)
  const modeGroups = { iot: new THREE.Group(), s2: new THREE.Group(), nlcd: new THREE.Group(), conf: new THREE.Group() };
  Object.values(modeGroups).forEach(g => { g.visible = false; earthMesh.add(g); });
  // iot: extra stations + pulse rings
  const iotRings = [];
  const allSt = STATIONS.map(s => [s.lat, s.lon]).concat(MORE_STATIONS);
  allSt.forEach(([la, lo], i) => {
    const p = ll2v(la, lo, 1.5);
    if(i >= STATIONS.length){ const d = new THREE.Mesh(new THREE.SphereGeometry(0.034, 8, 8), new THREE.MeshBasicMaterial({ color: 0xf5e2b0 })); d.position.copy(p.clone().multiplyScalar(1.014)); modeGroups.iot.add(d); }
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.05, 0.065, 28), new THREE.MeshBasicMaterial({ color: 0xe3b664, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
    ring.position.copy(p.clone().multiplyScalar(1.012)); ring.lookAt(p.clone().multiplyScalar(2)); ring.userData.ph = i * 0.7; modeGroups.iot.add(ring); iotRings.push(ring);
  });
  // s2: inclined orbit track, satellite, swath footprint
  const track = new THREE.Group(); track.rotation.z = (98 * Math.PI / 180) - Math.PI / 2; modeGroups.s2.add(track);
  const trk = new THREE.Mesh(new THREE.TorusGeometry(1.86, 0.008, 6, 160), new THREE.MeshBasicMaterial({ color: 0x6fb8d6, transparent: true, opacity: 0.7 })); trk.rotation.x = Math.PI / 2; track.add(trk);
  const sat = new THREE.Group(); const body = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 0.06), new THREE.MeshStandardMaterial({ color: 0xdedede, metalness: .6, roughness: .3 })); sat.add(body);
  [-1, 1].forEach(sx => { const p = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.004, 0.07), new THREE.MeshStandardMaterial({ color: 0x1c3a6a, metalness: .5, roughness: .3 })); p.position.x = sx * 0.13; sat.add(p); });
  track.add(sat);
  const swath = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.4, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0x6fb8d6, transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false }));
  modeGroups.s2.add(swath);
  // nlcd: land-use patch overlay
  const overlay = new THREE.Mesh(new THREE.SphereGeometry(1.492, 64, 48), new THREE.MeshBasicMaterial({ map: makeNlcdOverlay(), transparent: true, depthWrite: false }));
  modeGroups.nlcd.add(overlay);
  // conf: expanding interval bands
  const confRings = [];
  STATIONS.forEach(s => { for(let k = 0; k < 3; k++){
    const p = ll2v(s.lat, s.lon, 1.5); const m = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.112, 40), new THREE.MeshBasicMaterial({ color: 0xc58af9, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
    m.position.copy(p.clone().multiplyScalar(1.01)); m.lookAt(p.clone().multiplyScalar(2)); m.userData.k = k; modeGroups.conf.add(m); confRings.push(m);
  } });

  const cage = new THREE.Mesh(new THREE.IcosahedronGeometry(2.02, 1), new THREE.MeshBasicMaterial({ color: 0xe6e1d6, wireframe: true, transparent: true, opacity: 0.28 }));
  globeRoot.add(cage);
  const orbGroup = new THREE.Group(); globeRoot.add(orbGroup);
  for(let i = 0; i < 8; i++){
    const a = (i / 8) * Math.PI * 2;
    const s = new THREE.Mesh(new THREE.SphereGeometry(i % 2 === 0 ? 0.12 : 0.08, 14, 14), new THREE.MeshStandardMaterial({ color: i % 3 === 0 ? 0xd4a24c : 0xf5f3ee, roughness: 0.25, metalness: 0.3 }));
    s.position.set(Math.cos(a) * 2.1, Math.sin(a * 2) * 0.7, Math.sin(a) * 2.1); orbGroup.add(s);
  }
  const pedRing = new THREE.Mesh(new THREE.CylinderGeometry(1.38, 1.46, 0.14, 48), new THREE.MeshStandardMaterial({ color: 0xebe6da, roughness: 0.35 }));
  pedRing.position.set(0, -1.85, 0); scene.add(pedRing);
  const pedGlow = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 1.18, 0.16, 40), new THREE.MeshBasicMaterial({ color: 0xd4a24c }));
  pedGlow.position.set(0, -1.83, 0); scene.add(pedGlow);

  let dragging = false, prevX = 0, prevY = 0, rotY = -0.9, rotX = 0.25, moved = 0;
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
  const onDown = e => { dragging = true; moved = 0; prevX = e.clientX; prevY = e.clientY; };
  const onMove = e => { if(!dragging) return; moved += Math.abs(e.clientX - prevX) + Math.abs(e.clientY - prevY);
    rotY += (e.clientX - prevX) * 0.009; rotX = Math.max(-0.9, Math.min(0.9, rotX + (e.clientY - prevY) * 0.006)); prevX = e.clientX; prevY = e.clientY; };
  const onUp = e => {
    if(dragging && moved < 5 && e && e.target === renderer.domElement){
      const r = renderer.domElement.getBoundingClientRect();
      mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(mouse, camera);
      const hit = ray.intersectObjects(pins)[0];
      if(hit) heroCaption(`<b>${hit.object.userData.name}</b> · USGS continuous gauge (simulated marker)`, 3500);
    }
    dragging = false;
  };
  const onResize = () => { if(!earth3d) return; const w = host.clientWidth || 320, h = host.clientHeight || 320; camera.aspect = w / h; camera.updateProjectionMatrix(); renderer.setSize(w, h); };
  host.addEventListener("pointerdown", onDown); window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp); window.addEventListener("resize", onResize);

  earth3d = { host, renderer, scene, camera, globeRoot, earthMesh, cloudMesh, cage, orbGroup, modeGroups, iotRings, confRings, sat, swath, track, getDrag: () => dragging, addRotY: d => { rotY += d; }, getRot: () => ({ rotX, rotY }), onDown, onMove, onUp, onResize };
  if(globeMode) setGlobeMode(globeMode);
}

let capTimer = 0;
function heroCaption(html, ms){
  const c = $("hero-caption"); if(!c) return;
  c.innerHTML = html; c.classList.add("show"); clearTimeout(capTimer);
  if(ms) capTimer = setTimeout(() => c.classList.remove("show"), ms);
}
const GLOBE_CAPTIONS = {
  iot: "<b>IoT Buoy Node</b> · rings pulse where gauges report; each station reports on its own irregular clock",
  s2: "<b>Sentinel-2</b> · the satellite sweeps its ~290 km swath along a sun-synchronous orbit; clouds block some passes",
  nlcd: "<b>NLCD</b> · annual land-cover patches around the rivers: developed, farmland, forest, wetland, water",
  conf: "<b>Conformal AI</b> · expanding bands mark the calibrated uncertainty around each station's forecast"
};
function setGlobeMode(mode){
  globeMode = mode;
  document.querySelectorAll(".hero-tag").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.comp === mode)));
  if(earth3d) Object.entries(earth3d.modeGroups).forEach(([k, g]) => g.visible = (k === mode));
  if(mode) heroCaption(GLOBE_CAPTIONS[mode]); else heroCaption("", 1);
  if(!mode){ const c = $("hero-caption"); if(c) c.classList.remove("show"); }
}

function updateEarth3D(now){
  if(!earth3d) return;
  const e = earth3d, t = now / 1000;
  if(!e.getDrag()) e.addRotY(0.0016);
  const { rotX, rotY } = e.getRot();
  e.earthMesh.rotation.set(rotX, rotY, 0); e.cloudMesh.rotation.set(rotX, rotY * 1.04 + t * 0.01, 0);
  e.cage.rotation.y = t * 0.06; e.orbGroup.rotation.y = t * 0.35;
  const m = globeMode;
  if(m === "iot") e.iotRings.forEach(r => { const p = ((t * 0.7 + r.userData.ph) % 1); r.scale.setScalar(1 + p * 4); r.material.opacity = (1 - p) * 0.9; });
  if(m === "s2"){
    const a = t * 0.6; e.sat.position.set(Math.cos(a) * 1.86, 0, Math.sin(a) * 1.86); e.sat.lookAt(0, 0, 0);
    const wp = e.sat.getWorldPosition(new THREE.Vector3()); const lp = e.earthMesh.worldToLocal(wp.clone());
    // cone from satellite to surface (local space of earth mesh)
    const n = lp.clone().normalize(), surf = n.clone().multiplyScalar(1.49), mid = lp.clone().add(surf).multiplyScalar(0.5);
    e.swath.position.copy(mid); e.swath.scale.set(1, lp.distanceTo(surf) / 0.4, 1);
    e.swath.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
    e.swath.material.opacity = 0.18 + 0.1 * Math.sin(t * 3);
  }
  if(m === "nlcd") e.modeGroups.nlcd.children[0].material.opacity = 0.55 + 0.3 * Math.sin(t * 1.6);
  if(m === "conf") e.confRings.forEach(r => { const p = ((t * 0.45 + r.userData.k / 3) % 1); r.scale.setScalar(0.6 + p * 3.2); r.material.opacity = (1 - p) * 0.85; });
  e.cage.material.opacity = m === "conf" ? 0.4 : 0.28;
  e.renderer.render(e.scene, e.camera);
}
