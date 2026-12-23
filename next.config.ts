import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

const nextConfig: NextConfig = {
  // Keep the Calendula Bold .ttf (read at request time by the root
  // opengraph-image route) inside the Vercel function bundle. That route reads
  // the .ttf from disk because Satori cannot parse the .woff2 browsers use.
  outputFileTracingIncludes: {
    "/opengraph-image": ["./src/app/fonts/Calendula-Bold.ttf"],
    // The FNRad Archive share card reads the same font from disk.
    "/fnrad/archive/og": ["./src/app/fonts/Calendula-Bold.ttf"],
    // The password-protected magazine preview reads its page, data and scans
    // from disk (src/magazine-preview/README.md). Globs, not literal segments,
    // because brackets are character classes in these keys.
    "/*/brands/blunt": ["./src/magazine-preview/blunt/**/*"],
    "/*/brands/blunt/**": ["./src/magazine-preview/blunt/**/*"],
  },
  async redirects() {
    // The revenue-share explainer became the equity launch offer
    // (token-system brief §5.4). Old links live in emails and posts, so 308.
    return [
      { source: "/revenue", destination: "/equity", permanent: true },
      { source: "/revenue/distributions", destination: "/equity", permanent: true },
      // Short link to share the Story Guide (Jay, Dec 7). Temporary (307), so
      // it can become the page's own address later without stale browser caches.
      { source: "/story-guide", destination: "/me/story-guide", permanent: false },
      // Short link to the Snowboard Canada issue archive (Jay, Dec 22).
      { source: "/snowboard-canada", destination: "/snowboarding/brands/snowboard-canada", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // microphone=(self): the Story Guide (/me/story-guide) needs the mic.
          // Site-wide, not per-route, because Chrome keeps the policy of the
          // first document loaded and in-app navigation never reloads it, so a
          // route-scoped allow fails silently after a client-side link.
          // Third-party frames stay blocked and Chrome still asks before use.
          { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
        ],
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  // Source-map upload is deferred (brief Q4). Without SENTRY_AUTH_TOKEN / org /
  // project set, these stay undefined and upload is skipped; error capture
  // still works via the public DSN, prod stack traces are just unminified
  // until the token is added.
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
});
