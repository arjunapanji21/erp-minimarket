import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, searchForWorkspaceRoot } from 'vite'

const rootDir = path.dirname(fileURLToPath(import.meta.url))
const monorepoRoot = path.resolve(rootDir, '../..')
const uiSrc = path.resolve(monorepoRoot, 'packages/ui/src')
const sharedSrc = path.resolve(monorepoRoot, 'packages/shared/src')
const licenseCoreSrc = path.resolve(monorepoRoot, 'packages/license-core/src')

const reactPkg = path.resolve(rootDir, 'node_modules/react')
const reactDomPkg = path.resolve(rootDir, 'node_modules/react-dom')

const appVersion = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'),
).version as string

// https://vite.dev/config/
export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  plugins: [react(), tailwindcss()],
  resolve: {
    // Force a single React instance across the app, @starter/ui source, and
    // nested peers (vaul / radix). Without this, pnpm can wire packages/ui →
    // react@X and apps/web → react@Y, which triggers Invalid hook call.
    dedupe: ['react', 'react-dom'],
    // Prefer source paths for workspace packages so Vite does not depend on a
    // momentarily-missing pnpm symlink (common mid-install / lockfile churn).
    alias: [
      { find: /^react$/, replacement: reactPkg },
      { find: /^react-dom$/, replacement: reactDomPkg },
      { find: /^@\//, replacement: `${path.resolve(rootDir, 'src')}/` },
      {
        find: '@starter/ui/utils',
        replacement: path.resolve(uiSrc, 'lib/utils.ts'),
      },
      {
        find: /^@starter\/ui\/hooks\/(.+)$/,
        replacement: path.resolve(uiSrc, 'hooks/$1.ts'),
      },
      {
        find: /^@starter\/ui\/styles\/(.+)$/,
        replacement: path.resolve(uiSrc, 'styles/$1'),
      },
      {
        find: /^@starter\/ui\/(.+)$/,
        replacement: path.resolve(uiSrc, 'components/$1.tsx'),
      },
      {
        find: '@starter/ui',
        replacement: path.resolve(uiSrc, 'index.ts'),
      },
      {
        find: '@starter/shared',
        replacement: path.resolve(sharedSrc, 'index.ts'),
      },
      {
        find: '@starter/license-core',
        replacement: path.resolve(licenseCoreSrc, 'index.ts'),
      },
    ],
  },
  clearScreen: false,
  server: {
    // Bind IPv4 explicitly. Default Vite-on-macOS often listens on ::1 only;
    // WKWebView/Tauri then hits 127.0.0.1 → blank window.
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    hmr: { host: "127.0.0.1" },
    fs: {
      allow: [searchForWorkspaceRoot(rootDir), monorepoRoot],
    },
  },
  // Hanya TAURI_ENV_* (metadata build). Jangan `TAURI_` — itu membocorkan
  // TAURI_SIGNING_PRIVATE_KEY ke import.meta.env / bundle klien (GHSA-2rcp-jvr4-r259).
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    target: process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome105' : 'safari13',
    minify: !process.env.TAURI_ENV_DEBUG,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
    // Perf Fase 7: pecah vendor berat agar chunk POS/dashboard lebih kecil.
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/recharts') || id.includes('node_modules/victory-vendor')) {
            return 'charts'
          }
          if (id.includes('node_modules/xlsx') || id.includes('node_modules/exceljs')) {
            return 'xlsx'
          }
          if (id.includes('node_modules/framer-motion') || id.includes('node_modules/gsap')) {
            return 'motion'
          }
          return undefined
        },
      },
    },
  },
  optimizeDeps: {
    // Prebundle CJS/UMD sql.js so Vite can provide a usable default export.
    // Prebundle vaul (and React) against the deduped app React so the drawer
    // does not pull packages/ui's nested react@different-patch.
    include: ['sql.js', 'react', 'react-dom', 'vaul'],
    // Keep workspace TS/TSX source out of the dep optimizer.
    exclude: ['@starter/ui', '@starter/shared', '@starter/license-core'],
  },
})
