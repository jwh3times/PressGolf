import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

export default defineConfig({
  // No debugger port: the default, 9229, is shared by every project on a machine.
  plugins: [cloudflare({ inspectorPort: false })],
  // Press's Vite port (docs/development.md, Local ports).
  server: { port: 5773, strictPort: true },
});
