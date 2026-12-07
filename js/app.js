/* 3D Print Failure Analyzer: main application script. */
/* global GcodeParser, SampleGenerator, LayerCompare, LayerViewer, Guide */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var state = {
    fileName: '',
    fileSize: 0,
    data: null,
    layerIndex: 0,
    mode: 'single',
    refOffset: -1,
    diff: null,
    selected: null,
    defectHeight: '',
    answer: null,
    checked: { yes: {}, no: {}, unsure: {} },
    replay: { playing: false, pos: 0, raf: 0, last: 0 },
    usedWorker: false
  };

  var viewer = null;
  var miniViewers = [];

  // ------------------------------------------------------------ helpers
  function fmt(n, d) {
    if (n === null || n === undefined || !isFinite(n)) return '–';
    d = d === undefined ? 2 : d;
    return Number(n).toFixed(d);
  }
  function fmtSize(b) {
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / 1024 / 1024).toFixed(1) + ' MB';
  }
  function setFacts(dl, rows) {
    dl.innerHTML = '';
    rows.forEach(function (r) {
      var dt = document.createElement('dt'); dt.textContent = r[0];
      var dd = document.createElement('dd'); dd.textContent = r[1];
      dl.appendChild(dt); dl.appendChild(dd);
    });
  }
  var toastTimer = 0;
  function toast(msg, isError) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.toggle('error', !!isError);
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, isError ? 6000 : 3000);
  }
  function download(name, blob) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function baseName() {
    return (state.fileName || 'print').replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_');
  }
  function layerBox(layer) {
    return { minX: layer.minX, minY: layer.minY, maxX: layer.maxX, maxY: layer.maxY };
  }

  // Bounds used to frame the view: the part itself, skipping a purge line on layer 1 if possible.
  function viewBounds(data) {
    var L = data.layers;
    if (L.length > 2) {
      var b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
      for (var i = 1; i < L.length; i++) {
        if (!isFinite(L[i].minX)) continue;
        b.minX = Math.min(b.minX, L[i].minX); b.minY = Math.min(b.minY, L[i].minY);
        b.maxX = Math.max(b.maxX, L[i].maxX); b.maxY = Math.max(b.maxY, L[i].maxY);
      }
      if (isFinite(b.minX)) return b;
    }
    return data.bounds;
  }

  // ------------------------------------------------------------ screens
  function showScreen(name) {
    $('welcome').hidden = name !== 'welcome';
    $('workspace').hidden = name !== 'workspace';
    $('loading').hidden = name !== 'loading';
    document.body.classList.toggle('on-welcome', name === 'welcome');
    if (name === 'welcome') startHero(); else stopHero();
  }

  // ------------------------------------------------------------ loading
  function parseText(text, name, size) {
    state.fileName = name;
    state.fileSize = size;
    showScreen('loading');
    $('loading-text').textContent = 'Reading ' + name + '…';
    $('progress-bar').style.width = '0%';

    return new Promise(function (resolve, reject) {
      var worker = null;
      try {
        worker = new Worker('js/parser-worker.js');
      } catch (e) {
        worker = null; // file:// pages and some sandboxes block workers
      }
      function fallback() {
        state.usedWorker = false;
        $('loading-sub').textContent = 'Background parsing is not available here, so the page may pause briefly.';
        setTimeout(function () {
          try { resolve(GcodeParser.parse(text)); } catch (err) { reject(err); }
        }, 30);
      }
      if (!worker) { fallback(); return; }
      var settled = false;
      worker.onmessage = function (ev) {
        var m = ev.data;
        if (m.type === 'progress') {
          $('progress-bar').style.width = Math.round(m.value * 100) + '%';
        } else if (m.type === 'done') {
          settled = true; state.usedWorker = true; worker.terminate(); resolve(m.result);
        } else if (m.type === 'error') {
          settled = true; worker.terminate(); reject(new Error(m.message));
        }
      };
      worker.onerror = function (e) {
        if (settled) return;
        settled = true;
        if (e && e.preventDefault) e.preventDefault();
        worker.terminate();
        fallback();
      };
      worker.postMessage({ type: 'parse', text: text });
    }).then(function (result) {
      onParsed(result);
    }).catch(function (err) {
      showScreen('welcome');
      toast('Could not read this file: ' + err.message, true);
    });
  }

  function loadFile(file) {
    if (!file) return;
    if (file.size > 300 * 1024 * 1024) {
      toast('This file is over 300 MB, which is too large to open in the browser.', true);
      return;
    }
    if (!/\.(gcode|gco|g|nc|txt)$/i.test(file.name)) {
      toast('Opening ' + file.name + ' as G-code. If it is a model file (STL, 3MF), slice it first.');
    }
    var reader = new FileReader();
    reader.onload = function () { parseText(String(reader.result), file.name, file.size); };
    reader.onerror = function () { toast('The browser could not read this file.', true); };
    reader.readAsText(file);
  }

  function loadSample(kind) {
    var text, name;
    if (kind === 'squares') {
      text = TEST_SQUARES; name = 'test-squares.gcode';
    } else {
      text = SampleGenerator.generatePencilHolder({ gap: kind === 'gap' });
      name = kind === 'gap' ? 'pencil-holder-gap.gcode' : 'pencil-holder-normal.gcode';
    }
    return parseText(text, name, text.length).then(function () {
      if (kind !== 'squares' && state.data) {
        $('defect-height').value = '10';
        if (kind === 'gap') {
          $('g-desc').value = 'Gap in the front wall';
          $('g-where').value = 'Front';
        }
        jumpToHeight(10);
      }
    });
  }

  // Small hand-written file, also in samples/test-squares.gcode
  var TEST_SQUARES = [
    '; Hand-written test file: three 20 x 20 mm squares',
    'G21', 'G28', 'G90', 'M82', 'G92 E0',
    '; Layer 1', 'G0 Z0.2 F600', 'G0 X10 Y10 F6000 ; travel to the corner',
    'G1 X30 Y10 E0.8 F1500 ; front edge', 'G1 X30 Y30 E1.6', 'G1 X10 Y30 E2.4 ; back edge', 'G1 X10 Y10 E3.2',
    'G1 E2.4 F2100 ; retract 0.8 mm', 'G0 Z0.6 ; z-hop', 'G0 X15 Y15 F6000 ; travel inside', 'G0 Z0.2',
    'G1 E3.2 F2100 ; unretract', 'G1 X25 Y15 E3.6 F1500 ; inner line',
    '; Layer 2', 'G92 E0', 'G0 Z0.4 F600', 'G0 X10 Y10 F6000',
    'G1 X30 Y10 E0.8 F1500', 'G1 X30 Y30 E1.6', 'G1 X10 Y30 E2.4', 'G1 X10 Y10 E3.2',
    '; Layer 3, relative moves', 'G92 E0', 'G91', 'G1 Z0.2 F600', 'G1 X20 E0.8 F1500', 'G1 Y20 E0.8', 'G1 X-20 E0.8', 'G1 Y-20 E0.8',
    'G90', 'M82', 'G92 E0', 'G0 X20 Y12 F6000', 'G2 X20 Y28 I0 J8 E1.0 F1200 ; half-circle arc', 'M84'
  ].join('\n');

  function onParsed(result) {
    state.data = result;
    state.selected = null;
    state.answer = null;
    state.checked = { yes: {}, no: {}, unsure: {} };
    document.querySelectorAll('input[name="g-answer"]').forEach(function (r) { r.checked = false; });
    $('g-checklist').hidden = true;
    $('g-auto').hidden = true;

    if (!result.layers.length) {
      showScreen('welcome');
      toast('No printing moves were found in ' + state.fileName + '. Check that it is a sliced G-code file.', true);
      return;
    }
    showScreen('workspace');
    $('file-name').textContent = state.fileName;
    $('file-name').title = state.fileName;
    var s = result.stats;
    setFacts($('file-facts'), [
      ['Size', fmtSize(state.fileSize)],
      ['Layers', String(s.layerCount)],
      ['Layer height', fmt(s.typicalLayerHeight) + ' mm'],
      ['First layer', fmt(s.firstLayerHeight) + ' mm'],
      ['Print height', fmt(result.bounds.maxZ) + ' mm'],
      ['Moves', s.moves.toLocaleString()]
    ]);
    var w = $('file-warnings');
    w.innerHTML = '';
    result.warnings.forEach(function (msg) {
      var p = document.createElement('p'); p.textContent = msg; w.appendChild(p);
    });

    $('layer-slider').max = String(result.layers.length - 1);
    $('layer-input').max = String(result.layers.length);
    $('layer-total').textContent = 'of ' + result.layers.length;
    $('height-result').textContent = 'Measure from the bottom of the print to the defect.';

    if (!viewer) {
      viewer = new LayerViewer($('main-canvas'), {
        onSelect: function (seg) { selectSegment(seg, true); }
      });
    }
    viewer.resize();
    viewer.setBounds(viewBounds(result));
    setLayer(0);
    activateTab('inspect');
  }

  // ------------------------------------------------------------ layers
  function setLayer(i) {
    var L = state.data.layers;
    i = Math.max(0, Math.min(L.length - 1, i | 0));
    state.layerIndex = i;
    stopReplay();
    var layer = L[i];
    viewer.setLayer(layer, L[i - 1] || null);
    $('layer-slider').value = String(i);
    $('layer-input').value = String(i + 1);
    $('layer-prev').disabled = i === 0;
    $('layer-next').disabled = i === L.length - 1;
    $('stage-title').textContent = 'Layer ' + (i + 1) + ' of ' + L.length + ' · Z ' + fmt(layer.z) + ' mm';
    var travels = 0;
    for (var k = 0; k < layer.segments.length; k++) if (layer.segments[k].type === 'travel') travels++;
    setFacts($('layer-facts'), [
      ['Nozzle height', fmt(layer.z) + ' mm'],
      ['Covers', fmt(Math.max(0, layer.z - layer.height)) + '–' + fmt(layer.z) + ' mm'],
      ['Plastic path', fmt(layer.extrudeLength, 1) + ' mm'],
      ['Travel moves', String(travels)],
      ['Retractions', String(layer.retractions.filter(function (r) { return r.kind === 'retract'; }).length)]
    ]);
    $('replay-slider').max = String(layer.segments.length);
    $('replay-slider').value = String(layer.segments.length);
    $('replay-status').textContent = layer.segments.length + ' moves in this layer, in the order the printer receives them.';
    selectSegment(null, false);
    updateMode();
  }

  function jumpToHeight(h) {
    var L = state.data.layers;
    if (!isFinite(h) || h < 0) {
      $('height-result').textContent = 'Enter a height in millimetres, for example 10.';
      return;
    }
    state.defectHeight = String(h);
    var idx = GcodeParser.findLayerForHeight(L, h);
    var layer = L[idx];
    var lo = Math.max(1, idx - 1), hi = Math.min(L.length, idx + 3);
    var msg;
    if (h > state.data.bounds.maxZ + 0.01) {
      msg = 'The print is only ' + fmt(state.data.bounds.maxZ) + ' mm tall, so this opened the top layer (' + L.length + ').';
    } else {
      msg = 'Opened layer ' + (idx + 1) + ' (Z ' + fmt(layer.z) + ' mm), which covers ' + fmt(Math.max(0, layer.z - layer.height)) + '–' + fmt(layer.z) + ' mm. ' +
        'Hand measurements and first-layer squish make this approximate, so also check layers ' + lo + '–' + hi + '.';
    }
    $('height-result').textContent = msg;
    setLayer(idx);
  }

  // ------------------------------------------------------------ compare modes
  function setMode(mode) {
    state.mode = mode;
    document.querySelectorAll('.segmented [data-mode]').forEach(function (b) {
      b.setAttribute('aria-checked', String(b.dataset.mode === mode));
    });
    updateMode();
  }

  function updateMode() {
    if (!state.data) return;
    var mode = state.mode;
    $('overlay-options').hidden = mode !== 'overlay';
    $('legend').hidden = mode === 'overlay';
    $('legend-overlay').hidden = mode !== 'overlay';
    $('canvas-wrap').hidden = mode === 'side';
    $('side-grid').hidden = mode !== 'side';
    $('diff-banner').hidden = mode !== 'overlay';
    state.diff = null;

    if (mode === 'overlay') {
      var L = state.data.layers;
      var ri = state.layerIndex + state.refOffset;
      if (ri < 0 || ri >= L.length) {
        viewer.diff = null;
        $('diff-banner').textContent = 'There is no layer ' + (ri + 1) + ' to compare with. Choose another layer in "Compare with".';
      } else {
        var cur = L[state.layerIndex], ref = L[ri];
        var d = LayerCompare.compareLayers(cur, ref);
        d.refIndex = ri;
        d.location = d.missingBox ? LayerCompare.describeLocation(d.missingBox, layerBox(ref)) : '';
        state.diff = d;
        viewer.diff = d;
        var parts = [];
        if (d.missingLength < 0.5 && d.addedLength < 0.5) {
          parts.push('The planned path matches layer ' + (ri + 1) + '. Nothing is missing here compared with that layer.');
        } else {
          if (d.missingLength >= 0.5) parts.push(fmt(d.missingLength, 1) + ' mm of path from layer ' + (ri + 1) + ' is missing in this layer' + (d.location ? ', at the ' + d.location : '') + '.');
          if (d.addedLength >= 0.5) parts.push(fmt(d.addedLength, 1) + ' mm of path appears only in this layer.');
          if (cur.extrudeLength > 0 && Math.abs(cur.extrudeLength - ref.extrudeLength) > 0.5 * Math.max(cur.extrudeLength, ref.extrudeLength)) {
            parts.push('These layers are very different, for example a solid base next to walls, so large differences are expected.');
          }
        }
        $('diff-banner').textContent = parts.join(' ');
        $('diff-banner').classList.toggle('has-missing', d.missingLength >= 0.5);
      }
      viewer.render();
    } else {
      viewer.diff = null;
      viewer.render();
    }

    if (mode === 'side') renderSideGrid();
    updateAutoNote();
  }

  function renderSideGrid() {
    var grid = $('side-grid');
    var L = state.data.layers;
    var center = state.layerIndex;
    grid.innerHTML = '';
    miniViewers.forEach(function (v) { if (v._ro) v._ro.disconnect(); });
    miniViewers = [];
    // Show the same region the main view shows, so a zoomed-in defect stays zoomed in.
    var tl = viewer.toWorld(0, 0), br = viewer.toWorld(viewer.cssW, viewer.cssH);
    var bounds = (viewer.cssW > 10 && viewer._userMoved)
      ? { minX: tl[0], maxX: br[0], minY: br[1], maxY: tl[1] }
      : viewBounds(state.data);
    for (var off = -2; off <= 2; off++) {
      var i = center + off;
      var cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'mini' + (off === 0 ? ' current' : '');
      var exists = i >= 0 && i < L.length;
      cell.disabled = !exists;
      var label = document.createElement('span');
      label.className = 'mini-label';
      label.textContent = exists ? 'Layer ' + (i + 1) + ' · Z ' + fmt(L[i].z) : 'No layer';
      var cv = document.createElement('canvas');
      cell.appendChild(cv);
      cell.appendChild(label);
      cell.setAttribute('aria-label', exists ? 'Open layer ' + (i + 1) + (off === 0 ? ' (current layer)' : '') : 'No layer here');
      if (off === 0) cell.setAttribute('aria-current', 'true');
      grid.appendChild(cell);
      if (exists) {
        (function (idx) { cell.addEventListener('click', function () { setLayer(idx); setMode('single'); }); })(i);
      }
      var mv = new LayerViewer(cv, { interactive: false, compact: true });
      mv.options.showTravel = $('opt-travel').checked;
      mv.setBounds(bounds);
      if (exists) mv.setLayer(L[i], null); else mv.render();
      miniViewers.push(mv);
    }
  }

  // ------------------------------------------------------------ inspect
  function selectSegment(seg, fromClick) {
    state.selected = seg;
    if (viewer) viewer.select(seg);
    var has = !!seg;
    $('inspect-empty').hidden = has;
    $('inspect-detail').hidden = !has;
    $('tap-card').hidden = !has;
    if (!has) return;
    $('tap-type').textContent = seg.type === 'extrude' ? 'Print move' : 'Travel move';
    $('tap-line').textContent = String(seg.line);
    $('tap-raw').textContent = seg.raw;
    if (fromClick) activateTab('inspect');
    var isEx = seg.type === 'extrude';
    var mt = $('move-type');
    mt.textContent = isEx ? 'Print move (plastic is laid)' : 'Travel move (no plastic)';
    mt.className = 'move-type ' + (isEx ? 'is-extrude' : 'is-travel');
    $('move-explain').textContent = GcodeParser.explainSegment(seg);
    $('move-line').textContent = String(seg.line);
    $('move-raw').textContent = seg.raw;
    var layer = state.data.layers[state.layerIndex];
    var idx = layer.segments.indexOf(seg);
    var rows = [
      ['Layer', (state.layerIndex + 1) + ' (Z ' + fmt(seg.z) + ' mm)'],
      ['From', 'X ' + fmt(seg.x1) + ', Y ' + fmt(seg.y1)],
      ['To', 'X ' + fmt(seg.x2) + ', Y ' + fmt(seg.y2)],
      ['Length', fmt(seg.length) + ' mm'],
      ['Speed', seg.f ? fmt(seg.f / 60, 0) + ' mm/s' : 'not set']
    ];
    if (isEx) rows.push(['Filament pushed', fmt(seg.e, 4) + ' mm']);
    if (seg.feature) rows.push(['Slicer label', seg.feature]);
    rows.push(['Move', (idx + 1) + ' of ' + layer.segments.length + ' in this layer']);
    setFacts($('move-facts'), rows);
    $('move-prev').disabled = idx <= 0;
    $('move-next').disabled = idx >= layer.segments.length - 1;
  }

  function stepMove(dir) {
    if (!state.selected) return;
    var segs = state.data.layers[state.layerIndex].segments;
    var i = segs.indexOf(state.selected) + dir;
    if (i >= 0 && i < segs.length) selectSegment(segs[i], false);
  }

  // ------------------------------------------------------------ replay
  function stopReplay() {
    state.replay.playing = false;
    cancelAnimationFrame(state.replay.raf);
    $('replay-play').classList.remove('playing');
    $('replay-play').setAttribute('aria-label', 'Play replay');
  }
  function setReplayPos(n) {
    var segs = state.data.layers[state.layerIndex].segments;
    n = Math.max(0, Math.min(segs.length, n));
    state.replay.pos = n;
    $('replay-slider').value = String(Math.floor(n));
    viewer.limit = Math.floor(n) >= segs.length ? null : Math.floor(n);
    viewer.render();
    if (Math.floor(n) < segs.length && Math.floor(n) > 0) {
      var s = segs[Math.floor(n) - 1];
      $('replay-status').textContent = 'Move ' + Math.floor(n) + ' of ' + segs.length + ': ' + (s.type === 'extrude' ? 'printing' : 'travelling') + ' (line ' + s.line + ')';
    } else {
      $('replay-status').textContent = segs.length + ' moves in this layer, in the order the printer receives them.';
    }
  }
  function playReplay() {
    var segs = state.data.layers[state.layerIndex].segments;
    if (state.replay.playing) { stopReplay(); return; }
    if (state.mode !== 'single') setMode('single');
    if (Number($('replay-slider').value) >= segs.length) setReplayPos(0);
    state.replay.pos = Number($('replay-slider').value);
    state.replay.playing = true;
    state.replay.last = performance.now();
    $('replay-play').classList.add('playing');
    $('replay-play').setAttribute('aria-label', 'Pause replay');
    var tick = function (t) {
      if (!state.replay.playing) return;
      var dt = (t - state.replay.last) / 1000;
      state.replay.last = t;
      var speed = Number($('replay-speed').value);
      // about 40 moves a second at 1x, scaled so long layers still finish
      var rate = Math.max(40, segs.length / 20) * speed / 4;
      var next = state.replay.pos + rate * dt;
      if (next >= segs.length) { setReplayPos(segs.length); stopReplay(); return; }
      setReplayPos(next);
      state.replay.raf = requestAnimationFrame(tick);
    };
    state.replay.raf = requestAnimationFrame(tick);
  }

  // ------------------------------------------------------------ guide
  function activateTab(name) {
    var isInspect = name === 'inspect';
    $('tab-inspect').setAttribute('aria-selected', String(isInspect));
    $('tab-guide').setAttribute('aria-selected', String(!isInspect));
    $('pane-inspect').hidden = !isInspect;
    $('pane-guide').hidden = isInspect;
  }

  function updateAutoNote() {
    var el = $('g-auto');
    if (!state.data) { el.hidden = true; return; }
    var d = state.diff;
    if (state.mode === 'overlay' && d) {
      el.hidden = false;
      el.textContent = d.missingLength >= 0.5
        ? 'Overlay hint: ' + fmt(d.missingLength, 1) + ' mm of path from layer ' + (d.refIndex + 1) + ' is missing in layer ' + (state.layerIndex + 1) + (d.location ? ' (' + d.location + ')' : '') + '. Check whether that is where your defect is.'
        : 'Overlay hint: layer ' + (state.layerIndex + 1) + ' has no missing path compared with layer ' + (d.refIndex + 1) + '.';
    } else {
      el.hidden = true;
    }
  }

  function collectReportInfo() {
    var data = state.data, layer = data.layers[state.layerIndex];
    var answer = state.answer;
    var checked = [];
    if (answer) {
      var list = Guide.CHECKLISTS[answer].items;
      for (var i = 0; i < list.length; i++) checked.push(!!state.checked[answer][i]);
    }
    return {
      date: new Date().toLocaleString(),
      fileName: state.fileName,
      layerCount: data.layers.length,
      firstLayer: data.stats.firstLayerHeight,
      typicalLayer: data.stats.typicalLayerHeight,
      desc: $('g-desc').value.trim(),
      where: $('g-where').value,
      defectHeight: $('defect-height').value,
      layerNumber: state.layerIndex + 1,
      layerZ: layer.z,
      layerHeight: layer.height,
      extrudeLength: layer.extrudeLength,
      travelLength: layer.travelLength,
      retractions: layer.retractions.filter(function (r) { return r.kind === 'retract'; }).length,
      compare: state.diff ? { refNumber: state.diff.refIndex + 1, missingLength: state.diff.missingLength, addedLength: state.diff.addedLength, location: state.diff.location } : null,
      selected: state.selected ? { line: state.selected.line, raw: state.selected.raw } : null,
      answer: answer,
      checked: checked,
      notes: $('g-notes').value.trim(),
      imageName: baseName() + '-layer-' + (state.layerIndex + 1) + '.png'
    };
  }

  function layerImage() {
    // Render a clean, fixed-size image of the current layer for reports.
    var c = document.createElement('canvas');
    c.style.width = '900px'; c.style.height = '700px';
    c.style.position = 'fixed'; c.style.left = '-10000px';
    document.body.appendChild(c);
    var v = new LayerViewer(c, { interactive: false });
    v.options = Object.assign({}, viewer.options);
    v.setBounds(viewer.fitBounds);
    v.scale = viewer.scale * (900 / viewer.cssW);
    var cx = viewer.toWorld(viewer.cssW / 2, viewer.cssH / 2);
    v.ox = 450 - cx[0] * v.scale; v.oy = 350 + cx[1] * v.scale;
    if (!isFinite(v.scale) || v.scale <= 0) v.fit();
    v.layer = viewer.layer; v.prevLayer = viewer.prevLayer;
    v.diff = viewer.diff; v.selected = viewer.selected;
    v.render();
    var ctx = v.ctx;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = '600 16px "IBM Plex Sans", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(state.fileName + '  ·  Layer ' + (state.layerIndex + 1) + '  ·  Z ' + fmt(viewer.layer.z) + ' mm', 16, 28);
    var url = c.toDataURL('image/png');
    if (v._ro) v._ro.disconnect();
    c.remove();
    return url;
  }

  function dataUrlToBlob(url) {
    var parts = url.split(',');
    var bin = atob(parts[1]);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: 'image/png' });
  }

  function exportMarkdown() {
    var info = collectReportInfo();
    var md = Guide.buildMarkdown(info);
    download(baseName() + '-report.md', new Blob([md], { type: 'text/markdown' }));
    toast('Report downloaded. Download the layer image too and keep it next to the report.');
    return md;
  }
  function exportPng() {
    download(baseName() + '-layer-' + (state.layerIndex + 1) + '.png', dataUrlToBlob(layerImage()));
    toast('Layer image downloaded.');
  }
  function exportPdf() {
    var info = collectReportInfo();
    $('print-report').innerHTML = Guide.buildPrintHtml(info, layerImage());
    document.body.classList.add('printing');
    var done = function () { document.body.classList.remove('printing'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(function () {
      window.print();
      setTimeout(done, 500);
    }, 50);
  }

  // ------------------------------------------------------------ hero animation
  var hero = { viewer: null, raf: 0, pos: 0, last: 0, layer: null, pause: 0 };
  function startHero() {
    var cv = $('hero-canvas');
    if (!cv) return;
    if (!hero.layer) {
      var r = GcodeParser.parse(SampleGenerator.generatePencilHolder({ gap: true, height: 12 }));
      hero.layer = r.layers[GcodeParser.findLayerForHeight(r.layers, 10)];
      hero.bounds = { minX: hero.layer.minX, minY: hero.layer.minY, maxX: hero.layer.maxX, maxY: hero.layer.maxY };
    }
    if (!hero.viewer) {
      hero.viewer = new LayerViewer(cv, { interactive: false });
      hero.viewer.options.showRetract = false;
      hero.viewer.setBounds(hero.bounds);
      hero.viewer.setLayer(hero.layer, null);
    }
    hero.viewer.resize();
    hero.viewer.fit();
    if (reduceMotion) { hero.viewer.limit = null; hero.viewer.render(); return; }
    cancelAnimationFrame(hero.raf);
    hero.last = performance.now();
    var segs = hero.layer.segments.length;
    var tick = function (t) {
      var dt = Math.min(0.1, (t - hero.last) / 1000);
      hero.last = t;
      if (hero.pause > 0) {
        hero.pause -= dt;
        if (hero.pause <= 0) hero.pos = 0;
      } else {
        hero.pos += dt * 70;
        if (hero.pos >= segs) { hero.pos = segs; hero.pause = 2.5; }
      }
      hero.viewer.limit = hero.pos >= segs ? null : Math.max(1, Math.floor(hero.pos));
      hero.viewer.render();
      hero.raf = requestAnimationFrame(tick);
    };
    hero.raf = requestAnimationFrame(tick);
  }
  function stopHero() { cancelAnimationFrame(hero.raf); }

  // ------------------------------------------------------------ tour
  var TOUR = [
    {
      title: 'A pencil holder with a gap',
      text: 'A student finds a gap in the front wall of a printed pencil holder, about 10 mm above the base. We loaded the G-code they printed and typed 10 mm.',
      target: '#height-panel',
      run: function () { return state.fileName === 'pencil-holder-gap.gcode' ? Promise.resolve() : loadSample('gap'); }
    },
    {
      title: 'The planned path for that layer',
      text: 'This is layer 50, at 10 mm. Solid lines are where the printer was told to lay plastic. Dashed lines are travel moves with no plastic. Look at the front (bottom) of the ring: the walls stop and a dashed travel jumps across.',
      target: '#canvas-wrap',
      run: function () { setMode('single'); jumpToHeight(10); return Promise.resolve(); }
    },
    {
      title: 'Compare with a healthy layer',
      text: 'Overlay compares this layer with layer 45. Pink marks the path that layer 45 has and this layer is missing. The gap is in the instructions themselves.',
      target: '#canvas-wrap',
      run: function () { $('ref-select').value = '-5'; state.refOffset = -5; setMode('overlay'); return Promise.resolve(); }
    },
    {
      title: 'See the instruction behind a move',
      text: 'We selected the travel move that crosses the gap. The panel shows its line of G-code and what it means in plain English.',
      target: '.side',
      run: function () {
        setMode('single');
        var segs = state.data.layers[state.layerIndex].segments;
        var cy = (viewer.fitBounds.minY + viewer.fitBounds.maxY) / 2;
        var seg = segs.find(function (s) { return s.type === 'travel' && s.y1 < cy - 20 && s.y2 < cy - 20; });
        selectSegment(seg || null, true);
        return Promise.resolve();
      }
    },
    {
      title: 'Decide what to check next',
      text: 'The file shows the gap, so the guide lists model and slicer checks. If the wall had been continuous, it would list evidence to collect from the real print instead. You can export everything as a report.',
      target: '#pane-guide',
      run: function () {
        activateTab('guide');
        var yes = document.querySelector('input[name="g-answer"][value="yes"]');
        yes.checked = true; yes.dispatchEvent(new Event('change', { bubbles: true }));
        return Promise.resolve();
      }
    },
    {
      title: 'Now the normal file',
      text: 'Same height in the normal pencil holder: the wall is continuous. If a print from this file still had a gap, the cause happened on the printer, such as a clog or a filament snag. The app can rule out the file, but you need photos and measurements to find the physical cause.',
      target: '#canvas-wrap',
      run: function () { return loadSample('normal').then(function () { $('ref-select').value = '-5'; state.refOffset = -5; setMode('overlay'); }); }
    }
  ];
  var tourIdx = -1;
  function showTourStep(i) {
    tourIdx = i;
    var step = TOUR[i];
    document.querySelectorAll('.tour-target').forEach(function (e) { e.classList.remove('tour-target'); });
    $('tour').hidden = false;
    $('tour-step').textContent = 'Step ' + (i + 1) + ' of ' + TOUR.length;
    $('tour-title').textContent = step.title;
    $('tour-text').textContent = step.text;
    $('tour-back').disabled = i === 0;
    $('tour-next').textContent = i === TOUR.length - 1 ? 'Finish' : 'Next';
    $('tour-next').disabled = true;
    step.run().then(function () {
      $('tour-next').disabled = false;
      var t = document.querySelector(step.target);
      if (t) {
        t.classList.add('tour-target');
        t.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
      }
    });
  }
  function endTour() {
    tourIdx = -1;
    $('tour').hidden = true;
    document.querySelectorAll('.tour-target').forEach(function (e) { e.classList.remove('tour-target'); });
  }

  // ------------------------------------------------------------ wiring
  function bind() {
    $('file-input').addEventListener('change', function (e) { loadFile(e.target.files[0]); e.target.value = ''; });
    $('file-input-top').addEventListener('change', function (e) { loadFile(e.target.files[0]); e.target.value = ''; });
    var dz = $('dropzone');
    $('file-input').addEventListener('click', function (e) { e.stopPropagation(); });
    dz.addEventListener('click', function () { $('file-input').click(); });
    dz.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file-input').click(); } });
    ['dragenter', 'dragover'].forEach(function (t) {
      document.addEventListener(t, function (e) { e.preventDefault(); dz.classList.add('drag'); });
    });
    ['dragleave', 'drop'].forEach(function (t) {
      document.addEventListener(t, function (e) {
        e.preventDefault();
        if (t === 'drop' || e.target === document.documentElement || !e.relatedTarget) dz.classList.remove('drag');
      });
    });
    document.addEventListener('drop', function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) loadFile(f);
    });

    document.querySelectorAll('[data-sample]').forEach(function (b) {
      b.addEventListener('click', function () { loadSample(b.dataset.sample); });
    });

    $('brand-home').addEventListener('click', function () { endTour(); stopReplay(); showScreen('welcome'); });
    $('btn-about').addEventListener('click', function () { $('about').showModal(); });
    $('btn-tour').addEventListener('click', function () { showTourStep(0); });
    $('tour-next').addEventListener('click', function () { if (tourIdx >= TOUR.length - 1) endTour(); else showTourStep(tourIdx + 1); });
    $('tour-back').addEventListener('click', function () { if (tourIdx > 0) showTourStep(tourIdx - 1); });
    $('tour-close').addEventListener('click', endTour);

    $('height-form').addEventListener('submit', function (e) {
      e.preventDefault();
      jumpToHeight(parseFloat($('defect-height').value));
    });
    $('layer-prev').addEventListener('click', function () { setLayer(state.layerIndex - 1); });
    $('layer-next').addEventListener('click', function () { setLayer(state.layerIndex + 1); });
    $('layer-slider').addEventListener('input', function (e) { setLayer(Number(e.target.value)); });
    $('layer-input').addEventListener('change', function (e) { setLayer(Number(e.target.value) - 1); });

    document.querySelectorAll('.segmented [data-mode]').forEach(function (b) {
      b.addEventListener('click', function () { setMode(b.dataset.mode); });
      b.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        var all = Array.from(document.querySelectorAll('.segmented [data-mode]'));
        var i = all.indexOf(b) + (e.key === 'ArrowRight' ? 1 : -1);
        var n = all[(i + all.length) % all.length];
        n.focus(); setMode(n.dataset.mode);
      });
    });
    $('ref-select').addEventListener('change', function (e) { state.refOffset = Number(e.target.value); updateMode(); });

    $('opt-travel').addEventListener('change', function (e) {
      viewer.options.showTravel = e.target.checked; viewer.render();
      miniViewers.forEach(function (m) { m.options.showTravel = e.target.checked; m.render(); });
    });
    $('opt-retract').addEventListener('change', function (e) { viewer.options.showRetract = e.target.checked; viewer.render(); });
    $('opt-ghost').addEventListener('change', function (e) { viewer.options.ghost = e.target.checked; viewer.render(); });

    $('zoom-in').addEventListener('click', function () { viewer.zoomAt(1.4); });
    $('zoom-out').addEventListener('click', function () { viewer.zoomAt(1 / 1.4); });
    $('zoom-fit').addEventListener('click', function () { viewer.fit(); });

    $('replay-play').addEventListener('click', playReplay);
    $('replay-slider').addEventListener('input', function (e) { stopReplay(); setReplayPos(Number(e.target.value)); });

    $('tap-more').addEventListener('click', function () {
      activateTab('inspect');
      document.querySelector('.side').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    });
    $('move-prev').addEventListener('click', function () { stepMove(-1); });
    $('move-next').addEventListener('click', function () { stepMove(1); });
    $('copy-line').addEventListener('click', function () {
      if (!state.selected) return;
      var text = state.selected.raw;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { toast('Copied line ' + state.selected.line + '.'); }, function () { toast('Copy is blocked here. Select the text instead.'); });
      } else toast('Copy is not available here. Select the text instead.');
    });

    $('tab-inspect').addEventListener('click', function () { activateTab('inspect'); });
    $('tab-guide').addEventListener('click', function () { activateTab('guide'); });
    document.querySelector('.tabs').addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        var toGuide = $('tab-inspect').getAttribute('aria-selected') === 'true';
        activateTab(toGuide ? 'guide' : 'inspect');
        $(toGuide ? 'tab-guide' : 'tab-inspect').focus();
      }
    });

    document.querySelectorAll('input[name="g-answer"]').forEach(function (r) {
      r.addEventListener('change', function () {
        state.answer = r.value;
        Guide.renderChecklist($('g-checklist'), state.answer, state.checked);
      });
    });
    $('g-checklist').addEventListener('change', function (e) {
      if (e.target.type === 'checkbox' && state.answer) state.checked[state.answer][e.target.dataset.index] = e.target.checked;
    });

    $('export-md').addEventListener('click', exportMarkdown);
    $('export-png').addEventListener('click', exportPng);
    $('export-pdf').addEventListener('click', exportPdf);

    document.addEventListener('keydown', function (e) {
      if (!state.data || $('workspace').hidden) return;
      var tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
      if (e.target.getAttribute && e.target.getAttribute('role') === 'radio') return;
      if (e.target.getAttribute && e.target.getAttribute('role') === 'tab') return;
      if (e.key === 'ArrowLeft' || e.key === 'PageDown') { e.preventDefault(); setLayer(state.layerIndex - 1); }
      else if (e.key === 'ArrowRight' || e.key === 'PageUp') { e.preventDefault(); setLayer(state.layerIndex + 1); }
      else if (e.key === '+' || e.key === '=') viewer.zoomAt(1.4);
      else if (e.key === '-') viewer.zoomAt(1 / 1.4);
      else if (e.key === '0') viewer.fit();
      else if (e.key === 'Escape') selectSegment(null, false);
    });
  }

  bind();
  showScreen('welcome');

  // Read-only hooks for automated tests and debugging.
  window.__analyzer = {
    get state() { return state; },
    get viewer() { return viewer; },
    loadSample: loadSample,
    setLayer: function (i) { setLayer(i); },
    jumpToHeight: jumpToHeight,
    setMode: setMode,
    exportMarkdown: function () { return Guide.buildMarkdown(collectReportInfo()); }
  };
})();
