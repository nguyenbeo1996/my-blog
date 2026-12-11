import { createAdminPostsCollectionHandlers } from "../../../lib/server/admin-posts-api.js";

const handlers = createAdminPostsCollectionHandlers();

export const { GET, POST } = handlers;
