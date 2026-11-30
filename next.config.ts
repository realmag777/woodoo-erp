import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

import { runtimeMode, staticSecurityHeaders } from "./core/security/headers";

// next-intl without locale routing: the language comes from the profile or a cookie
// (core/i18n/request.ts, with the module catalogs: app/_server/i18n-request.ts), not from the URL.
const withNextIntl = createNextIntlPlugin("./app/_server/i18n-request.ts");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  // Development logs (DIRECTRICES 14.9): server action arguments hold form state (e-mail
  // addresses), and the password reset URL holds a one-time token, so neither is logged.
  logging: {
    serverFunctions: false,
    incomingRequests: { ignore: [/^\/reset-password/] },
  },
  experimental: {
    serverActions: {
      // Image uploads go through Server Actions: the largest stored image (3 MB, product images;
      // phone photos are made smaller in the browser first) plus the multipart overhead, and
      // under Vercel's 4.5 MB request body limit. The default (1 MB) ended in the error page.
      bodySizeLimit: "4mb",
    },
  },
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

export default withNextIntl(nextConfig);
