import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

// Библиотека: `@endge/devtools/vite` (только Node-код плагина) и `@endge/devtools/client` (браузерный клиент).
export default defineConfig({
  define: {
    __ENDGE_DEVTOOLS_VERSION__: JSON.stringify(pkg.version),
  },
  build: {
    outDir: 'dist/lib',
    emptyOutDir: true,
    target: 'es2022',
    minify: false,
    lib: {
      entry: {
        vite: 'src/vite/index.ts',
        client: 'src/client/index.ts',
      },
      formats: ['es'],
    },
    rollupOptions: {
      external: id => id === '@endge/core' || id === 'vite' || id.startsWith('node:'),
    },
  },
})
