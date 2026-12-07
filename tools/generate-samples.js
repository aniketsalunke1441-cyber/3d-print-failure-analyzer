#!/usr/bin/env node
// Writes the synthetic pencil-holder samples into samples/.
// Usage: node tools/generate-samples.js
const fs = require('fs');
const path = require('path');
const gen = require('../js/sample-generator.js');
const dir = path.join(__dirname, '..', 'samples');
fs.writeFileSync(path.join(dir, 'pencil-holder-normal.gcode'), gen.generatePencilHolder({ gap: false }));
fs.writeFileSync(path.join(dir, 'pencil-holder-gap.gcode'), gen.generatePencilHolder({ gap: true }));
console.log('Wrote samples/pencil-holder-normal.gcode and samples/pencil-holder-gap.gcode');
