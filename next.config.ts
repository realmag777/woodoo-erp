import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

import { buildVersion } from "./core/build/version";
import { runtimeMode, staticSecurityHeaders } from "./core/security/headers";

// next-intl without locale routing: the language comes from the profile or a cookie
// (core/i18n/request.ts, with the module catalogs: app/_server/i18n-request.ts), not from the URL.
const withNextIntl = createNextIntlPlugin("./app/_server/i18n-request.ts");

// Build output: `.next` by default (npm run build, the e2e prod project, Vercel). The preview and
// the demo (demo/demo.mts) build into `.next-preview`, so a build into `.next` never rewrites the
// files under a running preview. Next.js adds its type folders to the tsconfig it uses: the
// preview build uses tsconfig.preview.json (extends tsconfig.json), so tsconfig.json stays as it is.
const distDir = process.env.NEXT_DIST_DIR?.trim() || ".next";
// The commit shown in the user menu (core/build/version.ts), fixed at build time.
const version = buildVersion(process.env);

const nextConfig: NextConfig = {
  distDir,
  ...(distDir === ".next-preview" ? { typescript: { tsconfigPath: "tsconfig.preview.json" } } : {}),
  env: {
    WOODOO_BUILD_COMMIT: version.commit,
    WOODOO_BUILD_DIRTY: version.dirty ? "1" : "",
  },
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
