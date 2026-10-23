/// <reference types="vite/client" />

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
