import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "cf-npm-private-registry",
    compatibilityDate: "2026-07-11",
    compatibilityFlags: ["global_fetch_strictly_public"],
    entrypoint: "@astrojs/cloudflare/entrypoints/server",
    observability: { enabled: true },
    // The database and bucket are referenced by name only, so this file needs
    // no per-deployment edits: cf resolves (or provisions) them at deploy time.
    // Runtime configuration lives in Cloudflare secrets, never in this file, so
    // deploys cannot clobber it.
    env: {
      ASSETS: bindings.assets(),
      // The schema is in migrations/, which `cf d1 migrations apply` runs.
      DB: bindings.d1({ name: "npm-registry" }),
      TARBALLS: bindings.r2({ name: "npm-registry-tarballs" }),
      // The first deploy stops if this is missing. Two more secrets are
      // optional and so not declared: PROXY_UPSTREAM and UPSTREAM_REGISTRY.
      ADMIN_PASSWORD: bindings.secret(),
    },
  },
});
