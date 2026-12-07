/* Web Worker: parses G-code off the main thread so large files never freeze the page. */
/* global importScripts, GcodeParser, self */
importScripts('gcode-parser.js');

self.onmessage = function (ev) {
  var msg = ev.data || {};
  if (msg.type !== 'parse') return;
  try {
    var last = -1;
    var result = GcodeParser.parse(msg.text, {
      onProgress: function (f) {
        var pct = Math.floor(f * 100);
        if (pct !== last) { last = pct; self.postMessage({ type: 'progress', value: f }); }
      }
    });
    self.postMessage({ type: 'done', result: result });
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err && err.message || err) });
  }
};
