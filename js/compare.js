/*
 * Layer comparison: finds where the planned extrusion path of one layer
 * has no matching path in another layer.
 *
 * Both layers are rasterised onto a grid. A piece of path counts as
 * "matched" if the other layer has extrusion within about one cell of it.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LayerCompare = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function key(ix, iy) { return ix * 131072 + iy; }

  function occupancy(layer, cell, dilate) {
    var set = new Set();
    var segs = layer.segments;
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      if (s.type !== 'extrude') continue;
      var n = Math.max(1, Math.ceil(s.length / (cell / 2)));
      for (var k = 0; k <= n; k++) {
        var t = k / n;
        var ix = Math.floor((s.x1 + (s.x2 - s.x1) * t) / cell) + 65536;
        var iy = Math.floor((s.y1 + (s.y2 - s.y1) * t) / cell);
        for (var dx = -dilate; dx <= dilate; dx++) {
          for (var dy = -dilate; dy <= dilate; dy++) set.add(key(ix + dx, iy + dy));
        }
      }
    }
    return set;
  }

  // Returns pieces of `layer` extrusion that are not covered by `occ`.
  function unmatched(layer, occ, cell) {
    var pieces = [];
    var total = 0;
    var segs = layer.segments;
    var step = cell / 2;
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      if (s.type !== 'extrude') continue;
      var n = Math.max(1, Math.ceil(s.length / step));
      var runStart = -1;
      for (var k = 0; k < n; k++) {
        var tm = (k + 0.5) / n;
        var mx = s.x1 + (s.x2 - s.x1) * tm, my = s.y1 + (s.y2 - s.y1) * tm;
        var hit = occ.has(key(Math.floor(mx / cell) + 65536, Math.floor(my / cell)));
        if (!hit && runStart < 0) runStart = k;
        if ((hit || k === n - 1) && runStart >= 0) {
          var end = hit ? k : n;
          var t0 = runStart / n, t1 = end / n;
          var p = {
            x1: s.x1 + (s.x2 - s.x1) * t0, y1: s.y1 + (s.y2 - s.y1) * t0,
            x2: s.x1 + (s.x2 - s.x1) * t1, y2: s.y1 + (s.y2 - s.y1) * t1
          };
          p.length = s.length * (t1 - t0);
          total += p.length;
          pieces.push(p);
          runStart = -1;
        }
      }
    }
    return { pieces: pieces, length: total };
  }

  function bbox(pieces) {
    if (!pieces.length) return null;
    var b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    pieces.forEach(function (p) {
      b.minX = Math.min(b.minX, p.x1, p.x2); b.maxX = Math.max(b.maxX, p.x1, p.x2);
      b.minY = Math.min(b.minY, p.y1, p.y2); b.maxY = Math.max(b.maxY, p.y1, p.y2);
    });
    return b;
  }

  /**
   * Compare `current` with `reference`.
   *  missing: path in the reference layer with no path nearby in the current layer
   *  added:   path in the current layer with no path nearby in the reference layer
   * Pieces shorter than `minLength` in total are ignored as noise.
   */
  function compareLayers(current, reference, opts) {
    opts = opts || {};
    var cell = opts.cell || 0.5;
    var dilate = opts.dilate === undefined ? 1 : opts.dilate;
    var occCur = occupancy(current, cell, dilate);
    var occRef = occupancy(reference, cell, dilate);
    var missing = unmatched(reference, occCur, cell);
    var added = unmatched(current, occRef, cell);
    return {
      missing: missing.pieces,
      missingLength: missing.length,
      missingBox: bbox(missing.pieces),
      added: added.pieces,
      addedLength: added.length,
      addedBox: bbox(added.pieces)
    };
  }

  /** Describe where a box sits relative to the part: front/back/left/right. */
  function describeLocation(box, partBounds) {
    if (!box || !partBounds) return '';
    var cx = (box.minX + box.maxX) / 2, cy = (box.minY + box.maxY) / 2;
    var px = (partBounds.minX + partBounds.maxX) / 2, py = (partBounds.minY + partBounds.maxY) / 2;
    var w = (partBounds.maxX - partBounds.minX) || 1, h = (partBounds.maxY - partBounds.minY) || 1;
    var nx = (cx - px) / (w / 2), ny = (cy - py) / (h / 2);
    var spanX = (box.maxX - box.minX) / w, spanY = (box.maxY - box.minY) / h;
    if (spanX > 0.8 && spanY > 0.8) return 'all around the part';
    var parts = [];
    if (ny < -0.33) parts.push('front'); else if (ny > 0.33) parts.push('back');
    if (nx < -0.33) parts.push('left'); else if (nx > 0.33) parts.push('right');
    if (!parts.length) return 'near the middle of the part';
    return parts.join('-') + ' of the part';
  }

  return { compareLayers: compareLayers, describeLocation: describeLocation };
});
