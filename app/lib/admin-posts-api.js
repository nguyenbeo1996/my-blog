const ERROR_MESSAGES = Object.freeze({
  UNAUTHENTICATED: "Your session has expired. Sign in again to continue.",
  FORBIDDEN: "This Microsoft account is not authorized to manage posts.",
  INVALID_ORIGIN: "This Admin address is not authorized for changes. Use the configured Admin address.",
  NOT_FOUND: "The requested post could not be found.",
  INVALID_REQUEST: "The post data is invalid. Review the fields and try again.",
  NETWORK_ERROR: "The Admin service could not be reached. Try again.",
  INVALID_RESPONSE: "The Admin service returned an unexpected response.",
  SERVICE_UNAVAILABLE: "The Admin service is unavailable. Check the server configuration and try again.",
  REQUEST_FAILED: "The Admin request failed. Try again.",
});

export class AdminPostsApiError extends Error {
  constructor(code, status = null) {
    super(ERROR_MESSAGES[code] ?? ERROR_MESSAGES.REQUEST_FAILED);
    this.name = "AdminPostsApiError";
    this.code = code;
    this.status = status;
  }
}

export async function requestAdminApi(
  path,
  { method = "GET", body, signal, fetchImpl = globalThis.fetch } = {}
) {
  const headers = { Accept: "application/json" };
  const options = {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers,
    signal,
  };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetchImpl(path, options);
  } catch {
    throw new AdminPostsApiError("NETWORK_ERROR");
  }

  if (response.status === 401) {
    throw new AdminPostsApiError("UNAUTHENTICATED", response.status);
  }
  if (response.status === 403) {
    const code = response.headers.get("X-Admin-Error") === "INVALID_ORIGIN"
      ? "INVALID_ORIGIN"
      : "FORBIDDEN";
    throw new AdminPostsApiError(code, response.status);
  }
  if (response.status === 404) {
    throw new AdminPostsApiError("NOT_FOUND", response.status);
  }
  if (response.status === 400 || response.status === 415) {
    throw new AdminPostsApiError("INVALID_REQUEST", response.status);
  }
  if (response.status === 503) {
    throw new AdminPostsApiError("SERVICE_UNAVAILABLE", response.status);
  }
  if (!response.ok) {
    throw new AdminPostsApiError("REQUEST_FAILED", response.status);
  }
  if (response.status === 204) {
    return null;
  }

  try {
    return await response.json();
  } catch {
    throw new AdminPostsApiError("INVALID_RESPONSE", response.status);
  }
}

export const adminPostsApi = Object.freeze({
  list(options) {
    return requestAdminApi("/api/admin/posts", options);
  },

  get(id, options) {
    return requestAdminApi(
      `/api/admin/posts/${encodeURIComponent(id)}`,
      options
    );
  },

  create(post, options) {
    return requestAdminApi("/api/admin/posts", {
      ...options,
      method: "POST",
      body: post,
    });
  },

  update(id, post, options) {
    return requestAdminApi(
      `/api/admin/posts/${encodeURIComponent(id)}`,
      {
        ...options,
        method: "PATCH",
        body: post,
      }
    );
  },

  delete(id, options) {
    return requestAdminApi(
      `/api/admin/posts/${encodeURIComponent(id)}`,
      { ...options, method: "DELETE" }
    );
  },
});
