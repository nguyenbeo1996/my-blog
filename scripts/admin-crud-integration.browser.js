globalThis.runAdminCrudIntegrationTest = async function runAdminCrudIntegrationTest() {
  const report = {
    passed: false,
    checks: {
      adminAuthorized: false,
      stagingServerMatches: false,
      stagingDatabaseMatches: false,
      originalPostCountVerified: false,
      finalPostCountVerified: false,
      originalPostsUnchanged: false,
      created: false,
      read: false,
      updated: false,
      deleted: false,
      cleanupSucceeded: true,
    },
    originalPostCount: null,
    finalPostCount: null,
    phases: [],
    safeError: null,
  };
  const originalSnapshots = new Map();
  const originalIds = new Set();
  let testSlug;
  let testPost;
  let createdId;
  let createAttempted = false;
  let cleanupFailureCode = null;

  function setError(operation, phase, code) {
    if (!report.safeError) {
      report.safeError = { operation, phase, code };
    }
  }

  function recordPhase(phase, status, code) {
    const event = { phase, status };
    if (code) {
      event.code = code;
    }
    report.phases.push(event);
  }

  function failCleanup(operation, phase, code) {
    report.checks.cleanupSucceeded = false;
    cleanupFailureCode ??= code;
    setError(operation, phase, code);
  }

  function stop(operation, phase, code) {
    setError(operation, phase, code);
    throw new Error("Admin CRUD integration test stopped.");
  }

  async function send(path, options = {}, operation) {
    try {
      return await globalThis.fetch(path, {
        cache: "no-store",
        credentials: "same-origin",
        ...options,
      });
    } catch {
      setError(operation, "request", "FETCH_FAILED");
      return null;
    }
  }

  async function readJson(response, operation) {
    try {
      return await response.json();
    } catch {
      setError(operation, "response", "INVALID_JSON");
      return null;
    }
  }

  function expectStatus(response, expectedStatus, operation) {
    if (!response) {
      throw new Error("Admin CRUD integration test stopped.");
    }
    if (response.status !== expectedStatus) {
      stop(operation, "response", `HTTP_${response.status}`);
    }
  }

  function isValidId(id) {
    return (
      typeof id === "string" &&
      /^[1-9]\d{0,18}$/.test(id) &&
      BigInt(id) <= 9223372036854775807n
    );
  }

  function canonicalize(value) {
    if (Array.isArray(value)) {
      return value.map(canonicalize);
    }
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, canonicalize(value[key])])
      );
    }
    return value;
  }

  function snapshot(value) {
    return JSON.stringify(canonicalize(value));
  }

  async function getPost(id, operation) {
    const response = await send(
      `/api/admin/posts/${encodeURIComponent(id)}`,
      {},
      operation
    );
    if (!response) {
      return null;
    }
    if (response.status !== 200) {
      return { response };
    }
    return { response, post: await readJson(response, operation) };
  }

  async function cleanupTestPost() {
    if (!createAttempted || !testSlug) {
      return;
    }

    const listResponse = await send(
      "/api/admin/posts",
      {},
      "cleanup_find_test_post"
    );
    if (!listResponse || listResponse.status !== 200) {
      failCleanup(
        "cleanup_find_test_post",
        "response",
        listResponse ? `HTTP_${listResponse.status}` : "FETCH_FAILED"
      );
      return;
    }

    const rows = await readJson(listResponse, "cleanup_find_test_post");
    if (!Array.isArray(rows)) {
      failCleanup("cleanup_find_test_post", "response", "INVALID_RESPONSE");
      return;
    }

    const matches = rows.filter((row) => row?.slug === testSlug);
    if (matches.length === 0) {
      return;
    }
    if (matches.length !== 1) {
      failCleanup("cleanup_find_test_post", "safety_check", "AMBIGUOUS_MATCH");
      return;
    }

    const candidateId = matches[0]?.id;
    if (
      !isValidId(candidateId) ||
      originalIds.has(candidateId) ||
      (createdId && candidateId !== createdId)
    ) {
      failCleanup("cleanup_validate_test_post", "safety_check", "ID_MISMATCH");
      return;
    }

    const details = await getPost(candidateId, "cleanup_verify_test_post");
    if (
      !details?.post ||
      details.post.id !== candidateId ||
      details.post.slug !== testSlug ||
      details.post.title_en !== testPost.title_en ||
      originalIds.has(details.post.id)
    ) {
      failCleanup("cleanup_verify_test_post", "safety_check", "POST_MISMATCH");
      return;
    }

    const deleteResponse = await send(
      `/api/admin/posts/${encodeURIComponent(candidateId)}`,
      { method: "DELETE" },
      "cleanup_delete_test_post"
    );
    if (!deleteResponse || deleteResponse.status !== 204) {
      failCleanup(
        "cleanup_delete_test_post",
        "response",
        deleteResponse ? `HTTP_${deleteResponse.status}` : "FETCH_FAILED"
      );
      return;
    }
  }

  async function verifyOriginalPosts() {
    if (originalSnapshots.size !== 4) {
      return;
    }

    const listResponse = await send(
      "/api/admin/posts",
      {},
      "verify_original_posts"
    );
    if (!listResponse || listResponse.status !== 200) {
      failCleanup(
        "verify_original_posts",
        "response",
        listResponse ? `HTTP_${listResponse.status}` : "FETCH_FAILED"
      );
      return;
    }
    const rows = await readJson(listResponse, "verify_original_posts");
    if (
      !Array.isArray(rows) ||
      originalIds.size !== originalSnapshots.size
    ) {
      failCleanup("verify_original_posts", "safety_check", "POST_SET_CHANGED");
      return;
    }
    report.finalPostCount = rows.length;
    report.checks.finalPostCountVerified = rows.length === 4;
    if (!report.checks.finalPostCountVerified) {
      failCleanup("verify_original_posts", "safety_check", "POST_COUNT_MISMATCH");
    }
    if (originalIds.size !== rows.filter((row) => originalIds.has(row?.id)).length) {
      failCleanup("verify_original_posts", "safety_check", "POST_SET_CHANGED");
      return;
    }

    for (const id of originalIds) {
      const details = await getPost(id, "verify_original_post");
      if (!details?.post || snapshot(details.post) !== originalSnapshots.get(id)) {
        failCleanup("verify_original_post", "safety_check", "POST_CHANGED");
        return;
      }
    }
    report.checks.originalPostsUnchanged = true;
  }

  try {
    const origin = globalThis.location?.origin;
    if (
      origin !== "http://localhost:3000" &&
      origin !== "http://127.0.0.1:3000"
    ) {
      stop("validate_local_origin", "configuration", "LOCALHOST_REQUIRED");
    }

    recordPhase("admin_authorization", "started");
    const stagingResponse = await send(
      "/api/admin/integration/staging-check",
      {},
      "verify_admin_and_staging"
    );
    if (!stagingResponse) {
      recordPhase(
        "admin_authorization",
        "failed",
        report.safeError?.code ?? "FETCH_FAILED"
      );
      throw new Error("Admin CRUD integration test stopped.");
    }
    if (stagingResponse.status === 401) {
      recordPhase("admin_authorization", "failed", "HTTP_401");
      stop("verify_admin_session", "response", "HTTP_401");
    }
    if (stagingResponse.status === 403) {
      recordPhase("admin_authorization", "failed", "HTTP_403");
      stop("verify_admin_allowlist", "response", "HTTP_403");
    }
    const staging = await readJson(
      stagingResponse,
      "verify_admin_and_staging"
    );
    report.checks.adminAuthorized = staging?.authorized === true;
    if (!report.checks.adminAuthorized) {
      recordPhase(
        "admin_authorization",
        "failed",
        report.safeError?.code ?? "ADMIN_AUTH_CHECK_FAILED"
      );
      stop("verify_admin_and_staging", "authorization", "ADMIN_AUTH_CHECK_FAILED");
    }
    recordPhase("admin_authorization", "passed");

    recordPhase("staging_identity_verification", "started");
    report.checks.stagingServerMatches = staging?.serverMatches === true;
    report.checks.stagingDatabaseMatches = staging?.databaseMatches === true;
    if (
      stagingResponse.status !== 200 ||
      !report.checks.adminAuthorized ||
      !report.checks.stagingServerMatches ||
      !report.checks.stagingDatabaseMatches
    ) {
      recordPhase(
        "staging_identity_verification",
        "failed",
        stagingResponse.status === 412
          ? "STAGING_IDENTITY_MISMATCH"
          : "STAGING_CHECK_FAILED"
      );
      stop("verify_admin_and_staging", "safety_check", "STAGING_CHECK_FAILED");
    }
    recordPhase("staging_identity_verification", "passed");

    recordPhase("crud_execution", "started");
    const listResponse = await send(
      "/api/admin/posts",
      {},
      "read_original_posts"
    );
    expectStatus(listResponse, 200, "read_original_posts");
    const originalPosts = await readJson(listResponse, "read_original_posts");
    if (!Array.isArray(originalPosts)) {
      stop("read_original_posts", "response", "INVALID_RESPONSE");
    }
    report.originalPostCount = originalPosts.length;
    if (originalPosts.length !== 4) {
      stop("verify_original_post_count", "safety_check", "POST_COUNT_MISMATCH");
    }

    for (const row of originalPosts) {
      if (!isValidId(row?.id) || originalIds.has(row.id)) {
        stop("snapshot_original_posts", "safety_check", "INVALID_POST_ID");
      }
      originalIds.add(row.id);
      const details = await getPost(row.id, "snapshot_original_post");
      if (!details?.post || details.post.id !== row.id) {
        stop("snapshot_original_post", "response", "POST_READ_FAILED");
      }
      originalSnapshots.set(row.id, snapshot(details.post));
    }

    report.checks.originalPostCountVerified = originalPosts.length === 4;
    if (
      typeof globalThis.confirmAdminCrudIntegrationWrite !== "function" ||
      await globalThis.confirmAdminCrudIntegrationWrite({
        adminAuthorized: report.checks.adminAuthorized,
        stagingServerMatches: report.checks.stagingServerMatches,
        stagingDatabaseMatches: report.checks.stagingDatabaseMatches,
        originalPostCount: report.originalPostCount,
        phases: report.phases,
      }) !== true
    ) {
      stop("confirm_staging_writes", "confirmation", "NOT_CONFIRMED");
    }

    const marker = globalThis.crypto.randomUUID().replaceAll("-", "");
    testSlug = `admin-crud-test-${marker}`;
    if (originalPosts.some((post) => post.slug === testSlug)) {
      stop("create_test_post", "safety_check", "SLUG_COLLISION");
    }
    const today = new Date().toISOString().slice(0, 10);
    testPost = {
      title_en: `Temporary Admin CRUD test ${marker}`,
      title_vi: `Kiểm tra CRUD tạm thời ${marker}`,
      slug: testSlug,
      category: "Integration test",
      date_publish: today,
      date_update: today,
      published: false,
      excerpt_en: "Temporary integration test record.",
      excerpt_vi: "Bản ghi kiểm tra tích hợp tạm thời.",
      content_en: "[]",
      content_vi: "[]",
    };

    createAttempted = true;
    const createResponse = await send(
      "/api/admin/posts",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(testPost),
      },
      "create_test_post"
    );
    expectStatus(createResponse, 201, "create_test_post");
    const created = await readJson(createResponse, "create_test_post");
    createdId = created?.id;
    if (!isValidId(createdId) || originalIds.has(createdId)) {
      stop("create_test_post", "safety_check", "CREATED_ID_INVALID");
    }
    report.checks.created = true;

    const createdRead = await getPost(createdId, "read_test_post");
    if (
      createdRead?.response?.status !== 200 ||
      createdRead.post?.id !== createdId ||
      createdRead.post?.slug !== testSlug ||
      createdRead.post?.published !== false
    ) {
      stop("read_test_post", "safety_check", "CREATED_POST_MISMATCH");
    }
    report.checks.read = true;

    const updatedTitle = `Updated temporary Admin CRUD test ${marker}`;
    const updateResponse = await send(
      `/api/admin/posts/${encodeURIComponent(createdId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title_en: updatedTitle,
          date_update: today,
          published: false,
        }),
      },
      "update_test_post"
    );
    expectStatus(updateResponse, 200, "update_test_post");
    const updateResult = await readJson(updateResponse, "update_test_post");
    if (updateResult?.id !== createdId) {
      stop("update_test_post", "safety_check", "UPDATED_ID_MISMATCH");
    }
    const updatedRead = await getPost(createdId, "verify_updated_test_post");
    if (
      updatedRead?.response?.status !== 200 ||
      updatedRead.post?.id !== createdId ||
      updatedRead.post?.slug !== testSlug ||
      updatedRead.post?.title_en !== updatedTitle ||
      updatedRead.post?.published !== false
    ) {
      stop("verify_updated_test_post", "safety_check", "UPDATE_NOT_VISIBLE");
    }
    report.checks.updated = true;

    if (
      originalIds.has(createdId) ||
      updatedRead.post.slug !== testSlug ||
      updatedRead.post.title_en !== updatedTitle
    ) {
      stop("delete_test_post", "safety_check", "DELETE_OWNERSHIP_CHECK_FAILED");
    }
    const deleteResponse = await send(
      `/api/admin/posts/${encodeURIComponent(createdId)}`,
      { method: "DELETE" },
      "delete_test_post"
    );
    expectStatus(deleteResponse, 204, "delete_test_post");
    const deletedRead = await send(
      `/api/admin/posts/${encodeURIComponent(createdId)}`,
      {},
      "verify_test_post_deleted"
    );
    if (deletedRead?.status !== 404) {
      stop("verify_test_post_deleted", "response", "POST_STILL_EXISTS");
    }
    report.checks.deleted = true;
    recordPhase("crud_execution", "passed");
  } catch (error) {
    if (!report.safeError) {
      setError("admin_crud_test", "execution", "TEST_FAILED");
    }
    if (
      report.phases.some(
        (event) => event.phase === "crud_execution" && event.status === "started"
      ) &&
      !report.phases.some(
        (event) => event.phase === "crud_execution" && event.status === "passed"
      )
    ) {
      recordPhase(
        "crud_execution",
        "failed",
        report.safeError?.code ?? "TEST_FAILED"
      );
    }
  } finally {
    recordPhase("cleanup", "started");
    await cleanupTestPost();
    await verifyOriginalPosts();
    const cleanupNotNeeded =
      !createAttempted && originalSnapshots.size !== 4;
    const cleanupPassed =
      cleanupNotNeeded ||
      report.checks.cleanupSucceeded &&
      report.checks.finalPostCountVerified &&
      report.checks.originalPostsUnchanged;
    recordPhase(
      "cleanup",
      cleanupNotNeeded ? "skipped" : cleanupPassed ? "passed" : "failed",
      cleanupPassed
        ? undefined
        : cleanupFailureCode ?? "CLEANUP_OR_INTEGRITY_FAILED"
    );
    const failedPhase = [...report.phases]
      .reverse()
      .find((event) => event.status === "failed");
    report.failedPhase = failedPhase?.phase ?? null;
    report.safeErrorCode =
      failedPhase?.code ?? report.safeError?.code ?? null;
    report.passed =
      Object.values(report.checks).every(Boolean) &&
      report.safeError === null;
  }

  globalThis.console.info(
    "[admin-crud-integration] safe summary",
    JSON.stringify(report)
  );
  return report;
};
