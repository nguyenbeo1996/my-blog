import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") {
      return {
        url: `data:text/javascript,${encodeURIComponent(`
          export const NextResponse = {
            next: () => ({ kind: "next" }),
            redirect: (url) => ({ kind: "redirect", url: url.toString() }),
          };
        `)}`,
        shortCircuit: true,
      };
    }
    if (
      specifier === "./auth.js" &&
      context.parentURL?.endsWith("/proxy.js")
    ) {
      return {
        url: `data:text/javascript,${encodeURIComponent(
          "export const auth = (handler) => handler;"
        )}`,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const { config, default: proxy } = await import("./proxy.js");

function request(auth, path = "/admin", search = "") {
  return {
    auth,
    url: `http://localhost:3000${path}${search}`,
    nextUrl: { pathname: path, search },
  };
}

test("Admin proxy allows only an allowlisted Auth.js session", () => {
  assert.deepEqual(proxy(request({ user: { isAdmin: true } })), {
    kind: "next",
  });
  assert.deepEqual(config.matcher, ["/admin/:path*"]);
});

test("Admin proxy sends unauthenticated users to login with a local callback", () => {
  const result = proxy(request(null, "/admin/edit/7", "?tab=details"));
  const redirect = new URL(result.url);

  assert.equal(result.kind, "redirect");
  assert.equal(redirect.pathname, "/login");
  assert.equal(
    redirect.searchParams.get("callbackUrl"),
    "/admin/edit/7?tab=details"
  );
});

test("Admin proxy denies authenticated non-admin sessions", () => {
  const result = proxy(request({ user: { isAdmin: false } }));
  const redirect = new URL(result.url);

  assert.equal(result.kind, "redirect");
  assert.equal(redirect.pathname, "/login");
  assert.equal(redirect.searchParams.get("error"), "AccessDenied");
});
