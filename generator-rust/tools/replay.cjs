// Node 25. Evaluate the repository's own ice movement functions in memory.
// Resolve the four local TypeScript files as one module, without editing them.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { stripTypeScriptTypes } = require("node:module");
const { join } = require("node:path");

const source = ["types", "movement/types", "movement/configs/ice", "movement/simulateMove"]
  .map(file => readFileSync(join(__dirname, "../../src/game", file + ".ts"), "utf8"))
  .join("\n").replace(/^import .*;$/gm, "");
const moduleText = stripTypeScriptTypes(source, { mode: "transform" });

async function main() {
  const { simulateMove, getAllDirections, iceMovementConfig, positionKey } =
    await import("data:text/javascript," + encodeURIComponent(moduleText));
  for (const file of process.argv.slice(2)) {
    const pack = JSON.parse(readFileSync(file));
    for (const { seed, puzzle } of pack) {
      const { tiles, start, goal, width, height, solutionPath } = puzzle;
      const next = p => getAllDirections()
        .map(d => simulateMove(tiles, p, d, width, height, iceMovementConfig))
        .filter(m => m.valid).map(m => m.pos);
      const queue = [start];
      const dist = new Map([[positionKey(start), 0]]);
      const ways = new Map([[positionKey(start), 1]]);
      for (const p of queue) {
        const here = positionKey(p);
        const depth = dist.get(here) + 1;
        for (const q of next(p)) {
          const key = positionKey(q);
          if (!dist.has(key)) {
            queue.push(q);
            dist.set(key, depth);
            ways.set(key, 0);
          }
          if (dist.get(key) === depth) ways.set(key, ways.get(key) + ways.get(here));
        }
      }
      assert.equal(dist.get(positionKey(goal)), 10, seed);
      assert.equal(ways.get(positionKey(goal)), 1, seed);
      assert.deepEqual(solutionPath[0], start);
      for (let i = 1; i <= 10; i++) {
        assert(next(solutionPath[i - 1]).some(q => positionKey(q) === positionKey(solutionPath[i])), seed);
      }
      assert.deepEqual(solutionPath[10], goal);
    }
    console.log(file, pack.length, "unique tens replayed with client movement");
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
