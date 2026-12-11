# AquaSense

Multi-rate water-quality forecasting: USGS gauges (15 min) + Sentinel-2 NDTI (5–16 d, cloud-gapped) + NLCD land use (annual), fused as event tokens that keep their exact age, with split-conformal 24 h intervals.

## Run
```
pip install -r requirements.txt
python -m pytest tests -q                                   # 17 tests incl. leakage
python -m src.evaluate --config config.yaml --synthetic --fast --out results.json   # offline smoke test (flagged synthetic)
earthengine authenticate
python -m src.check_data --config config.yaml               # verify USGS + Earth Engine access
python -m src.evaluate --config config.yaml --out results.json   # real run (or notebooks/colab_run.ipynb)
```
Load `results.json` on the Project page of `index.html`.

## Frontend
`index.html` is self-contained (Three.js and Chart.js load from CDN; Earth textures are embedded). Sources live in `frontend/`; rebuild with `python tools/build_index.py`.

## Honesty notes
- Synthetic output carries `synthetic: true` and the UI shows a banner; it is not a scientific result.
- Live USGS Water Data API / Earth Engine paths could not be exercised in the build environment.
- Browser readings, anatomy and DNA visuals are simulations / educational illustrations.
