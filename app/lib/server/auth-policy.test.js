import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return {
        url: "data:text/javascript,export%20{}",
        shortCircuit: true,
      };
    }
    if (
      specifier === "../../../auth.js" &&
      context.parentURL?.endsWith("/app/lib/server/admin-auth.js")
    ) {
      return {
        url: "data:text/javascript,export%20async%20function%20auth()%7Breturn%20null%7D",
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const policy = await import("./auth-policy.js");
const {
  AdminAuthenticationError,
  AdminAuthorizationError,
  requireAdmin,
} =
  await import("./admin-auth.js");
const { createAuthOptions, MICROSOFT_CONSUMER_ISSUER } =
  await import("./auth-config.js");

const account = {
  provider: "microsoft-entra-id",
  providerAccountId: "stable-provider-subject",
};
const env = { AUTH_ADMIN_SUBJECT: "stable-provider-subject" };

test("consumer account validation requires the Microsoft provider and stable subject", () => {
  assert.equal(policy.isConsumerMicrosoftAccount(account, {}), true);
  assert.equal(
    policy.isConsumerMicrosoftAccount(account, {
      tid: policy.MICROSOFT_CONSUMER_TENANT_ID,
    }),
    true
  );
  assert.equal(
    policy.isConsumerMicrosoftAccount(account, { tid: "other-tenant" }),
    false
  );
  assert.equal(
    policy.isConsumerMicrosoftAccount(
      { ...account, provider: "other-provider" },
      {}
    ),
    false
  );
  assert.equal(
    policy.isConsumerMicrosoftAccount(
      { ...account, providerAccountId: "" },
      {}
    ),
    false
  );
});

test("admin allowlist matches only the configured provider subject", () => {
  assert.equal(policy.isAllowlistedAdminIdentity({
    subject: "stable-provider-subject",
    provider: "microsoft-entra-id",
  }, env), true);
  assert.equal(policy.isAllowlistedAdminIdentity({
    subject: "different-subject",
    provider: "microsoft-entra-id",
  }, env), false);
  assert.equal(policy.isAllowlistedAdminIdentity({
    subject: "stable-provider-subject",
    provider: "other-provider",
  }, env), false);
  assert.equal(policy.isAllowlistedAdminIdentity({
    subject: "stable-provider-subject",
    provider: "microsoft-entra-id",
    tenantId: "other-tenant",
  }, env), false);
});

test("missing AUTH_ADMIN_SUBJECT denies admin authorization", async () => {
  let sessionLookupCalled = false;
  const session = { user: { isAdmin: true } };

  assert.equal(
    policy.isAllowlistedAdminIdentity({
      subject: "stable-provider-subject",
      provider: "microsoft-entra-id",
    }, {}),
    false
  );
  assert.equal(policy.isAuthorizedAdminSession(session, {}), false);
  assert.equal(await policy.resolveAdminSession(async () => {
    sessionLookupCalled = true;
    return session;
  }, {}), null);
  assert.equal(sessionLookupCalled, false);
});

test("admin session helper rejects unauthorized sessions", async () => {
  assert.equal(
    await policy.resolveAdminSession(
      async () => ({ user: { isAdmin: false } }),
      env
    ),
    null
  );
  assert.deepEqual(
    await policy.resolveAdminSession(
      async () => ({ user: { isAdmin: true } }),
      env
    ),
    { user: { isAdmin: true } }
  );
});

test("requireAdmin returns 403 when AUTH_ADMIN_SUBJECT is missing", async () => {
  let sessionLookupCalled = false;
  await assert.rejects(
    requireAdmin(async () => {
      sessionLookupCalled = true;
      return { user: { isAdmin: true } };
    }, {}),
    (error) => {
      assert.ok(error instanceof AdminAuthorizationError);
      assert.equal(error.status, 403);
      return true;
    }
  );
  assert.equal(sessionLookupCalled, true);
});

test("requireAdmin returns 401 when no authenticated session exists", async () => {
  await assert.rejects(
    requireAdmin(async () => null, env),
    (error) => {
      assert.ok(error instanceof AdminAuthenticationError);
      assert.equal(error.status, 401);
      return true;
    }
  );
});

test("requireAdmin rejects a session whose subject does not match the allowlist", async () => {
  const options = createAuthOptions({
    AUTH_ADMIN_SUBJECT: "designated-subject",
    NODE_ENV: "development",
  });
  const token = await options.callbacks.jwt({
    token: {},
    account: {
      ...account,
      providerAccountId: "different-subject",
    },
    profile: { tid: policy.MICROSOFT_CONSUMER_TENANT_ID },
  });
  const session = await options.callbacks.session({
    session: { user: {} },
    token,
  });

  assert.equal(session.user.isAdmin, false);
  await assert.rejects(
    requireAdmin(async () => session, {
      AUTH_ADMIN_SUBJECT: "designated-subject",
    }),
    (error) => {
      assert.ok(error instanceof AdminAuthorizationError);
      assert.equal(error.status, 403);
      return true;
    }
  );
});

test("requireAdmin returns an allowlisted admin session", async () => {
  const session = { user: { isAdmin: true } };
  assert.equal(
    await requireAdmin(async () => session, env),
    session
  );
});

test("Auth.js uses the canonical consumer issuer, JWT sessions and least-privilege scopes", async () => {
  const options = createAuthOptions({
    AUTH_MICROSOFT_ENTRA_ID_ID: "test-client-id",
    AUTH_MICROSOFT_ENTRA_ID_SECRET: "test-client-secret",
    AUTH_ADMIN_SUBJECT: "stable-provider-subject",
    NODE_ENV: "development",
  });
  const provider = options.providers[0];

  assert.equal(provider.id, "microsoft-entra-id");
  assert.equal(
    MICROSOFT_CONSUMER_ISSUER,
    `https://login.microsoftonline.com/${policy.MICROSOFT_CONSUMER_TENANT_ID}/v2.0`
  );
  assert.equal(provider.options.issuer, MICROSOFT_CONSUMER_ISSUER);
  assert.equal(provider.authorization.params.scope, "openid profile email");
  assert.equal(options.session.strategy, "jwt");
  assert.equal(options.useSecureCookies, false);

  const allowedAccount = {
    ...account,
    providerAccountId: "stable-provider-subject",
  };
  assert.equal(await options.callbacks.signIn({
    account: allowedAccount,
    profile: { sub: allowedAccount.providerAccountId },
  }), true);
  assert.equal(await options.callbacks.signIn({
    account: { ...allowedAccount, provider: "other-provider" },
    profile: { sub: allowedAccount.providerAccountId },
  }), false);

  const token = await options.callbacks.jwt({
    token: {},
    account: allowedAccount,
    profile: { tid: policy.MICROSOFT_CONSUMER_TENANT_ID },
  });
  const session = await options.callbacks.session({
    session: { user: {} },
    token,
  });
  assert.equal(session.user.isAdmin, true);

  const productionOptions = createAuthOptions({
    AUTH_MICROSOFT_ENTRA_ID_ID: "test-client-id",
    AUTH_MICROSOFT_ENTRA_ID_SECRET: "test-client-secret",
    NODE_ENV: "production",
  });
  assert.equal(productionOptions.useSecureCookies, true);
  const unconfiguredToken = await productionOptions.callbacks.jwt({
    token: {},
    account: allowedAccount,
    profile: {},
  });
  const unconfiguredSession = await productionOptions.callbacks.session({
    session: { user: {} },
    token: unconfiguredToken,
  });
  assert.equal(unconfiguredSession.user.isAdmin, false);
});
