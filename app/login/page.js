"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { signIn, signOut } from "next-auth/react";

function LoginContent() {
  const searchParams = useSearchParams();
  const callbackUrl = searchParams.get("callbackUrl");
  const redirectTo = callbackUrl?.startsWith("/") && !callbackUrl.startsWith("//")
    ? callbackUrl
    : "/admin";
  const accessDenied = searchParams.get("error") === "AccessDenied";
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  async function handleMicrosoftSignIn() {
    setLoading(true);
    setError(null);
    try {
      await signIn(
        "microsoft-entra-id",
        { redirectTo },
        { prompt: "select_account" }
      );
    } catch {
      setError("Microsoft sign-in could not be started. Please try again.");
      setLoading(false);
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOut({ redirectTo: "/login" });
    } catch {
      setError("Sign out could not be completed. Please try again.");
      setSigningOut(false);
    }
  }

  return (
    <div
      className="min-h-screen bg-[#FDFCF7] dark:bg-[#121211] flex items-center justify-center px-4"
    >
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <Link
            href="/"
            className="inline-flex items-center text-xs font-mono text-[#AC9E85] hover:text-[#824D3B] dark:hover:text-[#D4A373] transition-colors"
          >
            ← Back to blog
          </Link>
          <h1 className="mt-6 text-2xl font-bold tracking-tight text-[#2C2C2C] dark:text-[#F3F4F6]">
            Admin Login
          </h1>
          <p className="mt-1 text-sm text-[#AC9E85] dark:text-[#8B8B87]">
            Sign in with your designated Microsoft account
          </p>
        </div>

        {accessDenied && (
          <div
            role="alert"
            className="mb-4 px-3 py-2.5 rounded border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/20"
          >
            <p className="text-xs text-red-600 dark:text-red-400">
              This Microsoft account is not authorized to manage the blog.
            </p>
            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              className="mt-2 text-xs font-semibold underline disabled:opacity-50"
            >
              {signingOut ? "Signing out..." : "Sign out and choose another account"}
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mb-4 px-3 py-2.5 rounded border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/20"
          >
            <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
          </div>
        )}

        <button
          type="button"
          onClick={handleMicrosoftSignIn}
          disabled={loading}
          className="w-full py-2.5 px-4 bg-[#824D3B] hover:bg-[#6B3E2F] active:scale-[0.98] text-white text-sm font-semibold rounded transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading ? "Redirecting to Microsoft..." : "Continue with Microsoft"}
        </button>

        <p className="mt-6 text-center text-xs text-[#AC9E85] dark:text-[#666665]">
          Only the allowlisted Microsoft Personal Account can access Admin.
        </p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <main
          role="status"
          className="min-h-screen bg-[#FDFCF7] dark:bg-[#121211] flex items-center justify-center text-sm text-[#AC9E85]"
        >
          Loading sign-in...
        </main>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
