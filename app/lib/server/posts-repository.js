import "server-only";
import sql from "mssql";
import {
  createSafeSqlDiagnostic,
  getAdminSqlPool,
  getPublicSqlPool,
} from "./azure-sql.js";

const POST_FIELDS = Object.freeze({
  title_en: { type: () => sql.NVarChar(sql.MAX), required: true },
  title_vi: { type: () => sql.NVarChar(sql.MAX), required: true },
  slug: { type: () => sql.NVarChar(100), required: true },
  category: { type: () => sql.NVarChar(sql.MAX), nullable: true },
  date_publish: { type: () => sql.Date, nullable: true, date: true },
  date_update: { type: () => sql.Date, nullable: true, date: true },
  published: { type: () => sql.Bit, nullable: true, boolean: true },
  excerpt_en: { type: () => sql.NVarChar(sql.MAX), nullable: true },
  excerpt_vi: { type: () => sql.NVarChar(sql.MAX), required: true },
  content_en: { type: () => sql.NVarChar(sql.MAX), nullable: true },
  content_vi: { type: () => sql.NVarChar(sql.MAX), nullable: true },
});

const PUBLIC_COLUMNS = `
  CONVERT(varchar(20), [id]) AS [id],
  [slug], [title_en], [title_vi], [excerpt_en], [excerpt_vi],
  [content_en], [content_vi], [category],
  CONVERT(char(10), [date_publish], 23) AS [date_publish],
  CONVERT(char(10), [date_update], 23) AS [date_update],
  [lang]`;

const ADMIN_COLUMNS = `
  CONVERT(varchar(20), [id]) AS [id],
  [title_en], [title_vi], [slug], [category],
  CONVERT(char(10), [date_publish], 23) AS [date_publish],
  CONVERT(char(10), [date_update], 23) AS [date_update],
  [published], [excerpt_en], [excerpt_vi], [content_en], [content_vi]`;

const ADMIN_LIST_COLUMNS = `
  CONVERT(varchar(20), [id]) AS [id],
  [slug], [title_en], [title_vi], [category],
  CONVERT(char(10), [date_publish], 23) AS [date_publish],
  [published]`;

const BIGINT_MAX = 9223372036854775807n;
const BIGINT_ID_PATTERN = /^[1-9]\d{0,18}$/;
const SLUG_PATTERN = /^[\p{L}\p{N}]+(?:[-._~][\p{L}\p{N}]+)*$/u;

export function isValidPostId(id) {
  return (
    typeof id === "string" &&
    BIGINT_ID_PATTERN.test(id) &&
    BigInt(id) <= BIGINT_MAX
  );
}

export function isValidPostSlug(slug) {
  return (
    typeof slug === "string" &&
    slug.length <= 100 &&
    SLUG_PATTERN.test(slug)
  );
}

export class PostsRepositoryError extends Error {
  constructor(operation) {
    super(`Posts ${operation} failed.`);
    this.name = "PostsRepositoryError";
    this.code = "POSTS_REPOSITORY_FAILED";
    this.operation = operation;
  }
}

function assertId(id) {
  const value = typeof id === "number" && Number.isSafeInteger(id)
    ? String(id)
    : id;

  if (!isValidPostId(value)) {
    throw new TypeError("Post id must be a positive BIGINT string.");
  }

  return value;
}

function assertDate(value, field) {
  if (value === null) {
    return null;
  }
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new TypeError(`${field} must be a valid YYYY-MM-DD date or null.`);
  }

  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    value < "0001-01-01" ||
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new TypeError(`${field} must be a valid YYYY-MM-DD date or null.`);
  }

  return date;
}

function assertSlug(slug) {
  if (!isValidPostSlug(slug)) {
    throw new TypeError("Post slug must contain valid slug characters and be at most 100 characters.");
  }
  return slug;
}

function validatePostFields(post, { requireAll = false } = {}) {
  if (!post || typeof post !== "object" || Array.isArray(post)) {
    throw new TypeError("Post fields must be an object.");
  }

  const fields = Object.keys(post);
  if (fields.length === 0) {
    throw new TypeError("At least one writable post field is required.");
  }

  for (const field of fields) {
    if (!Object.hasOwn(POST_FIELDS, field)) {
      throw new TypeError(`Post field is not writable: ${field}.`);
    }
    const definition = POST_FIELDS[field];
    const value = post[field];
    if (definition.date) {
      assertDate(value, field);
    } else if (definition.boolean) {
      if (value !== null && typeof value !== "boolean") {
        throw new TypeError(`${field} must be a boolean or null.`);
      }
    } else if (definition.nullable && value === null) {
      continue;
    } else if (typeof value !== "string") {
      throw new TypeError(`${field} must be a string${definition.nullable ? " or null" : ""}.`);
    }

    if (field === "slug") {
      assertSlug(value);
    }
  }

  if (requireAll) {
    const requiredFields = Object.entries(POST_FIELDS)
      .filter(([, definition]) => definition.required)
      .map(([field]) => field);
    const missing = requiredFields.find((field) => !Object.hasOwn(post, field));
    if (missing) {
      throw new TypeError(`Missing required post field: ${missing}.`);
    }
  }

  return fields;
}

function bindPostFields(request, post, fields) {
  for (const field of fields) {
    const definition = POST_FIELDS[field];
    const value = definition.date
      ? assertDate(post[field], field)
      : post[field];
    request.input(field, definition.type(), value);
  }
  return request;
}

function serializeRows(rows) {
  return rows.map((row) => ({ ...row, id: assertId(row.id) }));
}

export function createPostsRepository({
  getPublicPool = getPublicSqlPool,
  getAdminPool = getAdminSqlPool,
  logger = console,
} = {}) {
  async function query(operation, getPool, run) {
    try {
      const pool = await getPool();
      return await run(pool.request());
    } catch (error) {
      logger.error(
        `[posts-repository] ${operation} failed`,
        createSafeSqlDiagnostic(
          error,
          error?.operation ?? operation,
          error?.phase ?? "query"
        )
      );
      throw new PostsRepositoryError(operation);
    }
  }

  return Object.freeze({
    listPublishedPosts() {
      return query("listPublishedPosts", getPublicPool, async (request) => {
        const result = await request.query(`
          SELECT ${PUBLIC_COLUMNS}
          FROM [blog].[published_posts]
          ORDER BY [date_publish] DESC;
        `);
        return serializeRows(result.recordset ?? []);
      });
    },

    getPublishedPostBySlug(slug) {
      assertSlug(slug);
      return query("getPublishedPostBySlug", getPublicPool, async (request) => {
        request.input("slug", sql.NVarChar(100), slug);
        const result = await request.query(`
          SELECT ${PUBLIC_COLUMNS}
          FROM [blog].[published_posts]
          WHERE [slug] = @slug;
        `);
        return serializeRows(result.recordset ?? [])[0] ?? null;
      });
    },

    getAdjacentPublishedPosts(datePublish) {
      const date = assertDate(datePublish, "datePublish");
      if (date === null) {
        return Promise.resolve({ previous: null, next: null });
      }

      return query("getAdjacentPublishedPosts", getPublicPool, async (request) => {
        request.input("datePublish", sql.Date, date);
        const result = await request.query(`
          SELECT
            (
              SELECT TOP (1) [slug], [title_en], [title_vi],
                CONVERT(char(10), [date_publish], 23) AS [date_publish]
              FROM [blog].[published_posts]
              WHERE [date_publish] < @datePublish
              ORDER BY [date_publish] DESC
              FOR JSON PATH, WITHOUT_ARRAY_WRAPPER
            ) AS [previous],
            (
              SELECT TOP (1) [slug], [title_en], [title_vi],
                CONVERT(char(10), [date_publish], 23) AS [date_publish]
              FROM [blog].[published_posts]
              WHERE [date_publish] > @datePublish
              ORDER BY [date_publish] ASC
              FOR JSON PATH, WITHOUT_ARRAY_WRAPPER
            ) AS [next];
        `);
        const row = result.recordset?.[0] ?? {};
        return {
          previous: row.previous ? JSON.parse(row.previous) : null,
          next: row.next ? JSON.parse(row.next) : null,
        };
      });
    },

    listAdminPosts() {
      return query("listAdminPosts", getAdminPool, async (request) => {
        const result = await request.query(`
          SELECT ${ADMIN_LIST_COLUMNS}
          FROM [blog].[posts]
          ORDER BY [date_publish] DESC;
        `);
        return serializeRows(result.recordset ?? []);
      });
    },

    getAdminPost(id) {
      const postId = assertId(id);
      return query("getAdminPost", getAdminPool, async (request) => {
        request.input("id", sql.BigInt, postId);
        const result = await request.query(`
          SELECT ${ADMIN_COLUMNS}
          FROM [blog].[posts]
          WHERE [id] = @id;
        `);
        return serializeRows(result.recordset ?? [])[0] ?? null;
      });
    },

    createAdminPost(post) {
      const fields = validatePostFields(post, { requireAll: true });
      const columns = fields.map((field) => `[${field}]`).join(", ");
      const parameters = fields.map((field) => `@${field}`).join(", ");

      return query("createAdminPost", getAdminPool, async (request) => {
        bindPostFields(request, post, fields);
        const result = await request.query(`
          INSERT INTO [blog].[posts] (${columns})
          OUTPUT CONVERT(varchar(20), inserted.[id]) AS [id]
          VALUES (${parameters});
        `);
        return serializeRows(result.recordset ?? [])[0] ?? null;
      });
    },

    updateAdminPost(id, post) {
      const postId = assertId(id);
      const fields = validatePostFields(post);
      const assignments = fields
        .map((field) => `[${field}] = @${field}`)
        .join(", ");

      return query("updateAdminPost", getAdminPool, async (request) => {
        request.input("id", sql.BigInt, postId);
        bindPostFields(request, post, fields);
        const result = await request.query(`
          UPDATE [blog].[posts]
          SET ${assignments}
          OUTPUT CONVERT(varchar(20), inserted.[id]) AS [id]
          WHERE [id] = @id;
        `);
        return serializeRows(result.recordset ?? [])[0] ?? null;
      });
    },

    deleteAdminPost(id) {
      const postId = assertId(id);
      return query("deleteAdminPost", getAdminPool, async (request) => {
        request.input("id", sql.BigInt, postId);
        const result = await request.query(`
          DELETE FROM [blog].[posts]
          OUTPUT CONVERT(varchar(20), deleted.[id]) AS [id]
          WHERE [id] = @id;
        `);
        return serializeRows(result.recordset ?? [])[0] ?? null;
      });
    },
  });
}

const postsRepository = createPostsRepository();

export const listPublishedPosts = (...args) =>
  postsRepository.listPublishedPosts(...args);
export const getPublishedPostBySlug = (...args) =>
  postsRepository.getPublishedPostBySlug(...args);
export const getAdjacentPublishedPosts = (...args) =>
  postsRepository.getAdjacentPublishedPosts(...args);
export const listAdminPosts = (...args) =>
  postsRepository.listAdminPosts(...args);
export const getAdminPost = (...args) => postsRepository.getAdminPost(...args);
export const createAdminPost = (...args) =>
  postsRepository.createAdminPost(...args);
export const updateAdminPost = (...args) =>
  postsRepository.updateAdminPost(...args);
export const deleteAdminPost = (...args) =>
  postsRepository.deleteAdminPost(...args);
