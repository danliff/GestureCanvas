/// <reference types="vite/client" />

/** same-origin folder of the versioned MediaPipe WASM runtime (vite.config.ts) */
declare const __MP_WASM_PATH__: string;
/** byte sizes of runtime assets, for accurate loading progress (vite.config.ts) */
declare const __MP_ASSET_BYTES__: {
  vision_wasm_internal: number;
  vision_wasm_module_internal: number;
  model: number;
};
