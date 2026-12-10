import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Deja junto a cada archivo de texto su versión .br y .gz; el servidor manda la que acepte el navegador. */
function precompress(): Plugin {
  return {
    name: 'openfactory-precompress',
    apply: 'build',
    closeBundle() {
      const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
        const p = join(dir, f);
        return statSync(p).isDirectory() ? walk(p) : [p];
      });
      for (const file of walk('dist')) {
        if (!/\.(js|css|html|svg|json|ttf|map)$/.test(file)) continue;
        const data = readFileSync(file);
        if (data.length < 1024) continue;
        writeFileSync(`${file}.br`, brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } }));
        writeFileSync(`${file}.gz`, gzipSync(data, { level: 9 }));
      }
    },
  };
}

// La app se sirve desde /admin/ en el mismo servidor de OpenFactory.
export default defineConfig({
  base: '/admin/',
  plugins: [react(), precompress()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Monaco (worker de TypeScript) supera este tamaño por sí solo; se carga aparte y solo en pantallas con editor.
    chunkSizeWarningLimit: 8000,
    rolldownOptions: {
      output: {
        // Librerías compartidas en chunks propios para que el navegador las reutilice entre pantallas y versiones.
        advancedChunks: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/ },
            { name: 'antd', test: /node_modules[\\/](antd|@ant-design|rc-[^\\/]+|@rc-component)[\\/]/ },
          ],
        },
      },
    },
  },
  server: { proxy: { '/api': 'http://127.0.0.1:8080', '/openfactory': 'http://127.0.0.1:8080', '/df-api-docs-ui': 'http://127.0.0.1:8080' } },
});
