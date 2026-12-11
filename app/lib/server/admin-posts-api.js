import {
  createSafeSqlDiagnostic,
} from "./azure-sql.js";
import {
  AdminAuthenticationError,
  AdminAuthorizationError,
  requireAdmin,
} from "./admin-auth.js";
import {
  createAdminPost,
  deleteAdminPost,
  getAdminPost,
  isValidPostId,
  isValidPostSlug,
  listAdminPosts,
  updateAdminPost,
} from "./posts-repository.js";

const responseHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

function jsonResponse(body, status = 200, headers = {}) {
  return Response.json(body, {
    status,
    headers: { ...responseHeaders, ...headers },
  });
}

async function authorizationResponse(requireAdminFn) {
  try {
    await requireAdminFn();
    return null;
  } catch (error) {
    if (error instanceof AdminAuthenticationError) {
      return jsonResponse({ error: "Authentication required." }, 401);
    }
    if (error instanceof AdminAuthorizationError) {
      return jsonResponse({ error: "Forbidden." }, 403);
    }
    throw error;
  }
}

function getAdminWriteOrigin(request, env) {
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

function validateAdminWriteRequest(request, env, logger, needsJson = false) {
  const allowedOrigin = getAdminWriteOrigin(request, env);
  if (!allowedOrigin) {
    logger.error("[api/admin/posts] Admin write origin is not configured.");
    return jsonResponse({ error: "Admin write origin is not configured." }, 503);
  }

  if (request.headers.get("origin") !== allowedOrigin) {
    return jsonResponse(
      { error: "Invalid request origin." },
      403,
      { "X-Admin-Error": "INVALID_ORIGIN" }
    );
  }

  if (
    needsJson &&
    request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !==
      "application/json"
  ) {
    return jsonResponse({ error: "Content-Type must be application/json." }, 415);
  }
  return null;
}

async function readPostBody(request) {
  try {
    const body = await request.json();
    return body && typeof body === "object" && !Array.isArray(body)
      ? body
      : null;
  } catch {
    return null;
  }
}

function validationResponse() {
  return jsonResponse({ error: "Invalid post data." }, 400);
}

function repositoryErrorResponse(error, operation, logger) {
  if (error instanceof TypeError) {
    return validationResponse();
  }

  logger.error(
    `[api/admin/posts] ${operation} failed`,
    createSafeSqlDiagnostic(error, operation, error?.phase ?? "query")
  );
  return jsonResponse({ error: "Unable to process post request." }, 500);
}

async function resolveId(context) {
  try {
    return (await context?.params)?.id;
  } catch {
    return undefined;
  }
}

export function createAdminPostsCollectionHandlers({
  requireAdminFn = requireAdmin,
  listPosts = listAdminPosts,
  createPost = createAdminPost,
  logger = console,
  env = process.env,
} = {}) {
  return Object.freeze({
    async GET() {
      const denied = await authorizationResponse(requireAdminFn);
      if (denied) {
        return denied;
      }

      try {
        return jsonResponse(await listPosts());
      } catch (error) {
        return repositoryErrorResponse(error, "GET /api/admin/posts", logger);
      }
    },

    async POST(request) {
      const denied = await authorizationResponse(requireAdminFn);
      if (denied) {
        return denied;
      }

      const invalidRequest = validateAdminWriteRequest(request, env, logger, true);
      if (invalidRequest) {
        return invalidRequest;
      }

      const post = await readPostBody(request);
      if (!post || (
        Object.hasOwn(post, "slug") &&
        !isValidPostSlug(post.slug)
      )) {
        return validationResponse();
      }

      try {
        const created = await createPost(post);
        if (!created) {
          throw new Error("Post creation returned no result.");
        }
        return jsonResponse(created, 201);
      } catch (error) {
        return repositoryErrorResponse(error, "POST /api/admin/posts", logger);
      }
    },
  });
}

export function createAdminPostItemHandlers({
  requireAdminFn = requireAdmin,
  getPost = getAdminPost,
  updatePost = updateAdminPost,
  deletePost = deleteAdminPost,
  logger = console,
  env = process.env,
} = {}) {
  return Object.freeze({
    async GET(_request, context) {
      const denied = await authorizationResponse(requireAdminFn);
      if (denied) {
        return denied;
      }

      const id = await resolveId(context);
      if (!isValidPostId(id)) {
        return jsonResponse({ error: "Invalid post id." }, 400);
      }

      try {
        const post = await getPost(id);
        return post
          ? jsonResponse(post)
          : jsonResponse({ error: "Post not found." }, 404);
      } catch (error) {
        return repositoryErrorResponse(
          error,
          "GET /api/admin/posts/[id]",
          logger
        );
      }
    },

    async PATCH(request, context) {
      const denied = await authorizationResponse(requireAdminFn);
      if (denied) {
        return denied;
      }

      const invalidRequest = validateAdminWriteRequest(request, env, logger, true);
      if (invalidRequest) {
        return invalidRequest;
      }

      const id = await resolveId(context);
      if (!isValidPostId(id)) {
        return jsonResponse({ error: "Invalid post id." }, 400);
      }

      const post = await readPostBody(request);
      if (!post || (
        Object.hasOwn(post, "slug") &&
        !isValidPostSlug(post.slug)
      )) {
        return validationResponse();
      }

      try {
        const updated = await updatePost(id, post);
        return updated
          ? jsonResponse(updated)
          : jsonResponse({ error: "Post not found." }, 404);
      } catch (error) {
        return repositoryErrorResponse(
          error,
          "PATCH /api/admin/posts/[id]",
          logger
        );
      }
    },

    async DELETE(request, context) {
      const denied = await authorizationResponse(requireAdminFn);
      if (denied) {
        return denied;
      }

      const invalidRequest = validateAdminWriteRequest(request, env, logger);
      if (invalidRequest) {
        return invalidRequest;
      }

      const id = await resolveId(context);
      if (!isValidPostId(id)) {
        return jsonResponse({ error: "Invalid post id." }, 400);
      }

      try {
        const deleted = await deletePost(id);
        return deleted
          ? new Response(null, { status: 204, headers: responseHeaders })
          : jsonResponse({ error: "Post not found." }, 404);
      } catch (error) {
        return repositoryErrorResponse(
          error,
          "DELETE /api/admin/posts/[id]",
          logger
        );
      }
    },
  });
}
