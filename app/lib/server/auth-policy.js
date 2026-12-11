export const MICROSOFT_ENTRA_PROVIDER_ID = "microsoft-entra-id";
export const MICROSOFT_CONSUMER_TENANT_ID =
  "9188040d-6c67-4c5b-b112-36a304b66dad";

export function isConsumerMicrosoftAccount(account, profile) {
  return (
    account?.provider === MICROSOFT_ENTRA_PROVIDER_ID &&
    typeof account.providerAccountId === "string" &&
    account.providerAccountId.length > 0 &&
    (
      typeof profile?.tid !== "string" ||
      profile.tid === MICROSOFT_CONSUMER_TENANT_ID
    )
  );
}

export function isAllowlistedAdminIdentity(identity, env = process.env) {
  return (
    typeof env.AUTH_ADMIN_SUBJECT === "string" &&
    env.AUTH_ADMIN_SUBJECT.length > 0 &&
    identity?.provider === MICROSOFT_ENTRA_PROVIDER_ID &&
    typeof identity.subject === "string" &&
    identity.subject.length > 0 &&
    identity.subject === env.AUTH_ADMIN_SUBJECT &&
    (
      typeof identity.tenantId !== "string" ||
      identity.tenantId === MICROSOFT_CONSUMER_TENANT_ID
    )
  );
}

export function isAuthorizedAdminSession(session, env = process.env) {
  return (
    typeof env.AUTH_ADMIN_SUBJECT === "string" &&
    env.AUTH_ADMIN_SUBJECT.length > 0 &&
    session?.user?.isAdmin === true
  );
}

export async function resolveAdminSession(getSession, env = process.env) {
  if (
    typeof env.AUTH_ADMIN_SUBJECT !== "string" ||
    env.AUTH_ADMIN_SUBJECT.length === 0
  ) {
    return null;
  }

  const session = await getSession();
  return isAuthorizedAdminSession(session, env) ? session : null;
}
