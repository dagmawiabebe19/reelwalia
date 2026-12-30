const securityHeaders = [
  // Nobody may show the site inside their own page (clickjacking).
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Must keep sending the origin: Bunny only plays video for requests from our site.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // /terms and /privacy read these at request time now that pages follow the visitor's language.
  outputFileTracingIncludes: {
    "/terms": ["./content/**/*"],
    "/privacy": ["./content/**/*"],
  },
  images: {
    // Keep in sync with isOptimizable() in components/ui/PosterImage.tsx.
    remotePatterns: [
      {
        protocol: "https",
        hostname: "joqibhmmegycfadipnki.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
    ],
    // Few widths = few billed transformations.
    deviceSizes: [640, 828, 1200, 1920],
    imageSizes: [160, 256, 384],
    minimumCacheTTL: 2678400,
  },
  async redirects() {
    return [{ source: "/commercials", destination: "/ads", permanent: true }];
  },
  async rewrites() {
    // The public URL is /ads, but the route folder is app/commercials so no
    // build chunk path contains "/ads/" (ad blockers block those subresources).
    // Games are plain static pages in public/games, listed by app/games/page.tsx.
    const games = ["the-lions-den", "ride-with-kassa", "hold-on", "unite-the-provinces", "ride-tatek", "match-point"];
    return {
      beforeFiles: [
        { source: "/ads", destination: "/commercials" },
        ...games.map((slug) => ({ source: `/games/${slug}`, destination: `/games/${slug}.html` })),
      ],
    };
  },
};

export default nextConfig;
