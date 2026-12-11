import NextAuth from "next-auth";
import { createAuthOptions } from "./app/lib/server/auth-config.js";

const { handlers, auth, signIn, signOut } =
  NextAuth(createAuthOptions());

export { handlers, auth, signIn, signOut };
