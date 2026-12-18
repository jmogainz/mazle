/**
 * Dedicated Web Worker for WASM puzzle generation.
 *
 * Runs WASM generation off the main thread to prevent UI freezing.
 * A coordinator ranks deterministic batches from independent WASM instances.
 */

// Worker message types
interface GenerateRequest {
  type: 'generate';
  id: number;
  seed: string;
  startBatch?: number;
  closenessThreshold?: number;
}

interface InitRequest {
  type: 'init';
}

type WorkerRequest = GenerateRequest | InitRequest;

interface GenerateResponse {
  type: 'generated';
  id: number;
  puzzle: unknown;
  elapsed: number;
}

interface ErrorResponse {
  type: 'error';
  id: number;
  error: string;
}

interface ReadyResponse {
  type: 'ready';
  version: string;
}

interface LogResponse {
  type: 'log';
  level: 'log' | 'info' | 'warn' | 'error';
  args: unknown[];
}

type WorkerResponse = GenerateResponse | ErrorResponse | ReadyResponse | LogResponse;

// Forward worker console logs to main thread so Rust panics are visible.
(function proxyConsole() {
  const levels: Array<LogResponse['level']> = ['log', 'info', 'warn', 'error'];
  for (const level of levels) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      try {
        self.postMessage({ type: 'log', level, args } satisfies LogResponse);
      } catch {
        // ignore
      }
      original(...args);
    };
  }
})();

// WASM module state
let wasm: typeof import('../wasm/generator/mazle_generator') | null = null;
let initialized = false;

// Start child workers only for actual local generation. Merely checking
// generator status or using the HTTP backend needs no pool.
let compiled: WebAssembly.Module;
let usePool = typeof Worker !== 'undefined' && navigator.hardwareConcurrency > 1;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
const pool: Worker[] = [];

function disposePool() {
  for (const worker of pool) worker.terminate();
  pool.length = 0;
}

function send(worker: Worker, data: WebAssembly.Module | Uint8Array): Promise<Uint8Array> {
  // Cover silent worker exits as well as initialization failures.
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<Uint8Array>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('WASM search worker timeout')), 5000);
    worker.onmessage = event => resolve(event.data);
    worker.onerror = event => {
      event.preventDefault();
      reject(new Error(event.message || 'WASM search worker failed'));
    };
    worker.onmessageerror = () => reject(new Error('Invalid WASM search message'));
    worker.postMessage(data);
  }).finally(() => clearTimeout(timer));
}

async function preparePool() {
  clearTimeout(idleTimer);
  if (pool.length) return;
  const start = performance.now();
  const count = Math.min(navigator.hardwareConcurrency, 14);
  for (let i = 0; i < count; i++) {
    pool.push(new Worker(new URL('./searchWorker.ts', import.meta.url), { type: 'module' }));
  }
  await Promise.all(pool.map(worker => send(worker, compiled)));
  console.log('[Worker] Search pool ready', count, performance.now() - start);
}

async function dispatch(jobs: Uint8Array[]) {
  const results = new Array<Uint8Array>(jobs.length);
  let next = 0;
  // Workers take the next available job. Return results in stream order
  // even when a later restart finishes before an earlier one.
  await Promise.all(pool.map(async worker => {
    while (next < jobs.length) {
      const index = next++;
      results[index] = await send(worker, jobs[index]);
    }
  }));
  return results;
}

async function initialize(): Promise<void> {
  if (initialized) return;

  try {
    console.log('[Worker] Loading WASM module...');
    const loadStart = performance.now();

    // Dynamic import of the WASM module
    wasm = await import('../wasm/generator/mazle_generator');
    const url = new URL('../wasm/generator/mazle_generator_bg.wasm', import.meta.url);
    const binary = await fetch(url);
    if (!binary.ok) throw new Error(`WASM load failed (${binary.status})`);
    compiled = await WebAssembly.compile(await binary.arrayBuffer());
    wasm.initSync({ module: compiled });

    const loadElapsed = performance.now() - loadStart;
    console.log(`[Worker] WASM loaded in ${loadElapsed.toFixed(0)}ms`);

    initialized = true;

    const response: ReadyResponse = {
      type: 'ready',
      version: wasm.getVersion(),
    };
    self.postMessage(response);

    console.log(`[Worker] Ready (v${response.version})`);
  } catch (error) {
    console.error('[Worker] Initialization failed:', error);
    const response: ErrorResponse = {
      type: 'error',
      id: -1,
      error: error instanceof Error ? error.message : String(error),
    };
    self.postMessage(response);
  }
}

/**
 * Generate a puzzle with the same fallback when subworkers are unavailable.
 */
async function generate(
  id: number,
  seed: string,
  startBatch?: number,
  closenessThreshold?: number
): Promise<void> {
  if (!wasm || !initialized) {
    const response: ErrorResponse = {
      type: 'error',
      id,
      error: 'Worker not initialized',
    };
    self.postMessage(response);
    return;
  }

  try {
    console.log(`[Worker] Generating puzzle for seed: ${seed}`);
    const startTime = performance.now();

    let puzzle;
    const shouldUseConfig =
      closenessThreshold !== undefined || (startBatch !== undefined && startBatch > 0);

    if (usePool) {
      try {
        await preparePool();
        puzzle = await wasm.generateParallel(seed, shouldUseConfig ? startBatch ?? 0 : 0, dispatch);
        idleTimer = setTimeout(disposePool, 30000);
      } catch (error) {
        disposePool();
        usePool = false;
        console.warn('[Worker] Retrying with one WASM instance', String(error));
      }
    }
    if (!usePool && shouldUseConfig) {
      // Create config object matching Rust's GenerationConfig
      const config: Record<string, unknown> = {
        // Default other values as they aren't exposed yet
        targetPsychologyScore: 2000,
        parallel: false, // Worker is single-threaded
        startBatch: startBatch ?? 0,
      };

      if (closenessThreshold !== undefined) {
        config.closenessThreshold = closenessThreshold;
      }

      puzzle = wasm.generateWithConfig(seed, config);
    } else if (!usePool) {
      puzzle = wasm.generateIce(seed);
    }

    const elapsed = performance.now() - startTime;
    console.log(`[Worker] Generated in ${elapsed.toFixed(0)}ms`);

    const response: GenerateResponse = {
      type: 'generated',
      id,
      puzzle,
      elapsed,
    };
    self.postMessage(response);
  } catch (error) {
    console.error('[Worker] Generation failed:', error);
    const response: ErrorResponse = {
      type: 'error',
      id,
      error:
        error instanceof Error
          ? `${error.message}${error.stack ? `\n${error.stack}` : ''}`
          : String(error),
    };
    self.postMessage(response);
  }
}

// Serialize requests because generation now yields between batches.
const ready = initialize();
let queue = ready;
self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { data } = event;

  switch (data.type) {
    case 'init':
      await ready;
      break;
    case 'generate':
      queue = queue.then(() => generate(data.id, data.seed, data.startBatch, data.closenessThreshold));
      break;
  }
};
