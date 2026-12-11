const FW_CPP = ['#include <Wire.h>','#include <Adafruit_ADS1X15.h>','#include <OneWire.h>','#include <DallasTemperature.h>','Adafruit_ADS1115 ads; OneWire ow(4); DallasTemperature ds(&ow);','float lastTurb = -1; int flatCount = 0;','void loop() {','  ds.requestTemperatures(); float temp = ds.getTempCByIndex(0);','  float turb = adcToFNU(ads.readADC_SingleEnded(0)); // A0: Turbidity','  float ph   = adcToPH(ads.readADC_SingleEnded(1));  // A1: pH BNC','  float ec   = adcToEC(ads.readADC_SingleEnded(2));  // A2: TDS/EC','  flatCount = (fabs(turb - lastTurb) < 0.02) ? flatCount + 1 : 0;','  const char* qc = (flatCount >= 4) ? "masked" : "ok"; // Never impute','  sendJSON("SIM-01", "iot", "turbidity_fnu", nowISO(), turb, qc);','  lastTurb = turb;','  esp_deep_sleep(nextPoissonGapUs());','}'];
const FW_PY = ['import time, json, math','from machine import Pin, I2C','import ads1x15, onewire, ds18x20','i2c = I2C(0, scl=Pin(22), sda=Pin(21))','adc = ads1x15.ADS1115(i2c, 0x48); ds = ds18x20.DS18X20(onewire.OneWire(Pin(4)))','last_turb, flat_count = None, 0','while True:','    temp = read_ds18b20(ds)                     # GPIO4 1-Wire','    turb = adc_to_fnu(adc.read(0))              # A0: Turbidity','    ph   = adc_to_ph(adc.read(1))               # A1: pH BNC','    ec   = adc_to_ec(adc.read(2))               # A2: TDS/EC','    flat_count = flat_count + 1 if last_turb and abs(turb - last_turb) < 0.02 else 0','    qc = "masked" if flat_count >= 4 else "ok"  # Never impute','    uplink_json({"site_id":"SIM-01","modality":"iot","variable":"turbidity_fnu","value":turb,"quality_flag":qc})','    last_turb = turb','    deepsleep_ms(next_poisson_ms())'];

function renderFirmware(){
  const lines = Sim.fwLang === "cpp" ? FW_CPP : FW_PY;
  $("fw-box").innerHTML = lines.map((l, i) => `<code class="fw-line${i === Sim.fwLine ? " active" : ""}">${String(i + 1).padStart(2, " ")} | ${l.replace(/</g,"&lt;")}</code>`).join("");
}
$("fw-cpp").onclick = () => { Sim.fwLang = "cpp"; $("fw-cpp").classList.add("on"); $("fw-py").classList.remove("on"); renderFirmware(); };
$("fw-py").onclick = () => { Sim.fwLang = "py"; $("fw-py").classList.add("on"); $("fw-cpp").classList.remove("on"); renderFirmware(); };
renderFirmware();

let selectedPartId = "esp32";
function selectPart(id){
  const p = PARTS.find(x => x.id === id) || PARTS[0]; selectedPartId = p.id;
  $("part-title").textContent = p.name; $("part-role").textContent = p.role;
  $("part-specs").innerHTML = [["Pins / Bus", p.pins], ["Protocol", p.protocol], ["Sampling rate", p.rate], ["Typical failure", p.failure], ["AquaSense field", `<code class="mono">${p.field}</code>`]].map(r => `<tr><th>${r[0]}</th><td>${r[1]}</td></tr>`).join("");
  $("hw-parts-list").querySelectorAll(".part-btn").forEach(b => b.classList.toggle("on", b.dataset.part === p.id));
}
$("hw-parts-list").innerHTML = PARTS.map(p => `<button class="part-btn" type="button" data-part="${p.id}">${p.name}</button>`).join("");
$("hw-parts-list").querySelectorAll(".part-btn").forEach(b => b.onclick = () => selectPart(b.dataset.part));
selectPart("esp32");

