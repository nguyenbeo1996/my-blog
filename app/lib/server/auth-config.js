import "server-only";
import MicrosoftEntraID from "next-auth/providers/microsoft-entra-id";
import {
  MICROSOFT_CONSUMER_TENANT_ID,
  isAllowlistedAdminIdentity,
  isConsumerMicrosoftAccount,
  MICROSOFT_ENTRA_PROVIDER_ID,
} from "./auth-policy.js";

export const MICROSOFT_CONSUMER_ISSUER =
  `https://login.microsoftonline.com/${MICROSOFT_CONSUMER_TENANT_ID}/v2.0`;

export function createAuthOptions(env = process.env) {
  const microsoftProvider = MicrosoftEntraID({
    clientId: env.AUTH_MICROSOFT_ENTRA_ID_ID,
    clientSecret: env.AUTH_MICROSOFT_ENTRA_ID_SECRET,
    issuer: MICROSOFT_CONSUMER_ISSUER,
  });
  microsoftProvider.authorization = {
    ...microsoftProvider.authorization,
    params: {
      ...microsoftProvider.authorization.params,
      scope: "openid profile email",
    },
  };
  microsoftProvider.profile = (profile) => ({
    id: profile.sub,
    name: profile.name ?? null,
    email: profile.email ?? profile.preferred_username ?? null,
    image: null,
  });

  return {
    providers: [microsoftProvider],
    session: {
      strategy: "jwt",
    },
    useSecureCookies: env.NODE_ENV === "production",
    callbacks: {
      signIn({ account, profile }) {
        return isConsumerMicrosoftAccount(account, profile);
      },
      jwt({ token, account, profile }) {
        if (
          account?.provider === MICROSOFT_ENTRA_PROVIDER_ID &&
          typeof account.providerAccountId === "string"
        ) {
          token.sub = account.providerAccountId;
          token.authProvider = account.provider;
          if (typeof profile?.tid === "string") {
            token.tenantId = profile.tid;
          }
        }
        return token;
      },
      session({ session, token }) {
        if (session.user) {
          session.user.isAdmin = isAllowlistedAdminIdentity({
            subject: token.sub,
            provider: token.authProvider,
            tenantId: token.tenantId,
          }, env);
        }
        return session;
      },
    },
  };
}
