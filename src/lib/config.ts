export interface RuntimeConfig {
  adminPassword: string | undefined;
  proxyUpstream: boolean;
  upstreamRegistry: string;
}

// Only ADMIN_PASSWORD is declared in cloudflare.config.ts, which types it. The
// optional settings are not, so read them all through an untyped view of the
// environment.
export function getRuntimeConfig(env: Env): RuntimeConfig {
  const raw = env as unknown as Record<string, unknown>;
  const adminPassword =
    typeof raw.ADMIN_PASSWORD === "string" && raw.ADMIN_PASSWORD.length > 0
      ? raw.ADMIN_PASSWORD
      : undefined;
  const proxyUpstream = raw.PROXY_UPSTREAM === "true";
  const upstreamRegistry =
    typeof raw.UPSTREAM_REGISTRY === "string" &&
    raw.UPSTREAM_REGISTRY.length > 0
      ? raw.UPSTREAM_REGISTRY.replace(/\/+$/, "")
      : "https://registry.npmjs.org";
  return { adminPassword, proxyUpstream, upstreamRegistry };
}
