"""Assemble frontend/ fragments into a single self-contained index.html.
Usage: python tools/build_index.py [--out index.html]
Textures are embedded as data-URIs because WebGL cannot load file:// images."""
import base64, json, pathlib, argparse, re

ROOT = pathlib.Path(__file__).resolve().parents[1]
FE = ROOT / "frontend"
JS_ORDER = ["00_core", "01_parts", "02_firmware", "03_earth", "04_explorer", "05_body", "06_dna", "07_hw3d", "08_pages", "09_circuit"]
HTML_ORDER = ["nav", "home", "hw_top", "hw_timeline", "components", "project", "about"]

def data_uri(p):
    return "data:image/jpeg;base64," + base64.b64encode(p.read_bytes()).decode()

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--out", default=str(ROOT / "index.html")); a = ap.parse_args()
    css = (FE / "css/base.css").read_text() + "\n" + (FE / "css/extra.css").read_text()
    body = "\n".join((FE / "html" / f"{n}.html").read_text() for n in HTML_ORDER)
    body = re.sub(r"<!-- =+ PAGE 3: PROJECT EXPLANATION =+ -->\s*$", "", body, flags=re.M) if False else body
    tex = {k: data_uri(FE / "assets" / f"earth_{f}.jpg") for k, f in [("day", "day"), ("night", "night"), ("spec", "spec"), ("clouds", "clouds")]}
    sample = (FE / "assets/sample_results.json").read_text()
    circuit = "data:image/jpeg;base64," + base64.b64encode((FE / "assets/circuit_schematic.jpg").read_bytes()).decode()
    js = "\n".join((FE / "js" / f"{n}.js").read_text() for n in JS_ORDER)
    # core starts with "use strict" -> strip the directive so the data consts below are plain globals either way
    js = js.replace('"use strict";', "", 1)
    html = f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>AquaSense — Multi-Rate Water Quality Forecasting</title>
<style>
{css}
</style>
</head>
<body>
{body}
<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js"></script>
<script>
"use strict";
const TEX = {json.dumps(tex)};
const SAMPLE_RESULTS = {sample};
const CIRCUIT_IMG = {json.dumps(circuit)};
{js}
</script>
</body>
</html>
'''
    pathlib.Path(a.out).write_text(html)
    print("wrote", a.out, round(len(html) / 1024), "KB")

if __name__ == "__main__":
    main()
