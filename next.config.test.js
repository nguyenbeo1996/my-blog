import assert from "node:assert/strict";
import test from "node:test";

import nextConfig from "./next.config.mjs";

test("configures security headers for every route", async () => {
  const rules = await nextConfig.headers();
  assert.deepEqual(rules.map((rule) => rule.source), [
    "/:path*",
    "/cities/:path*",
  ]);

  const headers = new Map(
    rules[0].headers.map(({ key, value }) => [key, value])
  );
  assert.equal(headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(
    headers.get("Referrer-Policy"),
    "strict-origin-when-cross-origin"
  );
  assert.equal(headers.get("X-Frame-Options"), "DENY");

  const contentSecurityPolicy = headers.get("Content-Security-Policy");
  assert.match(contentSecurityPolicy, /default-src 'self'/);
  assert.match(contentSecurityPolicy, /frame-ancestors 'none'/);
  assert.match(contentSecurityPolicy, /object-src 'none'/);
});

test("keeps Auth.js callback and Microsoft OAuth navigation compatible", async () => {
  const [routeRule] = await nextConfig.headers();
  const contentSecurityPolicy = routeRule.headers.find(
    ({ key }) => key === "Content-Security-Policy"
  ).value;

  // The wildcard route includes same-origin /api/auth/* callback requests.
  assert.equal(routeRule.source, "/:path*");
  assert.match(contentSecurityPolicy, /form-action 'self'/);
  assert.match(
    contentSecurityPolicy,
    /https:\/\/login\.microsoftonline\.com/
  );
  assert.doesNotMatch(contentSecurityPolicy, /navigate-to 'none'/);
});

test("allows only same-origin framing for city history pages", async () => {
  const rules = await nextConfig.headers();
  const cityRule = rules.find((rule) => rule.source === "/cities/:path*");
  assert.ok(cityRule);

  const headers = new Map(
    cityRule.headers.map(({ key, value }) => [key, value])
  );
  assert.equal(headers.get("X-Frame-Options"), "SAMEORIGIN");

  const contentSecurityPolicy = headers.get("Content-Security-Policy");
  assert.match(contentSecurityPolicy, /frame-ancestors 'self'/);
  assert.doesNotMatch(contentSecurityPolicy, /frame-ancestors 'none'/);
  assert.match(contentSecurityPolicy, /default-src 'self'/);
  assert.match(contentSecurityPolicy, /object-src 'none'/);
});
