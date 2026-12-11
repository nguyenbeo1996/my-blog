import {
  createSafeSqlDiagnostic,
} from "../../../lib/server/azure-sql.js";
import {
  getPublishedPostBySlug,
  isValidPostSlug,
} from "../../../lib/server/posts-repository.js";

export { isValidPostSlug };

export function createGetPostHandler(
  getPost = getPublishedPostBySlug,
  logger = console
) {
  return async function GET(_request, context) {
    let slug;
    try {
      slug = (await context?.params)?.slug;
    } catch {
      slug = undefined;
    }

    if (!isValidPostSlug(slug)) {
      return Response.json(
        { error: "Invalid post slug." },
        { status: 400 }
      );
    }

    try {
      const post = await getPost(slug);
      if (!post) {
        return Response.json(
          { error: "Post not found." },
          { status: 404 }
        );
      }
      return Response.json(post);
    } catch (error) {
      logger.error(
        "[api/posts/[slug]] public read failed",
        createSafeSqlDiagnostic(
          error,
          "GET /api/posts/[slug]",
          error?.phase ?? "query"
        )
      );
      return Response.json(
        { error: "Unable to load post." },
        { status: 500 }
      );
    }
  };
}

export const GET = createGetPostHandler();
