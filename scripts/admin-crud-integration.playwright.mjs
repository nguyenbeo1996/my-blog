import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { chromium } from "playwright";

const LOCAL_ORIGIN = "http://localhost:3000";
const CONFIRMATION_FLAG = "--confirm-staging-crud";
const INTEGRATION_SCRIPT = fileURLToPath(new URL(
  "./admin-crud-integration.browser.js",
  import.meta.url
));

const SAFE_PHASES = new Set([
  "browser_launch",
  "browser_context",
  "localhost_navigation",
  "microsoft_sign_in",
  "admin_authorization",
  "staging_identity_verification",
  "crud_execution",
  "cleanup",
  "browser_cleanup",
]);
const SAFE_STATUSES = new Set([
  "started",
  "waiting",
  "passed",
  "failed",
  "skipped",
]);

function logPhase(logger, phase, status, code) {
  const entry = { phase, status };
  if (typeof code === "string" && /^[A-Z0-9_]{1,64}$/.test(code)) {
    entry.errorCode = code;
  }
  logger.info("[admin-crud-integration] phase", JSON.stringify(entry));
}

function logCorePhases(logger, events, startIndex = 0) {
  if (!Array.isArray(events)) {
    return startIndex;
  }

  for (let index = startIndex; index < events.length; index += 1) {
    const event = events[index];
    if (
      !SAFE_PHASES.has(event?.phase) ||
      !SAFE_STATUSES.has(event?.status)
    ) {
      continue;
    }
    logPhase(logger, event.phase, event.status, event.code);
  }
  return events.length;
}

function safeFailure(code, phase) {
  const error = new Error(code);
  error.code = code;
  error.phase = phase;
  return error;
}

function wait(ms, signal) {
  return new Promise((resolveWait, rejectWait) => {
    if (signal?.aborted) {
      rejectWait(safeFailure("CANCELLED", "microsoft_sign_in"));
      return;
    }

    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolveWait();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      rejectWait(safeFailure("CANCELLED", "microsoft_sign_in"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function waitForAdminStagingAuthorization({
  request,
  logger = console,
  signal,
  timeoutMs = 300_000,
  pollIntervalMs = 2_000,
  sleep = wait,
  onAuthenticated = () => {},
} = {}) {
  if (typeof request?.get !== "function") {
    throw safeFailure("ADMIN_API_UNAVAILABLE", "admin_authorization");
  }

  const deadline = Date.now() + timeoutMs;
  let pendingLogged = false;
  logPhase(logger, "admin_authorization", "started");

  while (Date.now() < deadline) {
    if (signal?.aborted) {
      logPhase(logger, "admin_authorization", "failed", "CANCELLED");
      throw safeFailure("CANCELLED", "microsoft_sign_in");
    }

    let response;
    try {
      response = await request.get(
        `${LOCAL_ORIGIN}/api/admin/integration/staging-check`,
        { timeout: Math.min(10_000, Math.max(1, deadline - Date.now())) }
      );
    } catch {
      if (!pendingLogged) {
        logPhase(
          logger,
          "admin_authorization",
          "waiting",
          "ADMIN_API_UNAVAILABLE"
        );
        pendingLogged = true;
      }
      await sleep(Math.min(pollIntervalMs, Math.max(0, deadline - Date.now())), signal);
      continue;
    }

    const status = response.status();
    if (status === 401 || status === 403) {
      if (!pendingLogged) {
        logPhase(logger, "admin_authorization", "waiting", `HTTP_${status}`);
        pendingLogged = true;
      }
      await sleep(Math.min(pollIntervalMs, Math.max(0, deadline - Date.now())), signal);
      continue;
    }

    let body;
    try {
      body = await response.json();
    } catch {
      logPhase(
        logger,
        "admin_authorization",
        "failed",
        "ADMIN_AUTH_RESPONSE_INVALID"
      );
      throw safeFailure(
        "ADMIN_AUTH_RESPONSE_INVALID",
        "admin_authorization"
      );
    }

    if (body?.authorized !== true) {
      if (!pendingLogged) {
        logPhase(
          logger,
          "admin_authorization",
          "waiting",
          "ADMIN_AUTH_PENDING"
        );
        pendingLogged = true;
      }
      await sleep(Math.min(pollIntervalMs, Math.max(0, deadline - Date.now())), signal);
      continue;
    }

    logPhase(logger, "admin_authorization", "passed");
    onAuthenticated();
    logPhase(logger, "staging_identity_verification", "started");

    if (
      status !== 200 ||
      body.serverMatches !== true ||
      body.databaseMatches !== true
    ) {
      const code = status === 412
        ? "STAGING_IDENTITY_MISMATCH"
        : "STAGING_CHECK_FAILED";
      logPhase(logger, "staging_identity_verification", "failed", code);
      throw safeFailure(code, "staging_identity_verification");
    }

    logPhase(logger, "staging_identity_verification", "passed");
    return;
  }

  logPhase(logger, "admin_authorization", "failed", "ADMIN_AUTH_TIMEOUT");
  throw safeFailure("ADMIN_AUTH_TIMEOUT", "admin_authorization");
}

export async function runAdminCrudPlaywright({
  launchBrowser = () =>
    chromium.launch({ headless: false, channel: "chrome" }),
  confirmWrite = async () => false,
  logger = console,
  signal,
  waitForAuthorization = waitForAdminStagingAuthorization,
} = {}) {
  let browser;
  let context;
  let corePhaseCount = 0;
  const lifecycleController = new AbortController();
  const abortLifecycle = () => lifecycleController.abort();
  let browserDisconnected;

  try {
    logPhase(logger, "browser_launch", "started");
    try {
      browser = await launchBrowser();
    } catch {
      logPhase(logger, "browser_launch", "failed", "CHROME_LAUNCH_FAILED");
      throw safeFailure("CHROME_LAUNCH_FAILED", "browser_launch");
    }
    logPhase(logger, "browser_launch", "passed");
    browserDisconnected = () => lifecycleController.abort();
    browser.on("disconnected", browserDisconnected);
    if (signal?.aborted) {
      abortLifecycle();
    } else {
      signal?.addEventListener("abort", abortLifecycle, { once: true });
    }

    logPhase(logger, "browser_context", "started");
    try {
      context = await browser.newContext();
    } catch {
      logPhase(logger, "browser_context", "failed", "BROWSER_CONTEXT_FAILED");
      throw safeFailure("BROWSER_CONTEXT_FAILED", "browser_context");
    }
    let page;
    try {
      page = await context.newPage();
    } catch {
      logPhase(logger, "browser_context", "failed", "BROWSER_CONTEXT_FAILED");
      throw safeFailure("BROWSER_CONTEXT_FAILED", "browser_context");
    }
    logPhase(logger, "browser_context", "passed");

    logPhase(logger, "localhost_navigation", "started");
    try {
      await page.goto(
        `${LOCAL_ORIGIN}/api/auth/signin?callbackUrl=${encodeURIComponent(LOCAL_ORIGIN)}`,
        { waitUntil: "domcontentloaded" }
      );
    } catch {
      logPhase(
        logger,
        "localhost_navigation",
        "failed",
        "LOCAL_APP_UNAVAILABLE"
      );
      throw safeFailure("LOCAL_APP_UNAVAILABLE", "localhost_navigation");
    }
    logPhase(logger, "localhost_navigation", "passed");

    logPhase(logger, "microsoft_sign_in", "started");
    logger.info(
      "[admin-crud-integration] sign in with the designated Microsoft account in the opened browser; waiting up to 5 minutes"
    );
    let signInVerified = false;
    try {
      await waitForAuthorization({
        request: context.request,
        logger,
        signal: lifecycleController.signal,
        timeoutMs: 300_000,
        pollIntervalMs: 2_000,
        onAuthenticated: () => {
          signInVerified = true;
          logPhase(logger, "microsoft_sign_in", "passed");
        },
      });
    } catch (error) {
      if (!signInVerified) {
        const code = error?.code === "CANCELLED"
          ? "CANCELLED"
          : error?.code === "ADMIN_AUTH_TIMEOUT"
            ? "ADMIN_AUTH_TIMEOUT"
            : "MICROSOFT_SIGNIN_NOT_COMPLETED";
        logPhase(logger, "microsoft_sign_in", "failed", code);
      }
      throw error?.code
        ? error
        : safeFailure("MICROSOFT_SIGNIN_NOT_COMPLETED", "microsoft_sign_in");
    }
    if (!signInVerified) {
      logPhase(
        logger,
        "admin_authorization",
        "failed",
        "ADMIN_AUTH_NOT_VERIFIED"
      );
      logPhase(
        logger,
        "microsoft_sign_in",
        "failed",
        "ADMIN_AUTH_NOT_VERIFIED"
      );
      throw safeFailure("ADMIN_AUTH_NOT_VERIFIED", "admin_authorization");
    }

    logPhase(logger, "localhost_navigation", "started");
    try {
      await page.goto(LOCAL_ORIGIN, { waitUntil: "domcontentloaded" });
    } catch {
      logPhase(
        logger,
        "localhost_navigation",
        "failed",
        "LOCAL_APP_UNAVAILABLE"
      );
      throw safeFailure("LOCAL_APP_UNAVAILABLE", "localhost_navigation");
    }
    logPhase(logger, "localhost_navigation", "passed");

    try {
      await page.exposeFunction(
        "confirmAdminCrudIntegrationWrite",
        async (preflight) => {
          corePhaseCount = logCorePhases(
            logger,
            preflight?.phases,
            corePhaseCount
          );
          const safePreflight = {
            adminAuthorized: preflight?.adminAuthorized === true,
            stagingServerMatches: preflight?.stagingServerMatches === true,
            stagingDatabaseMatches: preflight?.stagingDatabaseMatches === true,
            originalPostCount: Number.isInteger(preflight?.originalPostCount)
              ? preflight.originalPostCount
              : null,
          };
          logger.info(
            "[admin-crud-integration] read-only preflight",
            JSON.stringify(safePreflight)
          );
          if (
            !safePreflight.adminAuthorized ||
            !safePreflight.stagingServerMatches ||
            !safePreflight.stagingDatabaseMatches ||
            safePreflight.originalPostCount !== 4
          ) {
            return false;
          }
          return (await confirmWrite(safePreflight)) === true;
        }
      );
    } catch {
      logPhase(
        logger,
        "admin_authorization",
        "failed",
        "ADMIN_AUTHORIZATION_SETUP_FAILED"
      );
      throw safeFailure(
        "ADMIN_AUTHORIZATION_SETUP_FAILED",
        "admin_authorization"
      );
    }

    logPhase(logger, "crud_execution", "started");
    try {
      try {
        await page.addScriptTag({ path: INTEGRATION_SCRIPT });
      } catch {
        logPhase(
          logger,
          "crud_execution",
          "failed",
          "TEST_SCRIPT_LOAD_FAILED"
        );
        throw safeFailure("TEST_SCRIPT_LOAD_FAILED", "crud_execution");
      }

      let report;
      try {
        report = await page.evaluate(() =>
          globalThis.runAdminCrudIntegrationTest()
        );
      } catch {
        logPhase(
          logger,
          "crud_execution",
          "failed",
          "BROWSER_EVALUATION_FAILED"
        );
        throw safeFailure(
          "BROWSER_EVALUATION_FAILED",
          "crud_execution"
        );
      }
      corePhaseCount = logCorePhases(logger, report?.phases, corePhaseCount);
      logger.info(
        "[admin-crud-integration] safe summary",
        JSON.stringify(report)
      );
      if (!report?.passed) {
        logger.error(
          "[admin-crud-integration] failed phase",
          JSON.stringify({
            phase: report?.failedPhase ?? "crud_execution",
            errorCode: report?.safeErrorCode ?? "TEST_FAILED",
          })
        );
      }
      return report;
    } catch (error) {
      if (error?.code) {
        throw error;
      }
      throw safeFailure("BROWSER_TEST_FAILED", "crud_execution");
    }
  } finally {
    signal?.removeEventListener("abort", abortLifecycle);
    if (browser && browserDisconnected) {
      browser.removeListener("disconnected", browserDisconnected);
    }
    if (context) {
      try {
        await context.close();
      } catch {
        logPhase(
          logger,
          "browser_cleanup",
          "failed",
          "BROWSER_CONTEXT_CLOSE_FAILED"
        );
      }
    }
    if (browser) {
      try {
        await browser.close();
      } catch {
        logPhase(
          logger,
          "browser_cleanup",
          "failed",
          "BROWSER_CLOSE_FAILED"
        );
      }
    }
  }
}

function ask(prompt, signal) {
  if (signal?.aborted) {
    return Promise.reject(safeFailure("CANCELLED", "crud_execution"));
  }

  return new Promise((resolveAnswer, rejectAnswer) => {
    const readline = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const finish = (error, answer) => {
      signal?.removeEventListener("abort", onAbort);
      readline.removeListener("SIGINT", onInterrupt);
      readline.close();
      if (error) {
        rejectAnswer(error);
      } else {
        resolveAnswer(answer);
      }
    };
    const onAbort = () =>
      finish(safeFailure("CANCELLED", "crud_execution"));
    const onInterrupt = () => onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    readline.once("SIGINT", onInterrupt);
    readline.question(prompt, (answer) => finish(null, answer));
  });
}

async function main() {
  if (!process.argv.includes(CONFIRMATION_FLAG)) {
    console.error(
      `Explicit confirmation flag required. Run: node .\\scripts\\admin-crud-integration.playwright.mjs ${CONFIRMATION_FLAG}`
    );
    process.exitCode = 2;
    return;
  }
  if (
    process.argv.some(
      (argument) =>
        argument.startsWith("--") && argument !== CONFIRMATION_FLAG
    )
  ) {
    console.error("Unsupported command-line option.");
    process.exitCode = 2;
    return;
  }

  const controller = new AbortController();
  const onSigint = () => controller.abort();
  process.on("SIGINT", onSigint);
  try {
    const report = await runAdminCrudPlaywright({
      signal: controller.signal,
      confirmWrite: async () =>
        (await ask(
          "Type blog-staging to confirm temporary CRUD writes: ",
          controller.signal
        )) === "blog-staging",
    });
    process.exitCode = report.passed ? 0 : 1;
  } catch (error) {
    const allowedCodes = new Set([
      "CHROME_LAUNCH_FAILED",
      "BROWSER_CONTEXT_FAILED",
      "LOCAL_APP_UNAVAILABLE",
      "MICROSOFT_SIGNIN_NOT_COMPLETED",
      "ADMIN_AUTHORIZATION_SETUP_FAILED",
      "ADMIN_AUTH_NOT_VERIFIED",
      "ADMIN_API_UNAVAILABLE",
      "ADMIN_AUTH_RESPONSE_INVALID",
      "ADMIN_AUTH_TIMEOUT",
      "STAGING_IDENTITY_MISMATCH",
      "STAGING_CHECK_FAILED",
      "CANCELLED",
      "TEST_SCRIPT_LOAD_FAILED",
      "BROWSER_EVALUATION_FAILED",
      "BROWSER_TEST_FAILED",
    ]);
    const code = allowedCodes.has(error?.code) ? error.code : "PLAYWRIGHT_RUN_FAILED";
    const phase = SAFE_PHASES.has(error?.phase)
      ? error.phase
      : "playwright_runner";
    console.error(
      "[admin-crud-integration] failed phase",
      JSON.stringify({ phase, errorCode: code })
    );
    process.exitCode = 1;
  } finally {
    process.removeListener("SIGINT", onSigint);
  }
}

const invokedPath = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : null;
if (invokedPath === import.meta.url) {
  await main();
}
