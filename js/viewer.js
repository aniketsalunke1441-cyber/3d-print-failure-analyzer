/*
 * LayerViewer: draws one layer of the planned toolpath on a 2D canvas.
 * Solid lines = extrusion (plastic is meant to be laid).
 * Dashed lines = travel (nozzle moves without pushing filament).
 * Y points up like on the printer; the front of the bed (-Y) is at the bottom.
 */
(function (root) {
  'use strict';

  var COLORS = {
    plate: '#1f2a33',
    grid: 'rgba(255,255,255,0.05)',
    gridMajor: 'rgba(255,255,255,0.10)',
    extrude: '#ffb000',
    travel: '#8fb8de',
    ghost: 'rgba(255,255,255,0.16)',
    retract: '#ff6b6b',
    missing: '#ff4d8d',
    added: '#3ddc97',
    common: 'rgba(255,176,0,0.35)',
    select: '#ffffff',
    nozzle: '#ffffff',
    label: 'rgba(255,255,255,0.55)'
  };

  function LayerViewer(canvas, opts) {
    opts = opts || {};
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.interactive = opts.interactive !== false;
    this.onSelect = opts.onSelect || function () {};
    this.onViewChange = opts.onViewChange || function () {};
    this.data = null;
    this.layer = null;
    this.prevLayer = null;
    this.options = { showTravel: true, showRetract: true, ghost: false, compact: !!opts.compact };
    this.diff = null; // { missing, added } pieces from LayerCompare
    this.selected = null;
    this.limit = null; // replay: draw only the first N segments
    this.fitBounds = null;
    this.scale = 1; this.ox = 0; this.oy = 0;
    this.cssW = 0; this.cssH = 0; this.dpr = 1;
    this._pointers = new Map();
    this._raf = 0;
    this.resize();
    if (this.interactive) this._bind();
    var self = this;
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(function () { self.resize(); self.render(); });
      this._ro.observe(canvas.parentElement || canvas);
    }
  }

  LayerViewer.COLORS = COLORS;

  LayerViewer.prototype.resize = function () {
    var rect = this.canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return; // hidden: keep the last size
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.max(1, Math.round(rect.width)), h = Math.max(1, Math.round(rect.height));
    var changed = w !== this.cssW || h !== this.cssH;
    this.cssW = w; this.cssH = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.dpr = dpr;
    if (changed && this.fitBounds && !this._userMoved) this.fit();
  };

  LayerViewer.prototype.setBounds = function (b) {
    this.fitBounds = b;
    this._userMoved = false;
    this.fit();
  };

  LayerViewer.prototype.setLayer = function (layer, prevLayer) {
    this.layer = layer;
    this.prevLayer = prevLayer || null;
    this.limit = null;
    this.selected = null;
    this.render();
  };

  LayerViewer.prototype.fit = function () {
    var b = this.fitBounds;
    if (!b || !isFinite(b.minX)) return;
    var pad = this.options.compact ? 10 : 36;
    var bw = Math.max(1, b.maxX - b.minX), bh = Math.max(1, b.maxY - b.minY);
    this.scale = Math.min((this.cssW - pad * 2) / bw, (this.cssH - pad * 2) / bh);
    if (!isFinite(this.scale) || this.scale <= 0) this.scale = 1;
    var cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
    this.ox = this.cssW / 2 - cx * this.scale;
    this.oy = this.cssH / 2 + cy * this.scale;
    this._userMoved = false;
    this.render();
    this.onViewChange();
  };

  LayerViewer.prototype.toScreen = function (x, y) {
    return [this.ox + x * this.scale, this.oy - y * this.scale];
  };
  LayerViewer.prototype.toWorld = function (sx, sy) {
    return [(sx - this.ox) / this.scale, (this.oy - sy) / this.scale];
  };

  LayerViewer.prototype.zoomAt = function (factor, sx, sy) {
    if (sx === undefined) { sx = this.cssW / 2; sy = this.cssH / 2; }
    var w = this.toWorld(sx, sy);
    this.scale = Math.max(0.05, Math.min(2000, this.scale * factor));
    this.ox = sx - w[0] * this.scale;
    this.oy = sy + w[1] * this.scale;
    this._userMoved = true;
    this.render();
    this.onViewChange();
  };

  LayerViewer.prototype.copyView = function (other) {
    this.scale = other.scale;
    var k = this.cssW / (other.cssW || 1);
    this.scale = other.scale * k;
    this.ox = other.ox * k; this.oy = other.oy * k;
    this.render();
  };

  LayerViewer.prototype.requestRender = function () {
    var self = this;
    if (this._raf) return;
    this._raf = requestAnimationFrame(function () { self._raf = 0; self.render(); });
  };

  LayerViewer.prototype._grid = function (ctx) {
    var step = 10;
    if (this.scale * step < 12) step = 50;
    if (this.scale * step < 12) step = 100;
    var w0 = this.toWorld(0, this.cssH), w1 = this.toWorld(this.cssW, 0);
    var x0 = Math.floor(w0[0] / step) * step, y0 = Math.floor(w0[1] / step) * step;
    ctx.lineWidth = 1;
    for (var x = x0; x <= w1[0]; x += step) {
      var sx = Math.round(this.ox + x * this.scale) + 0.5;
      ctx.strokeStyle = (Math.round(x) % (step * 5) === 0) ? COLORS.gridMajor : COLORS.grid;
      ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, this.cssH); ctx.stroke();
    }
    for (var y = y0; y <= w1[1]; y += step) {
      var sy = Math.round(this.oy - y * this.scale) + 0.5;
      ctx.strokeStyle = (Math.round(y) % (step * 5) === 0) ? COLORS.gridMajor : COLORS.grid;
      ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(this.cssW, sy); ctx.stroke();
    }
  };

  function strokeSegs(ctx, segs, self, filter, max) {
    ctx.beginPath();
    var n = 0;
    var lim = max === null || max === undefined ? segs.length : Math.min(max, segs.length);
    for (var i = 0; i < lim; i++) {
      var s = segs[i];
      if (filter && !filter(s)) continue;
      ctx.moveTo(self.ox + s.x1 * self.scale, self.oy - s.y1 * self.scale);
      ctx.lineTo(self.ox + s.x2 * self.scale, self.oy - s.y2 * self.scale);
      n++;
    }
    if (n) ctx.stroke();
  }

  function isExtrude(s) { return s.type === 'extrude'; }
  function isTravel(s) { return s.type === 'travel'; }

  LayerViewer.prototype.render = function () {
    var ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = COLORS.plate;
    ctx.fillRect(0, 0, this.cssW, this.cssH);
    this._grid(ctx);
    if (!this.layer) return;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Line width roughly matches a 0.45 mm extrusion, clamped for readability.
    var lw = Math.max(1, Math.min(6, 0.45 * this.scale));

    if (this.options.ghost && this.prevLayer) {
      ctx.strokeStyle = COLORS.ghost;
      ctx.lineWidth = lw;
      ctx.setLineDash([]);
      strokeSegs(ctx, this.prevLayer.segments, this, isExtrude);
    }

    var segs = this.layer.segments;
    var limit = this.limit;

    if (this.diff) {
      // Overlay mode: shared path dimmed, differences highlighted.
      ctx.setLineDash([]);
      ctx.strokeStyle = COLORS.common;
      ctx.lineWidth = lw;
      strokeSegs(ctx, segs, this, isExtrude, limit);
      ctx.lineWidth = Math.max(3, lw * 1.6);
      ctx.strokeStyle = COLORS.missing;
      strokeSegs(ctx, this.diff.missing, this);
      ctx.strokeStyle = COLORS.added;
      strokeSegs(ctx, this.diff.added, this);
    } else {
      ctx.setLineDash([]);
      ctx.strokeStyle = COLORS.extrude;
      ctx.lineWidth = lw;
      strokeSegs(ctx, segs, this, isExtrude, limit);
    }

    if (this.options.showTravel) {
      ctx.strokeStyle = COLORS.travel;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      strokeSegs(ctx, segs, this, isTravel, limit);
      ctx.setLineDash([]);
    }

    if (this.options.showRetract && this.layer.retractions && !this.options.compact) {
      ctx.fillStyle = COLORS.retract;
      var r = 2.5;
      for (var i = 0; i < this.layer.retractions.length; i++) {
        var rt = this.layer.retractions[i];
        if (rt.kind !== 'retract') continue;
        if (limit !== null && limit !== undefined && limit < segs.length) {
          var lastLine = segs[Math.max(0, limit - 1)].line;
          if (rt.line > lastLine) continue;
        }
        var p = this.toScreen(rt.x, rt.y);
        ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2); ctx.fill();
      }
    }

    if (limit !== null && limit !== undefined && limit > 0 && segs.length) {
      var cur = segs[Math.min(limit, segs.length) - 1];
      var np = this.toScreen(cur.x2, cur.y2);
      ctx.strokeStyle = COLORS.nozzle; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(np[0], np[1], 6, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(np[0] - 10, np[1]); ctx.lineTo(np[0] + 10, np[1]);
      ctx.moveTo(np[0], np[1] - 10); ctx.lineTo(np[0], np[1] + 10); ctx.stroke();
    }

    if (this.selected) {
      var s = this.selected;
      var a = this.toScreen(s.x1, s.y1), b = this.toScreen(s.x2, s.y2);
      ctx.setLineDash(s.type === 'travel' ? [4, 4] : []);
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.lineWidth = Math.max(5, lw + 4);
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      ctx.strokeStyle = COLORS.select;
      ctx.lineWidth = Math.max(3, lw + 1);
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = COLORS.select;
      ctx.beginPath(); ctx.arc(a[0], a[1], 3, 0, Math.PI * 2); ctx.fill();
      // arrow head at the end shows direction of motion
      var ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      ctx.beginPath();
      ctx.moveTo(b[0], b[1]);
      ctx.lineTo(b[0] - 10 * Math.cos(ang - 0.4), b[1] - 10 * Math.sin(ang - 0.4));
      ctx.lineTo(b[0] - 10 * Math.cos(ang + 0.4), b[1] - 10 * Math.sin(ang + 0.4));
      ctx.closePath(); ctx.fill();
    }

    if (!this.options.compact) {
      ctx.fillStyle = COLORS.label;
      ctx.font = '12px "IBM Plex Sans", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Front of printer (−Y)', this.cssW / 2, this.cssH - 10);
      ctx.textAlign = 'left';
      ctx.save();
      ctx.translate(14, this.cssH / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText('Left (−X)', 0, 0);
      ctx.restore();
      // scale bar
      var mm = [1, 2, 5, 10, 20, 50, 100].find(function (m) { return m * this.scale >= 60; }, this) || 100;
      var px = mm * this.scale;
      var x0 = 16, y0 = this.cssH - 36;
      ctx.strokeStyle = COLORS.label; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + px, y0);
      ctx.moveTo(x0, y0 - 4); ctx.lineTo(x0, y0 + 4);
      ctx.moveTo(x0 + px, y0 - 4); ctx.lineTo(x0 + px, y0 + 4); ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillText(mm + ' mm', x0 + px / 2, y0 + 16);
    }
  };

  /** Find the segment closest to a screen point (within `tol` pixels). */
  LayerViewer.prototype.hitTest = function (sx, sy, tol) {
    if (!this.layer) return null;
    tol = tol || 8;
    var best = null, bestD = tol * tol;
    var segs = this.layer.segments;
    var lim = this.limit === null || this.limit === undefined ? segs.length : Math.min(this.limit, segs.length);
    for (var i = 0; i < lim; i++) {
      var s = segs[i];
      if (s.type === 'travel' && !this.options.showTravel) continue;
      var ax = this.ox + s.x1 * this.scale, ay = this.oy - s.y1 * this.scale;
      var bx = this.ox + s.x2 * this.scale, by = this.oy - s.y2 * this.scale;
      var dx = bx - ax, dy = by - ay;
      var l2 = dx * dx + dy * dy;
      var t = l2 ? Math.max(0, Math.min(1, ((sx - ax) * dx + (sy - ay) * dy) / l2)) : 0;
      var px = ax + t * dx - sx, py = ay + t * dy - sy;
      var d = px * px + py * py;
      // prefer extrusions slightly over travels at equal distance
      if (s.type === 'travel') d += 2;
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  };

  LayerViewer.prototype.select = function (seg) {
    this.selected = seg;
    this.render();
  };

  LayerViewer.prototype._bind = function () {
    var self = this, c = this.canvas;
    var down = null;
    var pinch = null;

    c.addEventListener('wheel', function (e) {
      e.preventDefault();
      var r = c.getBoundingClientRect();
      self.zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });

    c.addEventListener('pointerdown', function (e) {
      c.setPointerCapture(e.pointerId);
      self._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (self._pointers.size === 1) {
        down = { x: e.clientX, y: e.clientY, ox: self.ox, oy: self.oy, moved: false };
      } else if (self._pointers.size === 2) {
        var pts = Array.from(self._pointers.values());
        pinch = { d: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), scale: self.scale };
        down = null;
      }
    });

    c.addEventListener('pointermove', function (e) {
      if (!self._pointers.has(e.pointerId)) return;
      self._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && self._pointers.size === 2) {
        var pts = Array.from(self._pointers.values());
        var d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        var r = c.getBoundingClientRect();
        var mx = (pts[0].x + pts[1].x) / 2 - r.left, my = (pts[0].y + pts[1].y) / 2 - r.top;
        var target = pinch.scale * d / (pinch.d || 1);
        self.zoomAt(target / self.scale, mx, my);
        return;
      }
      if (!down) return;
      var dx = e.clientX - down.x, dy = e.clientY - down.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) down.moved = true;
      if (down.moved) {
        self.ox = down.ox + dx; self.oy = down.oy + dy;
        self._userMoved = true;
        c.style.cursor = 'grabbing';
        self.requestRender();
        self.onViewChange();
      }
    });

    function end(e) {
      var wasTap = down && !down.moved && self._pointers.size === 1;
      self._pointers.delete(e.pointerId);
      if (self._pointers.size < 2) pinch = null;
      c.style.cursor = '';
      if (wasTap && e.type === 'pointerup') {
        var r = c.getBoundingClientRect();
        var tol = e.pointerType === 'touch' ? 16 : 8;
        var seg = self.hitTest(e.clientX - r.left, e.clientY - r.top, tol);
        self.select(seg);
        self.onSelect(seg);
      }
      if (self._pointers.size === 0) down = null;
    }
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
  };

  root.LayerViewer = LayerViewer;
})(typeof window !== 'undefined' ? window : this);
