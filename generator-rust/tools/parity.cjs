// Compare every PuzzleData field, including path, diagnostics and batch.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");

const wasm = require(resolve(process.argv[2]));
const pack = JSON.parse(readFileSync(process.argv[3]));
for (const {seed, puzzle} of pack) {
  const start = performance.now();
  const generated = wasm.generateIceWithConfig(seed, {
    targetPsychologyScore: 2000, closenessThreshold: 1,
    startBatch: 0, parallel: true
  });
  console.log(seed, (performance.now() - start).toFixed(3), "ms");
  assert.deepStrictEqual(generated, puzzle);
}
console.log("All", pack.length, "puzzles match.");
