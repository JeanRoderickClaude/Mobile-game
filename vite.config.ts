import { defineConfig } from 'vite';
import { ART_FILES, shopCheck } from './tools/shop-plugin.mjs';

export default defineConfig({
  // Served by GitHub Pages at https://jeanroderickclaude.github.io/Mobile-game/.
  // Change this if the repository is renamed.
  base: '/Mobile-game/',
  server: { host: true, port: 5173 },
  build: { chunkSizeWarningLimit: 2000 },
  // The files of art-source/ and public/art/, for the shop manifest's startup check (src/data/items.ts).
  define: { __ART_FILES__: JSON.stringify(ART_FILES) },
  plugins: [shopCheck()],
});
