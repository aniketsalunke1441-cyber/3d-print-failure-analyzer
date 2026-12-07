#!/usr/bin/env node
/*
 * End-to-end browser tests for 3D Print Failure Analyzer.
 * Starts a small static server, drives the app in headless Chrome/Chromium
 * with Playwright, saves screenshots and writes test-report/ui-results.json.
 *
 * Usage:  npm run test:ui        (or: node tests/ui.test.js)
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

function loadPlaywright() {
  const tries = ['playwright', '/opt/node22/lib/node_modules/playwright'];
  for (const t of tries) { try { return require(t); } catch (e) { /* next */ } }
  console.error('Playwright is not installed. Run: npm install  (then: npx playwright install chromium)');
  process.exit(2);
}
const { chromium } = loadPlaywright();

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'test-report');
const SHOTS = path.join(OUT, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.gcode': 'text/plain', '.png': 'image/png', '.json': 'application/json', '.md': 'text/markdown' };
function startServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const u = decodeURIComponent(req.url.split('?')[0]);
      let f = path.join(ROOT, u === '/' ? 'index.html' : u);
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

async function launch() {
  const candidates = [
    { channel: 'chrome' },
    { executablePath: '/usr/bin/google-chrome' },
    {}
  ];
  for (const c of candidates) {
    try { return await chromium.launch(Object.assign({ args: ['--no-sandbox'] }, c)); } catch (e) { /* next */ }
  }
  throw new Error('No Chromium browser found. Run: npx playwright install chromium');
}

const results = [];
let BASE = '';
let browser;

async function newPage(viewport, opts) {
  const ctx = await browser.newContext(Object.assign({ viewport, acceptDownloads: true }, opts || {}));
  const page = await ctx.newPage();
  page._errors = [];
  page.on('pageerror', (e) => page._errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/fonts\.(googleapis|gstatic)/.test(m.text()) && !/ERR_(NAME|INTERNET|CONNECTION|TUNNEL|PROXY)/.test(m.text())) page._errors.push('console: ' + m.text());
  });
  return page;
}

function assert(cond, msg) { if (!cond) throw new Error(msg); }

async function test(group, name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ group, name, status: 'pass', ms: Date.now() - t0, detail: detail || '' });
    console.log('  ✓ ' + group + ' :: ' + name + (detail ? '  (' + detail + ')' : ''));
  } catch (e) {
    results.push({ group, name, status: 'fail', ms: Date.now() - t0, detail: String(e && e.message || e) });
    console.log('  ✗ ' + group + ' :: ' + name + '\n      ' + (e && e.message || e));
  }
}

async function loadSample(page, kind) {
  await page.click(`[data-sample="${kind}"]`);
  await page.waitForSelector('#workspace:not([hidden])', { timeout: 20000 });
  await page.waitForTimeout(200);
}

// Count pixels close to a colour in the main canvas.
async function colourCount(page, rgb, tol, sel) {
  return page.evaluate(([rgb, tol, sel]) => {
    const c = document.querySelector(sel || '#main-canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - rgb[0]) <= tol && Math.abs(d[i + 1] - rgb[1]) <= tol && Math.abs(d[i + 2] - rgb[2]) <= tol) n++;
    }
    return n;
  }, [rgb, tol, sel]);
}
const AMBER = [255, 176, 0];
const TRAVEL = [143, 184, 222];
const PINK = [255, 77, 141];

async function noHorizontalOverflow(page) {
  const w = page.viewportSize().width;
  return page.evaluate((w) => window.innerWidth <= w + 1 && document.documentElement.scrollWidth <= w + 1, w);
}

async function main() {
  const srv = await startServer();
  BASE = 'http://127.0.0.1:' + srv.address().port + '/index.html';
  browser = await launch();
  console.log('Browser: ' + browser.version());
  const DESK = { width: 1440, height: 900 };

  // ------------------------------------------------------------------ desktop
  let page = await newPage(DESK);
  await page.goto(BASE);
  await page.waitForTimeout(800);

  await test('Phase 0 · Setup', 'Welcome screen loads without errors', async () => {
    assert(await page.isVisible('#welcome'), 'welcome visible');
    assert(await page.isHidden('#workspace'), 'workspace hidden');
    const h1 = await page.textContent('h1');
    assert(/gap in the file/.test(h1), 'headline');
    assert(page._errors.length === 0, page._errors.join('; '));
    await page.screenshot({ path: path.join(SHOTS, 'desktop-welcome.png') });
  });

  await test('Phase 0 · Setup', 'Hero replay animates the sample layer', async () => {
    const a = await colourCount(page, AMBER, 30, '#hero-canvas');
    await page.waitForTimeout(700);
    const b = await colourCount(page, AMBER, 30, '#hero-canvas');
    assert(a > 0 || b > 0, 'hero draws plastic path');
    return 'amber pixels ' + a + ' then ' + b;
  });

  await test('Phase 1 · Parser', 'Upload the hand-written test file through the file picker', async () => {
    await page.setInputFiles('#file-input', path.join(ROOT, 'samples', 'test-squares.gcode'));
    await page.waitForSelector('#workspace:not([hidden])', { timeout: 10000 });
    const total = await page.textContent('#layer-total');
    assert(total.trim() === 'of 3', 'expected 3 layers, got ' + total);
    const name = await page.textContent('#file-name');
    assert(name === 'test-squares.gcode', name);
    return 'layers: 3';
  });

  await test('Phase 1 · Parser', 'Gap sample is parsed in a Web Worker (page stays responsive)', async () => {
    await page.click('#brand-home');
    await loadSample(page, 'gap');
    const s = await page.evaluate(() => ({ w: window.__analyzer.state.usedWorker, n: window.__analyzer.state.data.layers.length }));
    assert(s.w === true, 'worker used');
    assert(s.n === 300, 'layers ' + s.n);
    return '300 layers, worker=' + s.w;
  });

  await test('Phase 2 · Viewer', 'Solid extrusion and dashed travel lines are drawn', async () => {
    await page.evaluate(() => window.__analyzer.setLayer(49));
    await page.waitForTimeout(100);
    const amber = await colourCount(page, AMBER, 20);
    const travel = await colourCount(page, TRAVEL, 20);
    assert(amber > 5000, 'amber pixels ' + amber);
    assert(travel > 20, 'travel pixels ' + travel);
    const dashed = await page.evaluate(() => {
      // check that travel lines are stroked with a dash pattern
      const v = window.__analyzer.viewer; const ctx = v.ctx; const orig = ctx.setLineDash.bind(ctx); const seen = [];
      ctx.setLineDash = (a) => { seen.push(a.slice()); return orig(a); };
      v.render(); ctx.setLineDash = orig;
      return seen.some((a) => a.length === 2 && a[0] > 0);
    });
    assert(dashed, 'travel uses dashed lines');
    await page.screenshot({ path: path.join(SHOTS, 'desktop-layer-50-gap.png') });
    return 'amber px ' + amber + ', travel px ' + travel;
  });

  await test('Phase 2 · Viewer', 'Turning off travel moves hides the dashed lines', async () => {
    await page.uncheck('#opt-travel');
    const t = await colourCount(page, TRAVEL, 20);
    await page.check('#opt-travel');
    const t2 = await colourCount(page, TRAVEL, 20);
    assert(t === 0 && t2 > 0, 'off ' + t + ', on ' + t2);
  });

  await test('Phase 2 · Viewer', 'Layer buttons, slider, number box and arrow keys change layer', async () => {
    const L = () => page.evaluate(() => window.__analyzer.state.layerIndex);
    await page.evaluate(() => window.__analyzer.setLayer(10));
    await page.click('#layer-next'); assert(await L() === 11, 'next');
    await page.click('#layer-prev'); assert(await L() === 10, 'prev');
    await page.focus('#main-canvas');
    await page.keyboard.press('ArrowRight'); assert(await L() === 11, 'arrow right');
    await page.keyboard.press('ArrowLeft'); assert(await L() === 10, 'arrow left');
    await page.fill('#layer-input', '120'); await page.press('#layer-input', 'Enter');
    await page.$eval('#layer-input', (e) => e.dispatchEvent(new Event('change')));
    assert(await L() === 119, 'number box');
    await page.$eval('#layer-slider', (e) => { e.value = '200'; e.dispatchEvent(new Event('input')); });
    assert(await L() === 200, 'slider');
    const title = await page.textContent('#stage-title');
    assert(/Layer 201 of 300/.test(title), title);
  });

  await test('Phase 2 · Viewer', 'Zoom buttons, mouse wheel, drag-to-pan and fit', async () => {
    const sc = () => page.evaluate(() => { const v = window.__analyzer.viewer; return { s: v.scale, ox: v.ox }; });
    const s0 = await sc();
    await page.click('#zoom-in'); const s1 = await sc(); assert(s1.s > s0.s * 1.3, 'zoom in');
    await page.click('#zoom-out'); const s2 = await sc(); assert(Math.abs(s2.s - s0.s) < 1e-6, 'zoom out');
    const box = await page.locator('#main-canvas').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -300); await page.waitForTimeout(50);
    const s3 = await sc(); assert(s3.s > s0.s, 'wheel zoom');
    await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 10, { steps: 5 }); await page.mouse.up();
    const s4 = await sc(); assert(Math.abs(s4.ox - s3.ox - 80) < 2, 'pan by 80px, got ' + (s4.ox - s3.ox));
    await page.click('#zoom-fit'); const s5 = await sc(); assert(Math.abs(s5.s - s0.s) < 1e-6, 'fit');
  });

  await test('Phase 3 · Defect height', 'Entering 10 mm opens layer 50 and explains it is approximate', async () => {
    await page.fill('#defect-height', '10');
    await page.click('#height-form button[type=submit]');
    const idx = await page.evaluate(() => window.__analyzer.state.layerIndex);
    const msg = await page.textContent('#height-result');
    assert(idx === 49, 'layer index ' + idx);
    assert(/Opened layer 50/.test(msg) && /approximate/.test(msg) && /48–52/.test(msg), msg);
    return msg;
  });

  await test('Phase 3 · Defect height', 'Heights above the print open the top layer with a clear message', async () => {
    await page.fill('#defect-height', '95');
    await page.click('#height-form button[type=submit]');
    const msg = await page.textContent('#height-result');
    const idx = await page.evaluate(() => window.__analyzer.state.layerIndex);
    assert(idx === 299 && /only 60.00 mm tall/.test(msg), msg);
  });

  await test('Phase 3 · Compare', 'Overlay on the gap file finds missing wall at the front', async () => {
    await page.fill('#defect-height', '10'); await page.click('#height-form button[type=submit]');
    await page.click('[data-mode="overlay"]');
    await page.selectOption('#ref-select', '-5');
    const banner = await page.textContent('#diff-banner');
    const d = await page.evaluate(() => window.__analyzer.state.diff.missingLength);
    const pink = await colourCount(page, PINK, 25);
    assert(d > 30 && d < 60, 'missing length ' + d);
    assert(/front of the part/.test(banner), banner);
    assert(pink > 100, 'pink pixels ' + pink);
    await page.screenshot({ path: path.join(SHOTS, 'desktop-overlay-gap.png') });
    return banner;
  });

  await test('Phase 3 · Compare', 'Side by side shows layers 48 to 52 and opens one on click', async () => {
    await page.click('[data-mode="side"]');
    await page.waitForTimeout(150);
    const labels = await page.$$eval('#side-grid .mini-label', (e) => e.map((x) => x.textContent));
    assert(labels.length === 5, 'five cells');
    assert(/Layer 48/.test(labels[0]) && /Layer 52/.test(labels[4]), labels.join(' | '));
    const drawn = await page.$$eval('#side-grid canvas', (cs) => cs.map((c) => {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] > 140 && d[i + 1] < 210 && d[i + 2] < 60) n++;
      return n;
    }));
    assert(drawn.every((n) => n > 50), 'each mini drawn: ' + drawn.join(','));
    await page.screenshot({ path: path.join(SHOTS, 'desktop-side-by-side.png') });
    await page.click('#side-grid .mini >> nth=3');
    const idx = await page.evaluate(() => window.__analyzer.state.layerIndex);
    const mode = await page.evaluate(() => window.__analyzer.state.mode);
    assert(idx === 50 && mode === 'single', 'opened layer ' + (idx + 1) + ' in ' + mode);
    return labels.join(' | ');
  });

  await test('Phase 4 · Inspect', 'Clicking a line shows its G-code line and a plain-English explanation', async () => {
    await page.evaluate(() => window.__analyzer.setLayer(49));
    const target = await page.evaluate(() => {
      const v = window.__analyzer.viewer; const segs = v.layer.segments;
      const s = segs.find((x) => x.type === 'extrude' && x.feature === 'WALL-OUTER' && x.x1 > 125);
      const p = v.toScreen((s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2);
      return { p, line: s.line, wx: (s.x1 + s.x2) / 2, wy: (s.y1 + s.y2) / 2 };
    });
    const box = await page.locator('#main-canvas').boundingBox();
    await page.mouse.click(box.x + target.p[0], box.y + target.p[1]);
    const sel = await page.evaluate(() => window.__analyzer.state.selected);
    assert(sel, 'a move was selected');
    const dist = Math.hypot((sel.x1 + sel.x2) / 2 - target.wx, (sel.y1 + sel.y2) / 2 - target.wy);
    assert(dist < 1.5, 'selected move is next to the click (' + dist.toFixed(2) + ' mm)');
    const raw = await page.textContent('#move-raw');
    const line = await page.textContent('#move-line');
    const explain = await page.textContent('#move-explain');
    assert(raw === sel.raw && Number(line) === sel.line, 'panel matches selection');
    assert(/^G1 X/.test(raw), raw);
    assert(/^Print move/.test(explain), explain);
    await page.screenshot({ path: path.join(SHOTS, 'desktop-inspect.png') });
    return 'line ' + line + ': ' + raw;
  });

  await test('Phase 4 · Inspect', 'Previous / next move buttons walk through the layer in order', async () => {
    const l0 = Number(await page.textContent('#move-line'));
    await page.click('#move-next');
    const l1 = Number(await page.textContent('#move-line'));
    await page.click('#move-prev');
    const l2 = Number(await page.textContent('#move-line'));
    assert(l1 > l0 && l2 === l0, l0 + ' -> ' + l1 + ' -> ' + l2);
  });

  await test('Phase 4 · Inspect', 'The travel move across the gap is identified as "no plastic"', async () => {
    const target = await page.evaluate(() => {
      const v = window.__analyzer.viewer;
      const s = v.layer.segments.find((x) => x.type === 'travel' && x.y1 < 82 && x.y2 < 82 && x.length < 3);
      v.zoomAt(4, ...v.toScreen((s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2));
      const p = v.toScreen((s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2);
      return { p, line: s.line };
    });
    const box = await page.locator('#main-canvas').boundingBox();
    await page.mouse.click(box.x + target.p[0], box.y + target.p[1]);
    const type = await page.textContent('#move-type');
    const explain = await page.textContent('#move-explain');
    assert(/Travel move/.test(type) && /without pushing filament/.test(explain), type + ' / ' + explain);
    await page.screenshot({ path: path.join(SHOTS, 'desktop-inspect-travel.png') });
    await page.click('#zoom-fit');
    return explain;
  });

  await test('Phase 4 · Replay', 'Replay plays the layer move by move and can be paused', async () => {
    await page.click('#replay-play');
    await page.waitForTimeout(600);
    const v1 = Number(await page.inputValue('#replay-slider'));
    await page.click('#replay-play');
    const v2 = Number(await page.inputValue('#replay-slider'));
    await page.waitForTimeout(300);
    const v3 = Number(await page.inputValue('#replay-slider'));
    const max = Number(await page.getAttribute('#replay-slider', 'max'));
    assert(v1 > 0 && v1 < max, 'progress ' + v1 + '/' + max);
    assert(v3 === v2, 'paused');
    return 'reached move ' + v1 + ' of ' + max + ' after 0.6 s';
  });

  await test('Phase 5 · Investigate', '"Yes" shows the model/slicer checklist with careful wording', async () => {
    await page.click('#tab-guide');
    await page.fill('#g-desc', 'Gap in the front wall');
    await page.selectOption('#g-where', 'Front');
    await page.check('input[name="g-answer"][value="yes"]');
    const t = await page.textContent('#g-checklist');
    assert(/instructions/.test(t) && /slicer/.test(t) && /thin walls/.test(t), t.slice(0, 120));
    assert(!/diagnos/i.test(t) || /not/i.test(t), 'no diagnosis claim');
    await page.check('#g-checklist input[type=checkbox] >> nth=0');
  });

  await test('Phase 5 · Investigate', '"No" shows the physical-evidence checklist', async () => {
    await page.check('input[name="g-answer"][value="no"]');
    const t = await page.textContent('#g-checklist');
    assert(/continuous/.test(t) && /photos/.test(t) && /calipers/.test(t) && /all the way around/.test(t), t.slice(0, 120));
    await page.check('input[name="g-answer"][value="unsure"]');
    const u = await page.textContent('#g-checklist');
    assert(/Overlay/.test(u), 'unsure tips');
    await page.check('input[name="g-answer"][value="yes"]');
    const kept = await page.isChecked('#g-checklist input[type=checkbox] >> nth=0');
    assert(kept, 'checked items are remembered when switching answers');
    await page.fill('#g-notes', 'Model has a slot at 10 mm. Will repair in slicer.');
    await page.screenshot({ path: path.join(SHOTS, 'desktop-investigate.png') });
  });

  await test('Phase 5 · Report', 'Markdown report downloads with layer, answer, checklist and notes', async () => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#export-md')]);
    const p = await dl.path();
    const md = fs.readFileSync(p, 'utf8');
    fs.writeFileSync(path.join(OUT, 'sample-report.md'), md);
    assert(dl.suggestedFilename() === 'pencil-holder-gap-report.md', dl.suggestedFilename());
    assert(/Layer 50 of 300/.test(md), 'layer');
    assert(/Yes, the planned path has a gap/.test(md), 'answer');
    assert(/- \[x\] Open the 3D model/.test(md), 'checked item');
    assert(/Will repair in slicer/.test(md), 'notes');
    assert(/does not show what the printer physically did/.test(md), 'honest footer');
    return dl.suggestedFilename() + ', ' + md.length + ' chars';
  });

  await test('Phase 5 · Report', 'Layer image downloads as a PNG', async () => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#export-png')]);
    const buf = fs.readFileSync(await dl.path());
    fs.writeFileSync(path.join(OUT, 'sample-layer-image.png'), buf);
    assert(buf.slice(1, 4).toString() === 'PNG', 'png signature');
    assert(buf.length > 5000, 'size ' + buf.length);
    return dl.suggestedFilename() + ', ' + Math.round(buf.length / 1024) + ' KB';
  });

  await test('Phase 5 · Report', 'Print / save as PDF builds a printable report', async () => {
    await page.evaluate(() => { window.print = () => { window.__printed = true; }; });
    await page.click('#export-pdf');
    await page.waitForTimeout(200);
    const printed = await page.evaluate(() => window.__printed === true);
    const html = await page.innerHTML('#print-report');
    assert(printed, 'print dialog requested');
    assert(/Print defect investigation/.test(html) && /<img src="data:image\/png/.test(html), 'report html');
    await page.evaluate(() => document.body.classList.add('printing'));
    await page.emulateMedia({ media: 'print' });
    const pdf = await page.pdf({ format: 'A4', printBackground: true });
    fs.writeFileSync(path.join(OUT, 'sample-report.pdf'), pdf);
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => document.body.classList.remove('printing'));
    assert(pdf.length > 10000, 'pdf size ' + pdf.length);
    return 'PDF ' + Math.round(pdf.length / 1024) + ' KB';
  });

  await test('Phase 5 · Compare', 'Normal file: overlay reports a continuous wall at 10 mm', async () => {
    await page.click('#brand-home');
    await loadSample(page, 'normal');
    await page.click('[data-mode="overlay"]');
    await page.selectOption('#ref-select', '-5');
    const banner = await page.textContent('#diff-banner');
    const d = await page.evaluate(() => window.__analyzer.state.diff.missingLength);
    assert(d < 0.5 && /matches layer 45/.test(banner), banner);
    await page.screenshot({ path: path.join(SHOTS, 'desktop-overlay-normal.png') });
    await page.click('[data-mode="single"]');
    return banner;
  });

  await test('Phase 6 · Polish', '"What it can show" dialog states the limits clearly', async () => {
    await page.click('#btn-about');
    const t = await page.textContent('#about');
    assert(await page.isVisible('#about'), 'open');
    assert(/can't show/.test(t) && /What the printer physically did/i.test(t), 'limits');
    await page.screenshot({ path: path.join(SHOTS, 'desktop-about.png') });
    await page.click('#about button[value=close]');
    assert(!(await page.isVisible('#about')), 'closed');
  });

  await test('Phase 6 · Polish', 'Guided tour runs through all 6 steps', async () => {
    await page.click('#btn-tour');
    const titles = [];
    for (let i = 0; i < 6; i++) {
      await page.waitForSelector('#tour-next:not([disabled])', { timeout: 20000 });
      titles.push(await page.textContent('#tour-title'));
      if (i === 2) await page.screenshot({ path: path.join(SHOTS, 'desktop-tour-step3.png') });
      await page.click('#tour-next');
    }
    assert(await page.isHidden('#tour'), 'tour closed at the end');
    assert(titles.length === 6, titles.join(' / '));
    return titles.join(' → ');
  });

  await test('Phase 6 · Robustness', 'A file with no printing moves shows a clear error', async () => {
    await page.click('#brand-home');
    await page.setInputFiles('#file-input', { name: 'empty.gcode', mimeType: 'text/plain', buffer: Buffer.from('G28\nG0 X10 Y10\nM84\n') });
    await page.waitForFunction(() => /No printing moves/.test(document.getElementById('toast').textContent), null, { timeout: 10000 });
    const msg = await page.textContent('#toast');
    assert(/No printing moves/.test(msg), msg);
    assert(await page.isVisible('#welcome'), 'back on welcome');
    return msg;
  });

  await test('Phase 6 · Robustness', 'No JavaScript errors during the desktop session', async () => {
    assert(page._errors.length === 0, page._errors.join('; '));
  });
  await page.context().close();

  // ------------------------------------------------------------------ performance
  await test('Performance', 'A 30 MB file parses in the background while the page keeps drawing', async () => {
    const p = await newPage(DESK);
    await p.goto(BASE);
    const gen = require(path.join(ROOT, 'js', 'sample-generator.js'));
    const big = gen.generatePencilHolder({ gap: true, height: 120, segmentsPerLoop: 600 });
    const tmp = path.join(require('os').tmpdir(), 'big-pencil-holder.gcode');
    fs.writeFileSync(tmp, big);
    const mb = (big.length / 1024 / 1024).toFixed(1);
    await p.evaluate(() => {
      window.__frames = []; let last = performance.now();
      (function f(t) { window.__frames.push(t - last); last = t; if (window.__frames.length < 100000) requestAnimationFrame(f); })(last);
    });
    const t0 = Date.now();
    await p.setInputFiles('#file-input', tmp);
    await p.waitForSelector('#workspace:not([hidden])', { timeout: 120000 });
    const secs = (Date.now() - t0) / 1000;
    const stats = await p.evaluate(() => {
      const fr = window.__frames.slice(5);
      return { frames: fr.length, worst: Math.max(...fr), layers: window.__analyzer.state.data.layers.length, worker: window.__analyzer.state.usedWorker };
    });
    fs.unlinkSync(tmp);
    await p.context().close();
    assert(stats.layers === 600 && stats.worker, JSON.stringify(stats));
    // the page kept animating; the longest pause is when the finished result is handed back
    assert(stats.frames > 10, 'frames drawn while parsing: ' + stats.frames);
    return mb + ' MB, ' + stats.layers + ' layers in ' + secs.toFixed(1) + ' s; ' + stats.frames + ' frames drawn during load, longest frame ' + Math.round(stats.worst) + ' ms';
  });

  // ------------------------------------------------------------------ offline file://
  await test('Offline', 'Opening index.html directly from disk works (falls back from the Web Worker)', async () => {
    const p = await newPage(DESK);
    await p.goto('file://' + path.join(ROOT, 'index.html'));
    await loadSample(p, 'gap');
    const s = await p.evaluate(() => ({ n: window.__analyzer.state.data.layers.length, idx: window.__analyzer.state.layerIndex }));
    const errs = p._errors.filter((e) => !/Worker|file:|origin/i.test(e));
    await p.context().close();
    assert(s.n === 300 && s.idx === 49, JSON.stringify(s));
    assert(errs.length === 0, errs.join('; '));
    return 'layers ' + s.n + ', opened layer ' + (s.idx + 1);
  });

  // ------------------------------------------------------------------ responsive
  const SIZES = [
    ['Phone (390×844)', { width: 390, height: 844 }, { isMobile: true, hasTouch: true, deviceScaleFactor: 2 }],
    ['Small phone (360×640)', { width: 360, height: 640 }, { isMobile: true, hasTouch: true, deviceScaleFactor: 2 }],
    ['Tablet (768×1024)', { width: 768, height: 1024 }, { hasTouch: true }],
    ['Laptop (1280×720)', { width: 1280, height: 720 }, {}],
    ['Large desktop (1920×1080)', { width: 1920, height: 1080 }, {}]
  ];
  for (const [label, vp, opts] of SIZES) {
    const slug = label.split(' ')[0].toLowerCase() + '-' + vp.width;
    const p = await newPage(vp, opts);
    await p.goto(BASE);
    await p.waitForTimeout(400);
    await test('Responsive · ' + label, 'Welcome screen fits the width; upload and samples are reachable', async () => {
      assert(await noHorizontalOverflow(p), 'horizontal overflow');
      for (const sel of ['#dropzone', '[data-sample="gap"]', '#btn-tour', '#btn-about']) {
        const b = await p.locator(sel).boundingBox();
        assert(b && b.width > 0 && b.x >= 0 && b.x + b.width <= vp.width + 1, sel + ' inside viewport');
      }
      await p.screenshot({ path: path.join(SHOTS, slug + '-welcome.png'), fullPage: true });
    });
    await test('Responsive · ' + label, 'Workspace fits the width and the layer canvas is large enough', async () => {
      await loadSample(p, 'gap');
      await p.waitForTimeout(300);
      assert(await noHorizontalOverflow(p), 'horizontal overflow');
      const c = await p.locator('#main-canvas').boundingBox();
      assert(c.width >= Math.min(320, vp.width - 40) && c.height >= 280, 'canvas ' + Math.round(c.width) + '×' + Math.round(c.height));
      const amber = await colourCount(p, AMBER, 20);
      assert(amber > 1000, 'drawn ' + amber);
      for (const sel of ['#defect-height', '#layer-next', '[data-mode="overlay"]', '#tab-guide']) {
        const b = await p.locator(sel).boundingBox();
        assert(b && b.x >= 0 && b.x + b.width <= vp.width + 1, sel + ' inside viewport');
        if (opts.hasTouch) assert(b.height >= 36, sel + ' touch target ' + Math.round(b.height) + 'px');
      }
      await p.screenshot({ path: path.join(SHOTS, slug + '-workspace.png'), fullPage: vp.width < 900 });
      return 'canvas ' + Math.round(c.width) + '×' + Math.round(c.height);
    });
    if (opts.hasTouch) {
      await test('Responsive · ' + label, 'Tapping a line shows the instruction card over the canvas', async () => {
        const pt = await p.evaluate(() => {
          const v = window.__analyzer.viewer;
          const s = v.layer.segments.find((x) => x.type === 'extrude' && x.feature === 'WALL-OUTER' && x.x1 > 128);
          return v.toScreen((s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2);
        });
        const box = await p.locator('#main-canvas').boundingBox();
        await p.locator('#main-canvas').scrollIntoViewIfNeeded();
        const box2 = await p.locator('#main-canvas').boundingBox();
        await p.touchscreen.tap(box2.x + pt[0], box2.y + pt[1]);
        await p.waitForTimeout(150);
        const visible = await p.isVisible('#tap-card');
        const raw = await p.textContent('#tap-raw');
        assert(visible && /^G1 /.test(raw), 'tap card: ' + visible + ' ' + raw);
        await p.screenshot({ path: path.join(SHOTS, slug + '-tap.png') });
        await p.click('#tap-more');
        assert(await p.isVisible('#inspect-detail'), 'details panel');
        return raw;
      });
      await test('Responsive · ' + label, 'Side-by-side and overlay modes fit on screen', async () => {
        await p.click('[data-mode="side"]');
        await p.waitForTimeout(200);
        assert(await noHorizontalOverflow(p), 'overflow in side mode');
        const cells = await p.$$eval('#side-grid .mini', (e) => e.map((x) => x.getBoundingClientRect().width));
        assert(cells.length === 5 && cells.every((w) => w > 100), 'cells ' + cells.map(Math.round).join(','));
        await p.screenshot({ path: path.join(SHOTS, slug + '-side.png'), fullPage: true });
        await p.click('[data-mode="overlay"]');
        await p.selectOption('#ref-select', '-5');
        assert(await noHorizontalOverflow(p), 'overflow in overlay');
        await p.screenshot({ path: path.join(SHOTS, slug + '-overlay.png') });
      });
      await test('Responsive · ' + label, 'Tour card stays inside the screen', async () => {
        await p.click('#btn-tour');
        await p.waitForSelector('#tour-next:not([disabled])', { timeout: 20000 });
        const b = await p.locator('#tour').boundingBox();
        assert(b.x >= 0 && b.x + b.width <= vp.width + 1 && b.y >= 0 && b.y + b.height <= vp.height + 1, 'tour box ' + JSON.stringify(b));
        await p.click('#tour-close');
      });
    }
    await test('Responsive · ' + label, 'No JavaScript errors', async () => {
      assert(p._errors.length === 0, p._errors.join('; '));
    });
    await p.context().close();
  }

  await test('Accessibility', 'Keyboard: tab order reaches upload, samples and workspace controls; focus is visible', async () => {
    const p = await newPage(DESK);
    await p.goto(BASE);
    const seen = [];
    for (let i = 0; i < 12; i++) {
      await p.keyboard.press('Tab');
      seen.push(await p.evaluate(() => document.activeElement.id || document.activeElement.dataset.sample || document.activeElement.className));
    }
    assert(seen.includes('dropzone') && seen.includes('gap'), seen.join(','));
    const outline = await p.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
    assert(outline !== 'none', 'focus outline');
    await p.evaluate(() => {
      window.__pickerOpened = 0;
      const inp = document.getElementById('file-input');
      inp.addEventListener('click', (e) => { window.__pickerOpened++; e.preventDefault(); }, true);
    });
    await p.focus('#dropzone');
    await p.keyboard.press('Enter');
    await p.keyboard.press('Space');
    const opened = await p.evaluate(() => window.__pickerOpened);
    assert(opened === 2, 'Enter and Space on the drop zone open the file picker (' + opened + ')');
    const unlabeled = await p.$$eval('button, input, select, textarea', (els) => els.filter((e) => {
      if (e.type === 'hidden' || e.hidden || e.closest('[hidden]')) return false;
      const name = e.getAttribute('aria-label') || e.textContent.trim() || (e.labels && e.labels.length && e.labels[0].textContent.trim()) || e.getAttribute('title') || e.placeholder;
      return !name;
    }).map((e) => e.outerHTML.slice(0, 60)));
    await p.context().close();
    assert(unlabeled.length === 0, 'unlabelled controls: ' + unlabeled.join(' | '));
    return 'tab stops: ' + seen.slice(0, 8).join(', ');
  });

  await browser.close();
  srv.close();

  const summary = {
    date: new Date().toISOString(),
    browser: 'Chromium (headless) via Playwright',
    total: results.length,
    passed: results.filter((r) => r.status === 'pass').length,
    failed: results.filter((r) => r.status === 'fail').length,
    results
  };
  fs.writeFileSync(path.join(OUT, 'ui-results.json'), JSON.stringify(summary, null, 2));
  console.log('\nUI tests: ' + summary.passed + ' passed, ' + summary.failed + ' failed, ' + summary.total + ' total');
  process.exit(summary.failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
