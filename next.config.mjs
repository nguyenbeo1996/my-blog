/** @type {import('next').NextConfig} */
const securityHeaders = [
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "form-action 'self' https://<scrubbed-url-domain>",
      "img-src 'self' data: https://<scrubbed-url-domain>",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self' 'unsafe-inline'",
      "connect-src 'self'",
    ].join("; "),
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
];

// City history pages (public/cities/*.html) are embedded by the blog itself.
// Only same-origin framing is allowed; every other protection stays the same.
const cityFrameHeaders = [
  {
    key: "Content-Security-Policy",
    value: securityHeaders[0].value.replace(
      "frame-ancestors 'none'",
      "frame-ancestors 'self'"
    ),
  },
  {
    key: "X-Frame-Options",
    value: "SAMEORIGIN",
  },
];

const nextConfig = {
  // Apply the same protections to pages and API/Auth.js callback routes.
  // The later /cities rule overrides only the framing headers for that path.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
      {
        source: "/cities/:path*",
        headers: cityFrameHeaders,
      },
    ];
  },
};

export default nextConfig;
