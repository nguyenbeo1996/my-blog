import {
  createSafeSqlDiagnostic,
} from "../../lib/server/azure-sql.js";
import { listPublishedPosts } from "../../lib/server/posts-repository.js";
import { createStaleCache } from "../../lib/server/stale-cache.mjs";

function safeErrorCode(error) {
  const code = error?.code;
  return typeof code === "string" && /^[A-Z0-9_]{1,32}$/.test(code)
    ? code
    : "API_READ_FAILED";
}

export function createGetPostsHandler(
  listPosts = listPublishedPosts,
  logger = console
) {
  return async function GET() {
    try {
      const posts = await listPosts();
      return Response.json(posts);
    } catch (error) {
      logger.error(
        "[api/posts] public list request failed",
        createSafeSqlDiagnostic(error, "GET /api/posts", error?.phase ?? "query")
      );
      return Response.json(
        { error: "Unable to load posts." },
        { status: 500 }
      );
    }
  };
}

// Cache the public post list for 5 minutes so most visitors do not wait for the database.
const listPostsCached = createStaleCache(listPublishedPosts, {
  onBackgroundError: (error) => console.error(
    "[api/posts] background refresh failed",
    createSafeSqlDiagnostic(error, "GET /api/posts", "refresh")
  ),
});

export const GET = createGetPostsHandler(listPostsCached);
