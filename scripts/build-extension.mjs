// Собирает unpacked-расширение Chrome (Manifest V3) в dist/extension.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { build } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const extensionRoot = resolve(root, 'src/extension')
const outDir = resolve(root, 'dist/extension')
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))

// Панель, devtools page и service worker: ES-модули.
await build({
  root: extensionRoot,
  configFile: false,
  base: './',
  publicDir: resolve(extensionRoot, 'public'),
  plugins: [vue()],
  logLevel: 'warn',
  build: {
    outDir,
    emptyOutDir: true,
    target: 'chrome116',
    rollupOptions: {
      input: {
        panel: resolve(extensionRoot, 'panel.html'),
        devtools: resolve(extensionRoot, 'devtools.html'),
        background: resolve(extensionRoot, 'background.ts'),
      },
      output: {
        entryFileNames: chunk => chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js',
      },
    },
  },
})

// Content script объявлен в manifest и обязан быть классическим скриптом без import.
await build({
  root: extensionRoot,
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  build: {
    outDir,
    emptyOutDir: false,
    target: 'chrome116',
    lib: {
      entry: resolve(extensionRoot, 'content.ts'),
      formats: ['iife'],
      name: 'EndgeDevtoolsContent',
      fileName: () => 'content.js',
    },
  },
})

const manifestPath = resolve(outDir, 'manifest.json')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
// Chrome принимает только числовую version; полная версия пакета — в version_name.
manifest.version = String(pkg.version).split('-')[0]
manifest.version_name = pkg.version
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
console.log(`Endge DevTools extension ${pkg.version}: ${outDir}`)
