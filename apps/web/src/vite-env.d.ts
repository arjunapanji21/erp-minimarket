/// <reference types="vite/client" />

/** Versi dari apps/web/package.json (di-inject Vite). */
declare const __APP_VERSION__: string

interface ImportMetaEnv {
  readonly VITE_ELECTRIC_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module 'sql.js/dist/sql-wasm.wasm?url' {
  const url: string
  export default url
}
