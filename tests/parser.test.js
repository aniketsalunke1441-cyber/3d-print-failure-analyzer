// Unit tests for the G-code parser. Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const P = require('../js/gcode-parser.js');
const Gen = require('../js/sample-generator.js');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'samples', f), 'utf8');
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('hand-written test file: three layers at the right heights', () => {
  const r = P.parse(read('test-squares.gcode'));
  assert.equal(r.layers.length, 3);
  assert.deepEqual(r.layers.map((l) => l.z), [0.2, 0.4, 0.6]);
  close(r.layers[0].height, 0.2);
  assert.equal(r.stats.firstLayerHeight, 0.2);
  assert.equal(r.stats.typicalLayerHeight, 0.2);
});

test('z-hop travel does not create an extra layer', () => {
  const r = P.parse(read('test-squares.gcode'));
  assert.ok(!r.layers.some((l) => Math.abs(l.z - 0.6) < 1e-6 && l.index === 1));
  // the hop travel (line 20) is stored in layer 1 as a travel
  const hop = r.layers[0].segments.find((s) => s.line === 20);
  assert.ok(hop, 'travel from z-hop kept in layer 1');
  assert.equal(hop.type, 'travel');
});

test('extrusions and travels are classified and keep their source line', () => {
  const r = P.parse(read('test-squares.gcode'));
  const L1 = r.layers[0];
  const front = L1.segments.find((s) => s.line === 14);
  assert.equal(front.type, 'extrude');
  assert.equal(front.raw, 'G1 X30 Y10 E0.8 F1500 ; front edge');
  close(front.length, 20);
  close(front.e, 0.8);
  const firstTravel = L1.segments.find((s) => s.line === 13);
  assert.equal(firstTravel.type, 'travel');
  close(L1.extrudeLength, 90); // 4 x 20 mm square + 10 mm inner line
});

test('retraction is recorded and absolute E after a retraction is handled', () => {
  const r = P.parse(read('test-squares.gcode'));
  const L1 = r.layers[0];
  assert.equal(r.stats.retractions, 1);
  assert.equal(L1.retractions.filter((x) => x.kind === 'retract').length, 1);
  const inner = L1.segments.find((s) => s.line === 23);
  close(inner.e, 0.4); // E3.2 -> E3.6 after unretract back to 3.2
});

test('G92 E0 reset and relative G91 moves', () => {
  const r = P.parse(read('test-squares.gcode'));
  const L2 = r.layers[1];
  assert.equal(L2.segments.filter((s) => s.type === 'extrude').length, 4);
  close(L2.extrudedE, 3.2);
  const L3 = r.layers[2];
  const rel = L3.segments.filter((s) => s.line >= 38 && s.line <= 41);
  assert.equal(rel.length, 4);
  rel.forEach((s) => { assert.equal(s.type, 'extrude'); close(s.length, 20); close(s.e, 0.8); });
});

test('G2 arc is split into chords that end at the requested point', () => {
  const r = P.parse(read('test-squares.gcode'));
  const arc = r.layers[2].segments.filter((s) => s.arc);
  assert.ok(arc.length >= 10);
  const last = arc[arc.length - 1];
  close(last.x2, 20); close(last.y2, 28);
  const total = arc.reduce((a, s) => a + s.length, 0);
  assert.ok(Math.abs(total - Math.PI * 8) < 0.2, 'half circle of radius 8 is about 25.1 mm, got ' + total);
  // clockwise from (20,12) around centre (20,20) to (20,28) passes through x < 20 (the left side)
  assert.ok(arc.some((s) => s.x2 < 13), 'G2 goes clockwise (via the left side)');
  close(arc.reduce((a, s) => a + s.e, 0), 1.0);
});

test('comments, line numbers, checksums and parentheses are ignored safely', () => {
  const g = [
    '; full comment line',
    'N1 G90*12',
    'N2 M83 ; relative E',
    'G1 Z0.3 (lift) F600',
    'G1 X5 Y0 E1 ; draw',
    'g1 x5 y5 e1 ; lowercase',
    ';G1 X100 Y100 E5 commented out move',
  ].join('\n');
  const r = P.parse(g);
  assert.equal(r.layers.length, 1);
  assert.equal(r.layers[0].segments.length, 2);
  close(r.layers[0].z, 0.3);
  close(r.layers[0].extrudeLength, 10);
});

test('M82 vs M83 extrusion modes', () => {
  const abs = P.parse('G90\nM82\nG92 E0\nG1 Z0.2\nG1 X10 E1\nG1 X20 E2\n');
  close(abs.layers[0].segments[1].e, 1);
  const rel = P.parse('G90\nM83\nG1 Z0.2\nG1 X10 E1\nG1 X20 E1\n');
  close(rel.layers[0].segments[1].e, 1);
});

test('inch units (G20) are converted to millimetres', () => {
  const r = P.parse('G20\nG90\nM83\nG1 Z0.01\nG1 X1 E0.01\n');
  close(r.layers[0].segments[0].length, 25.4);
  close(r.layers[0].z, 0.254);
});

test('file with no extrusion warns instead of crashing', () => {
  const r = P.parse('G28\nG0 X10 Y10\nM84\n');
  assert.equal(r.layers.length, 0);
  assert.ok(r.warnings.some((w) => /No extrusion/.test(w)));
  const empty = P.parse('');
  assert.equal(empty.layers.length, 0);
});

test('findLayerForHeight returns the layer that contains the height', () => {
  const r = P.parse(read('test-squares.gcode'));
  assert.equal(P.findLayerForHeight(r.layers, 0.05), 0);
  assert.equal(P.findLayerForHeight(r.layers, 0.3), 1);
  assert.equal(P.findLayerForHeight(r.layers, 0.4), 1);
  assert.equal(P.findLayerForHeight(r.layers, 0.41), 2);
  assert.equal(P.findLayerForHeight(r.layers, 99), 2);
  assert.equal(P.findLayerForHeight([], 1), -1);
});

test('explainSegment gives plain English for both move types', () => {
  const r = P.parse(read('test-squares.gcode'));
  const segs = r.layers[0].segments;
  assert.match(P.explainSegment(segs.find((s) => s.type === 'extrude')), /^Print move/);
  assert.match(P.explainSegment(segs.find((s) => s.type === 'travel')), /^Travel move.*without pushing filament/);
});

test('slicer feature labels (;TYPE:) are attached to segments', () => {
  const r = P.parse(Gen.generatePencilHolder({ gap: false }));
  const feats = new Set(r.layers[60].segments.map((s) => s.feature));
  assert.ok(feats.has('WALL-OUTER') && feats.has('WALL-INNER'));
});

test('pencil holder samples: 300 layers, gap only in the broken file near 10 mm', () => {
  const normal = P.parse(read('pencil-holder-normal.gcode'));
  const broken = P.parse(read('pencil-holder-gap.gcode'));
  assert.equal(normal.layers.length, 300);
  assert.equal(broken.layers.length, 300);
  const i = P.findLayerForHeight(broken.layers, 10);
  assert.equal(i, 49);
  close(broken.layers[i].z, 10);
  // the normal file has identical wall length at layers 45 and 49
  close(normal.layers[49].extrudeLength, normal.layers[45].extrudeLength, 1e-3);
  // the broken file is missing wall length at layer 49 but not at 45 or 60
  assert.ok(broken.layers[49].extrudeLength < normal.layers[49].extrudeLength - 30);
  close(broken.layers[45].extrudeLength, normal.layers[45].extrudeLength, 1e-3);
  close(broken.layers[60].extrudeLength, normal.layers[60].extrudeLength, 1e-3);
  // the missing part is at the front (low Y)
  const travelsAcrossFront = broken.layers[49].segments.filter((s) => s.type === 'travel' && s.y1 < 85 && s.y2 < 85);
  assert.ok(travelsAcrossFront.length > 0);
});

test('samples on disk match the generator (regenerate with tools/generate-samples.js)', () => {
  assert.equal(read('pencil-holder-normal.gcode'), Gen.generatePencilHolder({ gap: false }));
  assert.equal(read('pencil-holder-gap.gcode'), Gen.generatePencilHolder({ gap: true }));
});

test('progress callback reaches 100%', () => {
  const seen = [];
  P.parse(read('pencil-holder-normal.gcode'), { onProgress: (f) => seen.push(f) });
  assert.ok(seen.length > 10);
  assert.equal(seen[seen.length - 1], 1);
});
