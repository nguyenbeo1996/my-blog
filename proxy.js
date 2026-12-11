import { NextResponse } from "next/server";
import { auth } from "./auth.js";

export function protectAdminNavigation(request) {
  if (request.auth?.user?.isAdmin === true) {
    return NextResponse.next();
  }

  const loginUrl = new URL("/login", request.url);
  if (request.auth) {
    loginUrl.searchParams.set("error", "AccessDenied");
  } else {
    loginUrl.searchParams.set(
      "callbackUrl",
      `${request.nextUrl.pathname}${request.nextUrl.search}`
    );
  }
  return NextResponse.redirect(loginUrl);
}

export default auth(protectAdminNavigation);

export const config = {
  matcher: ["/admin/:path*"],
};
