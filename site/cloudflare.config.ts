// pressgolf.cc: the support, privacy, terms and account-deletion pages, served
// as static files by a Cloudflare Worker, and the reset and confirmation pages
// the Worker renders for the links in Press's emails. Workers Builds deploys it
// from main, with this folder as the root directory. See docs/testing-and-ci.md.
//
// The reset and confirmation pages need two Worker secrets, SUPABASE_URL and
// SUPABASE_ANON_KEY, set in the Cloudflare dashboard and never here: the
// repository is public. A deploy keeps secrets; without them, as in a Preview,
// both pages say to try again later. The custom domains are set there too.
import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'pressgolf-site',
    entrypoint: './worker.ts',
    compatibilityDate: '2026-10-13',
    workersDev: false,
    // Off by default too, but said here: `cf deploy` can stop in CI when the
    // configuration doesn't match the live Worker (docs/testing-and-ci.md).
    previewUrls: false,
    // The files are Vite's public folder, ./public. The Worker runs first to
    // send www to the bare domain and to answer /reset/ and /confirm/.
    assets: { runWorkerFirst: true, notFoundHandling: 'none' },
    env: { ASSETS: bindings.assets() },
  },
});
