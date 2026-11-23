import type { NextConfig } from "next";

import { runtimeMode, staticSecurityHeaders } from "./core/security/headers";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // The CSP with its per-request nonce is set in proxy.ts.
  async headers() {
    return [
      { source: "/:path*", headers: staticSecurityHeaders(runtimeMode(process.env.NODE_ENV)) },
    ];
  },
};

export default nextConfig;
