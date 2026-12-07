/*
 * G-code parser for 3D Print Failure Analyzer.
 *
 * Reads G-code text and returns the *planned* toolpath grouped into layers.
 * It never claims anything about what the printer physically did.
 *
 * Works in three places:
 *   - a Web Worker   (importScripts('gcode-parser.js') -> self.GcodeParser)
 *   - the main page  (<script src> -> window.GcodeParser)
 *   - Node.js tests  (require('./gcode-parser.js'))
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.GcodeParser = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var Z_EPS = 1e-4; // two Z values closer than this are the same layer
  var ARC_SEG_MM = 1; // arcs are split into chords of roughly this length

  function stripComment(line) {
    var semi = line.indexOf(';');
    var code = semi >= 0 ? line.slice(0, semi) : line;
    // Parenthesis comments: G1 X10 (move right) Y5
    if (code.indexOf('(') >= 0) code = code.replace(/\([^)]*\)/g, ' ');
    // Checksum and line number: N12 G1 X5*34
    var star = code.indexOf('*');
    if (star >= 0) code = code.slice(0, star);
    return code.trim();
  }

  // Parse "G1 X10.5 Y-3 E.02" into { cmd: 'G1', X: 10.5, Y: -3, E: 0.02 }
  function parseWords(code) {
    var out = { cmd: null };
    var re = /([A-Za-z])\s*([-+]?(?:\d+\.?\d*|\.\d+))?/g;
    var m;
    var first = true;
    while ((m = re.exec(code)) !== null) {
      var letter = m[1].toUpperCase();
      var num = m[2] !== undefined ? parseFloat(m[2]) : null;
      if (letter === 'N' && first) { continue; }
      if (first) {
        if ((letter === 'G' || letter === 'M' || letter === 'T') && num !== null) {
          out.cmd = letter + String(Math.round(num * 10) / 10).replace(/\.0$/, '');
        } else {
          out.cmd = letter + (num !== null ? num : '');
        }
        first = false;
      } else if (num !== null) {
        out[letter] = num;
      } else {
        out[letter] = true; // flag without value, e.g. "G28 X"
      }
    }
    return out;
  }

  // Recognise feature labels written as comments by common slicers.
  function featureFromComment(line) {
    var m = /;\s*TYPE\s*:\s*(.+)$/i.exec(line); // Cura, PrusaSlicer, OrcaSlicer
    if (m) return m[1].trim();
    m = /;\s*FEATURE\s*:\s*(.+)$/i.exec(line); // Bambu / Orca
    if (m) return m[1].trim();
    return null;
  }

  function newLayer(z) {
    return {
      index: 0,
      z: z,
      height: 0,
      segments: [],
      retractions: [],
      extrudeLength: 0,
      travelLength: 0,
      extrudedE: 0,
      minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity
    };
  }

  function addSegToLayer(layer, s) {
    layer.segments.push(s);
    if (s.type === 'extrude') {
      layer.extrudeLength += s.length;
      layer.extrudedE += s.e;
      if (s.x1 < layer.minX) layer.minX = s.x1;
      if (s.x2 < layer.minX) layer.minX = s.x2;
      if (s.y1 < layer.minY) layer.minY = s.y1;
      if (s.y2 < layer.minY) layer.minY = s.y2;
      if (s.x1 > layer.maxX) layer.maxX = s.x1;
      if (s.x2 > layer.maxX) layer.maxX = s.x2;
      if (s.y1 > layer.maxY) layer.maxY = s.y1;
      if (s.y2 > layer.maxY) layer.maxY = s.y2;
    } else {
      layer.travelLength += s.length;
    }
  }

  /**
   * Parse G-code text.
   * @param {string} text
   * @param {object} [opts] { onProgress: function(fraction) }
   * @returns {{layers: Array, bounds: object, stats: object, warnings: string[]}}
   */
  function parse(text, opts) {
    opts = opts || {};
    var onProgress = opts.onProgress || null;

    var lines = text.split(/\r\n|\r|\n/);
    var total = lines.length;

    var state = {
      x: 0, y: 0, z: 0, e: 0,
      f: 0,
      relXYZ: false,
      relE: false,
      unit: 1, // 1 for mm, 25.4 for inches
      feature: null
    };

    var layers = [];
    var current = null; // layer that received the last extrusion
    var pending = []; // travel moves seen since the last extrusion
    var pendingRetracts = [];
    var warnings = [];
    var unknownCmds = {};
    var counts = { moves: 0, extrusions: 0, travels: 0, retractions: 0, arcs: 0, commands: 0 };
    var totalE = 0;

    function layerFor(z) {
      z = Math.round(z * 100000) / 100000;
      if (current && Math.abs(current.z - z) < Z_EPS) return current;
      var l = newLayer(z);
      layers.push(l);
      return l;
    }

    function flushPendingTo(layer) {
      for (var i = 0; i < pending.length; i++) addSegToLayer(layer, pending[i]);
      for (var j = 0; j < pendingRetracts.length; j++) layer.retractions.push(pendingRetracts[j]);
      pending = [];
      pendingRetracts = [];
    }

    function emit(seg) {
      if (seg.type === 'extrude') {
        var target = layerFor(seg.z);
        flushPendingTo(target);
        addSegToLayer(target, seg);
        current = target;
      } else {
        pending.push(seg);
      }
    }

    function makeSeg(x1, y1, x2, y2, z, de, lineNo, raw, isArc) {
      var dx = x2 - x1, dy = y2 - y1;
      var len = Math.sqrt(dx * dx + dy * dy);
      return {
        x1: x1, y1: y1, x2: x2, y2: y2, z: z,
        type: de > 1e-9 ? 'extrude' : 'travel',
        e: de > 0 ? de : 0,
        length: len,
        f: state.f,
        line: lineNo,
        raw: raw,
        feature: state.feature,
        arc: !!isArc
      };
    }

    var progressStep = Math.max(1, Math.floor(total / 50));

    for (var i = 0; i < total; i++) {
      if (onProgress && i % progressStep === 0) onProgress(i / total);

      var rawLine = lines[i];
      if (rawLine.indexOf(';') >= 0) {
        var feat = featureFromComment(rawLine);
        if (feat) state.feature = feat;
      }
      var code = stripComment(rawLine);
      if (!code) continue;
      var w = parseWords(code);
      if (!w.cmd) continue;
      counts.commands++;
      var lineNo = i + 1;
      var raw = rawLine.trim();

      switch (w.cmd) {
        case 'G0':
        case 'G1': {
          counts.moves++;
          var u = state.unit;
          var nx = state.x, ny = state.y, nz = state.z;
          if (typeof w.X === 'number') nx = state.relXYZ ? state.x + w.X * u : w.X * u;
          if (typeof w.Y === 'number') ny = state.relXYZ ? state.y + w.Y * u : w.Y * u;
          if (typeof w.Z === 'number') nz = state.relXYZ ? state.z + w.Z * u : w.Z * u;
          var de = 0;
          if (typeof w.E === 'number') {
            de = state.relE ? w.E * u : w.E * u - state.e;
            state.e = state.relE ? state.e + w.E * u : w.E * u;
          }
          if (typeof w.F === 'number') state.f = w.F * u;

          var movedXY = Math.abs(nx - state.x) > 1e-9 || Math.abs(ny - state.y) > 1e-9;
          if (movedXY) {
            var seg = makeSeg(state.x, state.y, nx, ny, nz, de, lineNo, raw, false);
            if (seg.type === 'extrude') { counts.extrusions++; totalE += de; } else counts.travels++;
            emit(seg);
          } else if (de < -1e-9) {
            counts.retractions++;
            pendingRetracts.push({ x: nx, y: ny, z: nz, amount: -de, line: lineNo, raw: raw, kind: 'retract' });
          } else if (de > 1e-9) {
            pendingRetracts.push({ x: nx, y: ny, z: nz, amount: de, line: lineNo, raw: raw, kind: 'unretract' });
          }
          state.x = nx; state.y = ny; state.z = nz;
          break;
        }
        case 'G2':
        case 'G3': {
          counts.moves++;
          counts.arcs++;
          var u2 = state.unit;
          var ex = typeof w.X === 'number' ? (state.relXYZ ? state.x + w.X * u2 : w.X * u2) : state.x;
          var ey = typeof w.Y === 'number' ? (state.relXYZ ? state.y + w.Y * u2 : w.Y * u2) : state.y;
          var ez = typeof w.Z === 'number' ? (state.relXYZ ? state.z + w.Z * u2 : w.Z * u2) : state.z;
          var ade = 0;
          if (typeof w.E === 'number') {
            ade = state.relE ? w.E * u2 : w.E * u2 - state.e;
            state.e = state.relE ? state.e + w.E * u2 : w.E * u2;
          }
          if (typeof w.F === 'number') state.f = w.F * u2;
          var cx, cy;
          if (typeof w.I === 'number' || typeof w.J === 'number') {
            cx = state.x + (w.I || 0) * u2;
            cy = state.y + (w.J || 0) * u2;
          } else if (typeof w.R === 'number') {
            // Radius form: find the centre on the correct side.
            var r = w.R * u2;
            var mx = (state.x + ex) / 2, my = (state.y + ey) / 2;
            var dxr = ex - state.x, dyr = ey - state.y;
            var dist = Math.sqrt(dxr * dxr + dyr * dyr);
            var hh = Math.sqrt(Math.max(0, r * r - (dist / 2) * (dist / 2)));
            var sgn = (w.cmd === 'G2') === (r > 0) ? 1 : -1;
            cx = mx + sgn * hh * (dyr / (dist || 1));
            cy = my - sgn * hh * (dxr / (dist || 1));
          } else {
            warnings.push('Line ' + lineNo + ': arc without I/J or R was treated as a straight move.');
            cx = null;
          }
          if (cx === null) {
            emit(makeSeg(state.x, state.y, ex, ey, ez, ade, lineNo, raw, false));
          } else {
            var a1 = Math.atan2(state.y - cy, state.x - cx);
            var a2 = Math.atan2(ey - cy, ex - cx);
            var radius = Math.sqrt((state.x - cx) * (state.x - cx) + (state.y - cy) * (state.y - cy));
            var sweep = a2 - a1;
            if (w.cmd === 'G2') { if (sweep >= -1e-9) sweep -= 2 * Math.PI; }
            else { if (sweep <= 1e-9) sweep += 2 * Math.PI; }
            var arcLen = Math.abs(sweep) * radius;
            var n = Math.max(2, Math.ceil(arcLen / ARC_SEG_MM));
            var px = state.x, py = state.y, pz = state.z;
            for (var k = 1; k <= n; k++) {
              var t = k / n;
              var ang = a1 + sweep * t;
              var qx = k === n ? ex : cx + radius * Math.cos(ang);
              var qy = k === n ? ey : cy + radius * Math.sin(ang);
              var qz = state.z + (ez - state.z) * t;
              var s2 = makeSeg(px, py, qx, qy, qz, ade / n, lineNo, raw, true);
              emit(s2);
              px = qx; py = qy; pz = qz;
            }
            if (ade > 1e-9) { counts.extrusions++; totalE += ade; } else counts.travels++;
          }
          state.x = ex; state.y = ey; state.z = ez;
          break;
        }
        case 'G90': state.relXYZ = false; state.relE = false; break;
        case 'G91': state.relXYZ = true; state.relE = true; break;
        case 'M82': state.relE = false; break;
        case 'M83': state.relE = true; break;
        case 'G20': state.unit = 25.4; break;
        case 'G21': state.unit = 1; break;
        case 'G92': {
          var any = false;
          ['X', 'Y', 'Z', 'E'].forEach(function (a) {
            if (typeof w[a] === 'number') { state[a.toLowerCase()] = w[a] * state.unit; any = true; }
          });
          if (!any) { state.x = 0; state.y = 0; state.z = 0; state.e = 0; }
          break;
        }
        case 'G28': {
          // Homing: we do not know the real home position, so assume 0 for homed axes.
          var axes = ['X', 'Y', 'Z'].filter(function (a) { return w[a] !== undefined; });
          if (axes.length === 0) axes = ['X', 'Y', 'Z'];
          axes.forEach(function (a) { state[a.toLowerCase()] = 0; });
          break;
        }
        default:
          if (!/^(M|T|G4$|G10|G11|G17|G29|G80)/.test(w.cmd)) unknownCmds[w.cmd] = (unknownCmds[w.cmd] || 0) + 1;
      }
    }

    // Travel moves after the final extrusion belong to the last layer.
    if (current) flushPendingTo(current);

    // Number layers and compute heights.
    var bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
    var prevZ = 0;
    for (var li = 0; li < layers.length; li++) {
      var L = layers[li];
      L.index = li;
      L.height = L.z - prevZ;
      prevZ = L.z;
      if (L.minX < bounds.minX) bounds.minX = L.minX;
      if (L.minY < bounds.minY) bounds.minY = L.minY;
      if (L.maxX > bounds.maxX) bounds.maxX = L.maxX;
      if (L.maxY > bounds.maxY) bounds.maxY = L.maxY;
      if (L.z < bounds.minZ) bounds.minZ = L.z;
      if (L.z > bounds.maxZ) bounds.maxZ = L.z;
    }
    for (var j = 1; j < layers.length; j++) {
      if (layers[j].z < layers[j - 1].z - Z_EPS) {
        warnings.push('Layer heights are not always increasing (e.g. layer ' + (j + 1) + '). The file may print several objects one at a time.');
        break;
      }
    }

    var unknownList = Object.keys(unknownCmds);
    if (unknownList.length) {
      warnings.push('Ignored commands not needed for the path preview: ' + unknownList.slice(0, 8).join(', ') + (unknownList.length > 8 ? ', ...' : ''));
    }
    if (layers.length === 0) {
      warnings.push('No extrusion moves were found. Is this a sliced G-code file?');
    }

    if (onProgress) onProgress(1);

    return {
      layers: layers,
      bounds: bounds,
      stats: {
        lines: total,
        commands: counts.commands,
        moves: counts.moves,
        extrusions: counts.extrusions,
        travels: counts.travels,
        retractions: counts.retractions,
        arcs: counts.arcs,
        layerCount: layers.length,
        totalExtrudedE: totalE,
        firstLayerHeight: layers.length ? layers[0].z : 0,
        typicalLayerHeight: typicalHeight(layers)
      },
      warnings: warnings
    };
  }

  function typicalHeight(layers) {
    if (layers.length < 2) return layers.length ? layers[0].z : 0;
    var counts = {};
    for (var i = 1; i < layers.length; i++) {
      var h = Math.round(layers[i].height * 1000) / 1000;
      counts[h] = (counts[h] || 0) + 1;
    }
    var best = null, bestN = -1;
    Object.keys(counts).forEach(function (k) { if (counts[k] > bestN) { bestN = counts[k]; best = parseFloat(k); } });
    return best;
  }

  /**
   * Find the layer that contains a given height (mm above the bed).
   * A layer with nozzle height z covers roughly (z - height, z].
   */
  function findLayerForHeight(layers, h) {
    if (!layers.length) return -1;
    if (h <= layers[0].z) return 0;
    for (var i = 0; i < layers.length; i++) {
      if (layers[i].z >= h - Z_EPS) return i;
    }
    return layers.length - 1;
  }

  /** Plain-English explanation of one segment. */
  function explainSegment(s) {
    function f(n) { return (Math.round(n * 100) / 100).toString(); }
    var speed = s.f ? ' at ' + f(s.f / 60) + ' mm/s' : '';
    if (s.type === 'extrude') {
      return 'Print move: go from X' + f(s.x1) + ' Y' + f(s.y1) + ' to X' + f(s.x2) + ' Y' + f(s.y2) +
        ' while pushing ' + (Math.round(s.e * 10000) / 10000) + ' mm of filament' + speed +
        (s.arc ? ' (part of an arc move)' : '') + '. The printer is told to lay plastic along this line.';
    }
    return 'Travel move: go from X' + f(s.x1) + ' Y' + f(s.y1) + ' to X' + f(s.x2) + ' Y' + f(s.y2) + speed +
      ' without pushing filament. No plastic is meant to be laid here, though a little can ooze or string.';
  }

  return {
    parse: parse,
    findLayerForHeight: findLayerForHeight,
    explainSegment: explainSegment,
    _internal: { stripComment: stripComment, parseWords: parseWords }
  };
});
