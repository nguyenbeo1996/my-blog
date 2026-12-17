import "server-only";

export function getAdminWriteOrigin(request, env) {
  if (env.AUTH_URL !== undefined && typeof env.AUTH_URL !== "string") {
    return null;
  }

  const configuredUrl = env.AUTH_URL?.trim();
  if (configuredUrl) {
    try {
      const url = new URL(configuredUrl);
      if (
        url.username ||
        url.password ||
        !["http:", "https:"].includes(url.protocol) ||
        (env.NODE_ENV === "production" && url.protocol !== "https:")
      ) {
        return null;
      }
      return url.origin;
    } catch {
      return null;
    }
  }

  if (env.NODE_ENV === "production") {
    return null;
  }

  const url = new URL(request.url);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  ) {
    return null;
  }
  return url.origin;
}
