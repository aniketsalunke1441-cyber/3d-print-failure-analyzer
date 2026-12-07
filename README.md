# 3D Print Failure Analyzer

A browser tool that answers one question about a failed 3D print:
**was the defect already in the G-code file, or did it happen on the printer?**

Upload the G-code you printed and type the height of the defect. The app opens that layer and replays the path the nozzle was told to follow:

- **Solid amber lines**: the printer was told to lay plastic here.
- **Dashed blue lines**: the nozzle travels without pushing filament.
- **Red dots**: retractions (filament pulled back before a travel).

Click any line to see the exact G-code instruction behind it, in plain English.

> The app shows what the printer was *instructed* to do. It cannot show what the printer physically did, so it narrows down the cause rather than diagnosing it.

## Features

| Phase | What it does |
|---|---|
| 0. Project + samples | Plain HTML, CSS and JavaScript. No build step, no backend, no accounts. Synthetic pencil-holder samples (normal and with a gap in the front wall at about 10 mm) plus a hand-written test file. |
| 1. G-code parser | `G0/G1` moves, `G2/G3` arcs, `G90/G91`, `M82/M83`, `G92`, `G20/G21`, `G28`, comments, line numbers and checksums. Groups moves into layers by Z (Z-hops do not create fake layers). Keeps the source line for every move. Reads slicer feature labels (`;TYPE:`). |
| 2. Layer viewer | 2D canvas with zoom (wheel, buttons, pinch), pan (drag), layer buttons, slider and arrow keys. Parsing runs in a Web Worker so large files do not freeze the page. |
| 3. Defect height + compare | Type a height in mm to open the layer that contains it, with a note that the measurement is approximate. Compare layers side by side (2 above and 2 below), or overlay two layers: pink shows path that is missing in the current layer, with its length and location (front, back, left, right). |
| 4. Inspect + replay | Click or tap a move to see its line number, raw G-code, explanation, length, speed, filament pushed and slicer label. Step to the previous or next move. Replay the layer move by move. |
| 5. Investigate + report | "Does the file show the gap at this spot?" Yes shows model and slicer checks; No shows the evidence to collect from the real print; Not sure shows ways to find out. Export a Markdown report, a PNG of the layer, or print / save as PDF. |
| 6. Polish | Guided 6-step tour of the pencil-holder example, "What it can show" dialog, responsive layout from 360 px phones to large desktops, keyboard support, works offline from `file://`. |

## Run it

### In VS Code (recommended)

1. Open this folder in VS Code (**File → Open Folder…**).
2. Accept the prompt to install the recommended extensions (Live Server, ESLint, Prettier).
3. Start the app in one of these ways:
   - Right-click `index.html` → **Open with Live Server**, or click **Go Live** in the status bar.
   - Or **Terminal → Run Task… → Serve app**, then open <http://localhost:8080>.
   - Or press **F5** and pick **Open app in Chrome (debug)** to set breakpoints in the app code.
4. Run the tests with **Terminal → Run Task…**:
   - **Install test tools (first time only)**
   - **Run parser unit tests** (also the default test task)
   - **Run browser (UI) tests**
   - **Run all tests and write TEST_REPORT.md**

### From a terminal

```bash
npm start                 # serves the app at http://localhost:8080 (needs only Node.js 18+)
npm test                  # parser unit tests (no install needed)
npm install               # first time only, for the browser tests
npx playwright install chromium
npm run test:ui           # browser tests at desktop, tablet and phone sizes
npm run test:all          # everything, and writes TEST_REPORT.md
```

You can also double-click `index.html`. It works from disk too; parsing then runs on the main page because browsers block Web Workers for `file://` pages.

## Deploy free on GitHub Pages

1. Create a GitHub repository and push this folder to it.
2. In the repository, open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, branch `main`, folder `/ (root)`, and save.
4. After a minute the app is live at `https://<your-username>.github.io/<repo-name>/`.

## Demo without a printer

Use the **Take the tour** button, or:

1. Click **Pencil holder with a gap**. The app opens layer 50 (Z 10.00 mm). The front of the ring (bottom of the screen) has no solid line, only a dashed travel across it.
2. Choose **Overlay** and **Compare with: 5 layers below**. About 41 mm of wall from layer 45 is shown in pink as missing, at the front of the part. This is Case A: the gap is in the instructions, so check the model and slicer.
3. Load **Normal pencil holder** and do the same. The overlay says the path matches. If a real print from this file had a gap, the cause happened on the printer (Case B), and you would need photos, measurements and a reprint to find it.

To use real slicer files instead: download a free pencil-holder model, slice it in PrusaSlicer or Cura, then cut a slot into the front wall at 10 mm in the slicer and slice it again.

## Project structure

```
index.html                 the whole interface
css/styles.css             layout, responsive rules, print styles
js/gcode-parser.js         G-code → layers of segments (works in browser, worker and Node)
js/parser-worker.js        runs the parser off the main thread
js/viewer.js               canvas drawing, zoom, pan, hit testing
js/compare.js              finds path that differs between two layers
js/guide.js                checklists and report builders
js/sample-generator.js     synthetic pencil-holder G-code
js/app.js                  wires everything together
samples/                   test-squares.gcode, pencil-holder-normal.gcode, pencil-holder-gap.gcode
tests/parser.test.js       16 unit tests (node:test)
tests/ui.test.js           53 browser tests (Playwright)
tools/                     dev server, sample generator, test runner + report writer
.vscode/                   recommended extensions, tasks, launch configs
TEST_REPORT.md             latest test results
```

## Limits

- Shows planned paths, not what happened. Clogs, under-extrusion, filament snags, layer shifts and cooling problems never appear in G-code.
- The sample pencil holders are synthetic G-code, not output from a real slicer.
- 2D layer view only; there is no 3D view yet.
- Firmware features such as pressure advance are not simulated.

## 30-second pitch

"When a 3D print has a defect, the first question is whether the file caused it or the printer did. I built a web app that reads the printer's instruction file. You enter the defect's height and it replays the planned nozzle path for that layer, showing where plastic was meant to go and where the nozzle only travelled. You can click any line to see its instruction, and overlay nearby layers to highlight missing path. If the gap is in the plan, the problem is in the model or slicer settings. If the plan is solid, it rules those out and points you to physical causes. It doesn't watch the real print, so it narrows down the cause rather than diagnosing it, and it runs free in the browser."
