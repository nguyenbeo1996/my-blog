import { createAdminPostItemHandlers } from "../../../../lib/server/admin-posts-api.js";

const handlers = createAdminPostItemHandlers();

export const { GET, PATCH, DELETE } = handlers;
