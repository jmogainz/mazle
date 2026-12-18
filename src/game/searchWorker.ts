// Each job is independent. Share only the compiled module with the
// coordinator, never mutable WASM memory or RNG state.
import { initSync, runSearchJob } from '../wasm/generator/mazle_generator';

self.onmessage = ({ data }: MessageEvent<WebAssembly.Module | Uint8Array>) => {
  if (data instanceof WebAssembly.Module) {
    initSync({ module: data });
    self.postMessage(null);
  } else {
    self.postMessage(runSearchJob(data));
  }
};
