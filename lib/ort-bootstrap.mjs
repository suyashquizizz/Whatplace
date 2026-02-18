/**
 * Load ONNX Runtime (WASM-only build) and expose as window.ort for offscreen.js.
 * Uses ort-wasm-simd-threaded.mjs (no jsep) so dynamic import resolves from lib/.
 */
import ort from './ort.wasm.min.mjs';

ort.env.wasm.numThreads = 1;
if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL) {
  ort.env.wasm.wasmPaths = chrome.runtime.getURL('lib/');
}
window.ort = ort;
