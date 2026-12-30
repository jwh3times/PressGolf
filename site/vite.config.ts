import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [cloudflare()],
  // Press's Vite port (docs/development.md, Local ports).
  server: { port: 5773, strictPort: true },
});
