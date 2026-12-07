# Test report: 3D Print Failure Analyzer

- Date: 2026-12-07 11:00 UTC
- Node.js v22.23.5; browser tests in headless Chromium via Playwright
- Command: `npm run test:all`

## Summary

| Suite | Passed | Failed | Total |
|---|---:|---:|---:|
| Parser unit tests (`tests/parser.test.js`) | 16 | 0 | 16 |
| Browser tests (`tests/ui.test.js`) | 53 | 0 | 53 |
| **All** | **69** | **0** | **69** |

**Result: all tests passed.**

## Parser unit tests

| # | Test | Result | Time |
|---:|---|---|---:|
| 1 | hand-written test file: three layers at the right heights | Pass | 3 ms |
| 2 | z-hop travel does not create an extra layer | Pass | 0 ms |
| 3 | extrusions and travels are classified and keep their source line | Pass | 0 ms |
| 4 | retraction is recorded and absolute E after a retraction is handled | Pass | 0 ms |
| 5 | G92 E0 reset and relative G91 moves | Pass | 1 ms |
| 6 | G2 arc is split into chords that end at the requested point | Pass | 0 ms |
| 7 | comments, line numbers, checksums and parentheses are ignored safely | Pass | 0 ms |
| 8 | M82 vs M83 extrusion modes | Pass | 0 ms |
| 9 | inch units (G20) are converted to millimetres | Pass | 0 ms |
| 10 | file with no extrusion warns instead of crashing | Pass | 0 ms |
| 11 | findLayerForHeight returns the layer that contains the height | Pass | 0 ms |
| 12 | explainSegment gives plain English for both move types | Pass | 0 ms |
| 13 | slicer feature labels (;TYPE:) are attached to segments | Pass | 233 ms |
| 14 | pencil holder samples: 300 layers, gap only in the broken file near 10 mm | Pass | 243 ms |
| 15 | samples on disk match the generator (regenerate with tools/generate-samples.js) | Pass | 171 ms |
| 16 | progress callback reaches 100% | Pass | 128 ms |

## Browser tests


### Phase 0 · Setup

| Test | Result | Notes |
|---|---|---|
| Welcome screen loads without errors | Pass |  |
| Hero replay animates the sample layer | Pass | amber pixels 2848 then 4852 |

### Phase 1 · Parser

| Test | Result | Notes |
|---|---|---|
| Upload the hand-written test file through the file picker | Pass | layers: 3 |
| Gap sample is parsed in a Web Worker (page stays responsive) | Pass | 300 layers, worker=true |

### Phase 2 · Viewer

| Test | Result | Notes |
|---|---|---|
| Solid extrusion and dashed travel lines are drawn | Pass | amber px 28644, travel px 77 |
| Turning off travel moves hides the dashed lines | Pass |  |
| Layer buttons, slider, number box and arrow keys change layer | Pass |  |
| Zoom buttons, mouse wheel, drag-to-pan and fit | Pass |  |

### Phase 3 · Defect height

| Test | Result | Notes |
|---|---|---|
| Entering 10 mm opens layer 50 and explains it is approximate | Pass | Opened layer 50 (Z 10.00 mm), which covers 9.80–10.00 mm. Hand measurements and first-layer squish make this approximate, so also check layers 48–52. |
| Heights above the print open the top layer with a clear message | Pass |  |

### Phase 3 · Compare

| Test | Result | Notes |
|---|---|---|
| Overlay on the gap file finds missing wall at the front | Pass | 41.2 mm of path from layer 45 is missing in this layer, at the front of the part. |
| Side by side shows layers 48 to 52 and opens one on click | Pass | Layer 48 · Z 9.60 \| Layer 49 · Z 9.80 \| Layer 50 · Z 10.00 \| Layer 51 · Z 10.20 \| Layer 52 · Z 10.40 |

### Phase 4 · Inspect

| Test | Result | Notes |
|---|---|---|
| Clicking a line shows its G-code line and a plain-English explanation | Pass | line 20029: G1 X127.501 Y85.912 E0.05833 |
| Previous / next move buttons walk through the layer in order | Pass |  |
| The travel move across the gap is identified as "no plastic" | Pass | Travel move: go from X102.29 Y81.24 to X103.81 Y80.88 at 150 mm/s without pushing filament. No plastic is meant to be laid here, though a little can ooze or string. |

### Phase 4 · Replay

| Test | Result | Notes |
|---|---|---|
| Replay plays the layer move by move and can be paused | Pass | reached move 23 of 363 after 0.6 s |

### Phase 5 · Investigate

| Test | Result | Notes |
|---|---|---|
| "Yes" shows the model/slicer checklist with careful wording | Pass |  |
| "No" shows the physical-evidence checklist | Pass |  |

### Phase 5 · Report

| Test | Result | Notes |
|---|---|---|
| Markdown report downloads with layer, answer, checklist and notes | Pass | pencil-holder-gap-report.md, 1873 chars |
| Layer image downloads as a PNG | Pass | pencil-holder-gap-layer-50.png, 59 KB |
| Print / save as PDF builds a printable report | Pass | PDF 109 KB |

### Phase 5 · Compare

| Test | Result | Notes |
|---|---|---|
| Normal file: overlay reports a continuous wall at 10 mm | Pass | The planned path matches layer 45. Nothing is missing here compared with that layer. |

### Phase 6 · Polish

| Test | Result | Notes |
|---|---|---|
| "What it can show" dialog states the limits clearly | Pass |  |
| Guided tour runs through all 6 steps | Pass | A pencil holder with a gap → The planned path for that layer → Compare with a healthy layer → See the instruction behind a move → Decide what to check next → Now the normal file |

### Phase 6 · Robustness

| Test | Result | Notes |
|---|---|---|
| A file with no printing moves shows a clear error | Pass | No printing moves were found in empty.gcode. Check that it is a sliced G-code file. |
| No JavaScript errors during the desktop session | Pass |  |

### Performance

| Test | Result | Notes |
|---|---|---|
| A 30 MB file parses in the background while the page keeps drawing | Pass | 30.1 MB, 600 layers in 2.9 s; 101 frames drawn during load, longest frame 1183 ms |

### Offline

| Test | Result | Notes |
|---|---|---|
| Opening index.html directly from disk works (falls back from the Web Worker) | Pass | layers 300, opened layer 50 |

### Responsive · Phone (390×844)

| Test | Result | Notes |
|---|---|---|
| Welcome screen fits the width; upload and samples are reachable | Pass |  |
| Workspace fits the width and the layer canvas is large enough | Pass | canvas 370×523 |
| Tapping a line shows the instruction card over the canvas | Pass | G1 X129.923 Y87.873 E0.05833 |
| Side-by-side and overlay modes fit on screen | Pass |  |
| Tour card stays inside the screen | Pass |  |
| No JavaScript errors | Pass |  |

### Responsive · Small phone (360×640)

| Test | Result | Notes |
|---|---|---|
| Welcome screen fits the width; upload and samples are reachable | Pass |  |
| Workspace fits the width and the layer canvas is large enough | Pass | canvas 340×397 |
| Tapping a line shows the instruction card over the canvas | Pass | G1 X129.923 Y87.873 E0.05833 |
| Side-by-side and overlay modes fit on screen | Pass |  |
| Tour card stays inside the screen | Pass |  |
| No JavaScript errors | Pass |  |

### Responsive · Tablet (768×1024)

| Test | Result | Notes |
|---|---|---|
| Welcome screen fits the width; upload and samples are reachable | Pass |  |
| Workspace fits the width and the layer canvas is large enough | Pass | canvas 748×635 |
| Tapping a line shows the instruction card over the canvas | Pass | G1 X129.923 Y87.873 E0.05833 |
| Side-by-side and overlay modes fit on screen | Pass |  |
| Tour card stays inside the screen | Pass |  |
| No JavaScript errors | Pass |  |

### Responsive · Laptop (1280×720)

| Test | Result | Notes |
|---|---|---|
| Welcome screen fits the width; upload and samples are reachable | Pass |  |
| Workspace fits the width and the layer canvas is large enough | Pass | canvas 626×561 |
| No JavaScript errors | Pass |  |

### Responsive · Large desktop (1920×1080)

| Test | Result | Notes |
|---|---|---|
| Welcome screen fits the width; upload and samples are reachable | Pass |  |
| Workspace fits the width and the layer canvas is large enough | Pass | canvas 1266×941 |
| No JavaScript errors | Pass |  |

### Accessibility

| Test | Result | Notes |
|---|---|---|
| Keyboard: tab order reaches upload, samples and workspace controls; focus is visible | Pass | tab stops: skip-link, brand-home, btn-tour, btn-about, dropzone, gap, normal, squares |

## Screenshots

- [desktop-about.png](test-report/screenshots/desktop-about.png)
- [desktop-inspect-travel.png](test-report/screenshots/desktop-inspect-travel.png)
- [desktop-inspect.png](test-report/screenshots/desktop-inspect.png)
- [desktop-investigate.png](test-report/screenshots/desktop-investigate.png)
- [desktop-layer-50-gap.png](test-report/screenshots/desktop-layer-50-gap.png)
- [desktop-overlay-gap.png](test-report/screenshots/desktop-overlay-gap.png)
- [desktop-overlay-normal.png](test-report/screenshots/desktop-overlay-normal.png)
- [desktop-side-by-side.png](test-report/screenshots/desktop-side-by-side.png)
- [desktop-tour-step3.png](test-report/screenshots/desktop-tour-step3.png)
- [desktop-welcome.png](test-report/screenshots/desktop-welcome.png)
- [laptop-1280-welcome.png](test-report/screenshots/laptop-1280-welcome.png)
- [laptop-1280-workspace.png](test-report/screenshots/laptop-1280-workspace.png)
- [large-1920-welcome.png](test-report/screenshots/large-1920-welcome.png)
- [large-1920-workspace.png](test-report/screenshots/large-1920-workspace.png)
- [phone-390-overlay.png](test-report/screenshots/phone-390-overlay.png)
- [phone-390-side.png](test-report/screenshots/phone-390-side.png)
- [phone-390-tap.png](test-report/screenshots/phone-390-tap.png)
- [phone-390-welcome.png](test-report/screenshots/phone-390-welcome.png)
- [phone-390-workspace.png](test-report/screenshots/phone-390-workspace.png)
- [small-360-overlay.png](test-report/screenshots/small-360-overlay.png)
- [small-360-side.png](test-report/screenshots/small-360-side.png)
- [small-360-tap.png](test-report/screenshots/small-360-tap.png)
- [small-360-welcome.png](test-report/screenshots/small-360-welcome.png)
- [small-360-workspace.png](test-report/screenshots/small-360-workspace.png)
- [tablet-768-overlay.png](test-report/screenshots/tablet-768-overlay.png)
- [tablet-768-side.png](test-report/screenshots/tablet-768-side.png)
- [tablet-768-tap.png](test-report/screenshots/tablet-768-tap.png)
- [tablet-768-welcome.png](test-report/screenshots/tablet-768-welcome.png)
- [tablet-768-workspace.png](test-report/screenshots/tablet-768-workspace.png)

Sample outputs created during the run: [report (.md)](test-report/sample-report.md), [layer image](test-report/sample-layer-image.png), [printed report (PDF)](test-report/sample-report.pdf).

## What the tests do not cover

- Real slicer files. The pencil holders are synthetic G-code generated by `js/sample-generator.js`; the parser handles the commands used by Cura, PrusaSlicer and OrcaSlicer, but it has not been run against every slicer's output.
- Browsers other than Chromium. The app uses standard APIs (Canvas 2D, Web Workers, `<dialog>`), but Firefox and Safari were not tested automatically.
- Very large files: a 30 MB file parses in about 3 s in the background, but the page pauses for about 1 s while the finished result is handed back from the worker. Files over 300 MB are refused.
- Real touch hardware. Taps are emulated; pinch zoom is implemented but not covered by an automated test.
