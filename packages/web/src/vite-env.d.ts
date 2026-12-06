/// <reference types="vite/client" />

declare module '*.md?raw' {
  const content: string;
  export default content;
}

interface ImportMetaEnv {
  readonly DEV: boolean;
  readonly VITE_BYOK_PROXY?: string;
  readonly VITE_API_BASE?: string;
  readonly VITE_WS_URL?: string;
  readonly VITE_GOOGLE_CLIENT_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/**
 * Vite `define` (P113 D4). The config sets it from `git rev-parse`. Vitest
 * defines the same sha. A failed git read, or a missing define, is absent, and
 * `buildStampFrom` falls back to `"dev"`.
 */
declare const __CONQUARROW_BUILD__: string | undefined;
