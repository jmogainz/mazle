#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(SELF), '..');
const WASM_JS = path.join(ROOT, 'src/wasm/generator/mazle_generator.js');
const WASM_BIN = path.join(ROOT, 'src/wasm/generator/mazle_generator_bg.wasm');
const LOG = '/tmp/mazle-dev-puzzle-seed.log';

function log(message) {
  try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${message}\n`); } catch {}
}

async function loadEnv() {
  const { createRequire } = await import('node:module');
  const require = createRequire(path.join(ROOT, 'package.json'));
  const { loadEnvConfig } = require('@next/env');
  loadEnvConfig(ROOT, true, { info() {}, error() {} });
}

async function worker(dates) {
  await loadEnv();
  const { initSync, generate } = await import(WASM_JS);
  initSync({ module: fs.readFileSync(WASM_BIN) });
  const { createRequire } = await import('node:module');
  const require = createRequire(path.join(ROOT, 'package.json'));
  const { Client } = require('pg');
  const db = new Client({ connectionString: process.env.DB_URL });
  await db.connect();
  try {
    for (const date of dates) {
      try {
        const puzzle = generate(date);
        const payload = typeof puzzle === 'string' ? JSON.parse(puzzle) : puzzle;
        await db.query(
          'insert into daily_puzzles(date,seed,puzzle_blob) values ($1::date,$2,$3::jsonb) on conflict (date) do nothing',
          [date, date, JSON.stringify(payload)]
        );
        log(`seeded ${date}`);
      } catch (error) {
        log(`failed ${date} ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
      }
    }
  } finally {
    await db.end();
  }
}

async function main() {
  await loadEnv();
  const { createRequire } = await import('node:module');
  const require = createRequire(path.join(ROOT, 'package.json'));
  const { Client } = require('pg');
  const launch = fs.readFileSync(path.join(ROOT, 'src/game/puzzleGenerator.ts'), 'utf8')
    .match(/LAUNCH_DATE_NY = '(\d{4}-\d{2}-\d{2})'/)?.[1];
  if (!launch || !process.env.DB_URL) throw new Error('launch date or DB_URL missing');
  const db = new Client({ connectionString: process.env.DB_URL });
  await db.connect();
  let existing;
  try {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    const windowDays = Math.max(1, Math.min(120, Number(process.env.DEV_PUZZLE_SEED_DAYS ?? 30)));
    const windowStartDate = new Date(`${today}T12:00:00Z`);
    windowStartDate.setUTCDate(windowStartDate.getUTCDate() - (windowDays - 1));
    const windowStart = windowStartDate.toISOString().slice(0, 10);
    const start = windowStart < launch ? launch : windowStart;
    const result = await db.query(
      "select to_char(date,'YYYY-MM-DD') as day from daily_puzzles where date >= $1::date and date <= $2::date",
      [start, today]
    );
    existing = new Set(result.rows.map(row => row.day));
    const missing = [];
    const end = new Date(`${today}T12:00:00Z`);
    for (const cursor = new Date(`${start}T12:00:00Z`); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
      const day = cursor.toISOString().slice(0, 10);
      if (!existing.has(day)) missing.push(day);
    }
    if (!missing.length) {
      log('up-to-date');
      return;
    }
    missing.sort().reverse();
    const workers = Math.max(1, Math.min(10, os.cpus().length - 2));
    log(`starting ${workers} workers for ${missing.length} missing dates`);
    const buckets = Array.from({ length: workers }, () => []);
    missing.forEach((day, index) => buckets[index % workers].push(day));
    const children = buckets
      .filter(bucket => bucket.length)
      .map(bucket => new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [SELF, '--worker', ...bucket], {
          cwd: ROOT,
          env: process.env,
          stdio: 'ignore',
        });
        child.on('error', reject);
        child.on('exit', code => code === 0 ? resolve() : reject(new Error(`worker exited ${code}`)));
      }));
    await Promise.all(children);
    log('complete');
  } finally {
    await db.end();
  }
}

if (process.argv[2] === '--worker') {
  await worker(process.argv.slice(3));
} else {
  main().catch(error => {
    log(`fatal ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
