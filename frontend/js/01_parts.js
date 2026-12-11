/* ===== Parts, components, data sources, stack: single source of truth for UI text ===== */
const PARTS = [
  { id:"esp32", cat:"Compute", name:"ESP32 DevKit V1", role:"Dual-core MCU that wakes on a timer, samples the ADC and 1-Wire probe, runs the local flatline check and transmits one timestamped JSON event per variable.", pins:"GPIO21 (SDA), GPIO22 (SCL), GPIO4 (1-Wire)", protocol:"Wi-Fi / LoRa + I²C + 1-Wire", rate:"Irregular (~0.5–6 h gap)", failure:"Brownout under prolonged overcast", field:'{site_id, modality:"iot", variable, timestamp, value, quality_flag}', why:"Cheap, has Wi-Fi/BLE built in, deep-sleep current in the µA range, huge Arduino/MicroPython ecosystem." },
  { id:"breadboard", cat:"Wiring", name:"830-pt Breadboard & Bus", role:"Colour-coded jumper harness: 3.3 V red, GND black, analog blue, 1-Wire green, I²C yellow.", pins:"3.3V, GND, A0–A2, SDA/SCL", protocol:"Wired bus", rate:"Continuous", failure:"Loose pin or corrosion", field:"Physical signal routing", why:"Solder-free prototyping; a sealed PCB would replace it in a deployed unit." },
  { id:"turbidity", cat:"Sensor", name:"Optical Turbidity Sensor", role:"IR emitter + phototransistor pair measuring light scattered by suspended sediment, reported in FNU.", pins:"AOUT → ADS1115 A0", protocol:"Analog → I²C ADC", rate:"Per wake", failure:"Biofouling or stuck flatline", field:'variable:"turbidity_fnu"', why:"Turbidity is the forecast target and the variable most tied to storm runoff and pathogen transport." },
  { id:"ds18b20", cat:"Sensor", name:"DS18B20 Temp Probe", role:"Waterproof stainless probe for water temperature, used for thermal compensation of other probes.", pins:"DQ → GPIO4 (4.7 kΩ pull-up)", protocol:"Dallas 1-Wire", rate:"Per wake", failure:"CRC fault / −127 °C sentinel", field:'variable:"water_temp_c"', why:"Factory-calibrated digital sensor with a CRC, so a bad read is detectable rather than silent." },
  { id:"ph", cat:"Sensor", name:"Analog pH Probe + BNC", role:"Glass-bulb electrode with a BNC amplifier board measuring acidity / alkalinity.", pins:"PO → ADS1115 A1", protocol:"Analog → I²C ADC", rate:"Per wake", failure:"Junction drift", field:'variable:"ph"', why:"pH controls metal solubility; it is the early signal for acid-mine and industrial inflows." },
  { id:"tds", cat:"Sensor", name:"TDS / Conductivity Probe", role:"Dual-electrode probe estimating dissolved ionic strength in µS/cm.", pins:"AOUT → ADS1115 A2", protocol:"Analog → I²C ADC", rate:"Per wake", failure:"Electrode scaling", field:'variable:"conductance_us_cm"', why:"Conductance separates salty or agricultural discharge from sediment-driven turbidity." },
  { id:"ads1115", cat:"Compute", name:"ADS1115 16-bit ADC", role:"Precision 4-channel I²C ADC that digitises probe voltages away from the noisy ESP32 radio.", pins:"SDA GPIO21, SCL GPIO22 (0x48)", protocol:"I²C", rate:"860 SPS burst", failure:"Bus lockup", field:"Digitises A0–A2 probes", why:"The ESP32 built-in ADC is nonlinear and noisy; 16 bits with a programmable gain amp fixes both." },
  { id:"solar", cat:"Power", name:"Solar + TP4056 + Li-Ion", role:"5 V PV panel charging an 18650 cell through a TP4056 charger during daylight (06:00–18:00).", pins:"PV → TP4056 → 3.3 V LDO", protocol:"DC power", rate:"Day / night cycle", failure:"Multi-day cloud depletion", field:"battery_pct telemetry", why:"A buoy cannot be plugged in; the battery curve also explains why reports go missing after cloudy days." },
  { id:"antenna", cat:"Comms", name:"LoRa / Wi-Fi Antenna", role:"Uplink antenna that sends event JSON as-is, without any fixed-grid resampling.", pins:"RF SMA feed", protocol:"MQTT / LoRaWAN", rate:"Per wake burst", failure:"Rain fade / submersion", field:"Uplink packet stream", why:"LoRa reaches kilometres on milliwatts; Wi-Fi is the bench fallback." },
  { id:"satellite", cat:"Remote sensing", name:"Sentinel-2 Satellite", role:"Orbital optical pass every ~5 days; the pipeline computes river NDTI from the red and green bands.", pins:"MSI B3 / B4 / B8A + SCL", protocol:"5–16 d revisit", rate:"1 pass / 120 h", failure:"Cloud cover masks the pass", field:'modality:"satellite", quality_flag:"ok|masked"', why:"10 m pixels resolve rivers; free ESA data with a scene-classification layer for cloud masks." }
];

const DATA_ROWS = [
  ["USGS continuous gauges","iot","Turbidity (63680), water temp (00010), conductance (00095), DO (00300), pH (00400)","15 min, with dropouts","≈ 1 h","Water Data API (legacy NWIS fallback)"],
  ["Sentinel-2 L2A (SR Harmonized)","satellite","NDTI = (B4 − B3) / (B4 + B3) on water pixels, SCL cloud mask","5–16 days","≈ 3 days","Google Earth Engine"],
  ["NLCD annual land cover","land_use","Class fractions in the upstream buffer (developed, agriculture, forest, wetland …)","Annual","≈ 18 months","Earth Engine / MRLC"]
];

const SW_STACK = [
  { cat:"Data", name:"dataretrieval (USGS)", role:"Fetches continuous gauge data via the new Water Data API with a legacy fallback, because WaterServices is being retired in 2027.", why:"Official USGS client." },
  { cat:"Data", name:"Google Earth Engine API", role:"Server-side Sentinel-2 and NLCD reductions over each river buffer.", why:"Avoids downloading imagery; needs a Cloud project." },
  { cat:"QC", name:"qc.py: mask, never impute", role:"Causal flatline, spike, sentinel and range checks. Flagged readings are masked, not repaired.", why:"Imputing a fault hides it from the model." },
  { cat:"Model", name:"PyTorch", role:"AquaSenseNet: per-modality encoders, age encoding, staleness gate, cross-attention, quantile head.", why:"Dynamic token sets with masks are easy to express." },
  { cat:"Model", name:"LightGBM, GRU, persistence, seasonal-naive", role:"Baselines trained under the same random-search budget as AquaSense.", why:"A fair comparison is what makes H1–H5 meaningful." },
  { cat:"Uncertainty", name:"Split conformal (CQR)", role:"Calibrates quantiles on a later, purged block in log1p space.", why:"Finite-sample coverage guarantee without distribution assumptions." },
  { cat:"Stats", name:"Block bootstrap", role:"95 % CIs and paired MAE-difference CIs that respect autocorrelation.", why:"I.i.d. bootstrap would make CIs too narrow." },
  { cat:"Frontend", name:"Three.js r128", role:"Realistic Earth, hologram anatomy, DNA helix and the buoy lab, all WebGL.", why:"Single-file, no build step." },
  { cat:"Frontend", name:"Chart.js 4", role:"Benchmark bars, reliability curve, coverage by satellite age.", why:"Small, accessible, CI whiskers via custom plugin." },
  { cat:"Frontend", name:"Vanilla JS + CSS variables", role:"Light and dark themes, no framework.", why:"Opens by double-click, nothing to install." },
  { cat:"Quality", name:"pytest (17 tests)", role:"Leakage test with a planted future observation, QC storm-onset test, conformal coverage and more.", why:"The guard against silently optimistic results." }
];

const REPO_TREE = `<span class="f">aquasense/</span>
├─ <span class="f">config.yaml</span>            <span class="c"># sites, dates, latency, budgets</span>
├─ <span class="f">src/</span>
│  ├─ sites.py · fetch_nwis.py · fetch_s2.py · landuse.py · ee_utils.py
│  ├─ qc.py                 <span class="c"># mask, never impute</span>
│  ├─ events.py             <span class="c"># event tokens, causal, latency-aware</span>
│  ├─ models/ baselines.py · aquasense.py
│  ├─ conformal.py          <span class="c"># split CQR</span>
│  ├─ evaluate.py           <span class="c"># H1–H5, bootstrap, tuning</span>
│  ├─ synthetic.py          <span class="c"># flagged smoke-test data</span>
│  ├─ export_results.py · check_data.py
├─ <span class="f">tests/</span> test_aquasense.py   <span class="c"># 17 tests</span>
├─ <span class="f">notebooks/</span> colab_run.ipynb
├─ <span class="f">samples/</span> results_synthetic_smoketest.json
└─ <span class="f">index.html</span>              <span class="c"># this app</span>`;

const DECISIONS = [
  "<strong>Age is a feature, not a nuisance.</strong> Every token carries the time since it was observed.",
  "<strong>Availability latency.</strong> Satellite tokens are withheld ≈3 days and land use ≈18 months, so training matches deployment.",
  "<strong>Mask, never impute.</strong> A stuck probe becomes a missing value with a reason, not a plausible number.",
  "<strong>Fair comparison.</strong> Same tuning budget for every model; ablations built once and produced by masking.",
  "<strong>Equivalence test for H4.</strong> Coverage is judged against nominal ± 0.05, not by failing to reject.",
  "<strong>Synthetic mode is flagged.</strong> Smoke-test output carries <code class='mono'>synthetic: true</code>; the UI says so."
];

const RUN_CMDS = [
  ["Install", "pip install -r requirements.txt"],
  ["Tests", "python -m pytest tests -q"],
  ["Offline smoke test (synthetic, flagged)", "python -m src.evaluate --config config.yaml --synthetic --fast --out results.json"],
  ["Check real data access", "python -m src.check_data --config config.yaml"],
  ["Real run", "earthengine authenticate && python -m src.evaluate --config config.yaml --out results.json"]
];

/* Explorer content for the four hero tags */
const COMP_INFO = {
  iot: { title:"IoT Buoy Node", short:"A floating sensor station", color:"#e3b664",
    summary:"A solar-powered buoy carrying turbidity, temperature, pH and conductivity probes, an ESP32 and a radio. In the real pipeline the same signal comes from USGS gauges that report every ~15 minutes.",
    facts:[["Measures","Turbidity, water temperature, conductance, DO, pH"],["Clock","~15 min nominal, hours of dropouts"],["Available after","≈ 1 hour"],["Weakness","Sensor faults, flatlines, biofouling"],["Role","The fresh, high-rate signal the forecast is anchored to"]],
    chips:["ESP32","ADS1115","Solar + Li-Ion","LoRa / Wi-Fi","USGS gauge data"],
    caption:"Readings arrive at irregular times. The dashed ring shows a reading that QC masked.", globe:"iot" },
  s2: { title:"Sentinel-2 NDTI", short:"Satellite turbidity index", color:"#6fb8d6",
    summary:"ESA's Sentinel-2 images the river every 5–16 days. NDTI = (Red − Green) / (Red + Green) rises with suspended sediment. A cloud mask (SCL) discards unusable pixels; they are masked, not filled.",
    facts:[["Measures","Surface turbidity proxy over the whole reach"],["Clock","5–16 days, 10 m pixels"],["Available after","≈ 3 days"],["Weakness","Clouds block the view; the data go stale"],["Role","Spatial context the point sensor cannot see"]],
    chips:["B3 green","B4 red","SCL cloud mask","Earth Engine"],
    caption:"Slide the cloud cover: more cloud means fewer usable passes, so the last good image gets older.", globe:"s2" },
  nlcd: { title:"NLCD Context", short:"Land use around the river", color:"#8bc34a",
    summary:"The National Land Cover Database classifies every 30 m pixel in the US once a year. AquaSense takes the class fractions upstream of a gauge, because paved or farmed catchments shed sediment faster than forest.",
    facts:[["Measures","Share of developed, agriculture, forest, wetland …"],["Clock","Annual"],["Available after","≈ 18 months"],["Weakness","Static; expected to add only a small gain (H3)"],["Role","Slow background that sets how the river reacts to storms"]],
    chips:["Developed","Agriculture","Forest","Wetland","Water"],
    caption:"Drag the slider to change the catchment's land use and watch its runoff factor change.", globe:"nlcd" },
  conf: { title:"Conformal AI", short:"Intervals that keep their promise", color:"#c58af9",
    summary:"The network predicts 10 / 50 / 90 % quantiles. Split conformal prediction measures how wrong it was on a later calibration block and widens the interval by exactly that much, so about 80 % of true values land inside, even when inputs are stale.",
    facts:[["Input","Quantile forecasts plus a calibration block"],["Method","Conformalised quantile regression (CQR)"],["Guarantee","Finite-sample marginal coverage"],["Test (H4)","Coverage within ±0.05 of nominal at every staleness level"],["Role","Turns a guess into a calibrated range"]],
    chips:["Pinball loss","CQR","log1p space","Equivalence test"],
    caption:"Raise the nominal level or staleness; the band widens and true values stay inside.", globe:"conf" }
};
