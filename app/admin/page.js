"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { getSession, signOut } from "next-auth/react";
import {
  AdminPostsApiError,
  adminPostsApi,
} from "../lib/admin-posts-api.js";

export default function AdminPage() {
  const [user, setUser] = useState(null);
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState(null);
  const [pageErrorNeedsSignIn, setPageErrorNeedsSignIn] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [sessionWarning, setSessionWarning] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [updatingId, setUpdatingId] = useState(null);

  useEffect(() => {
    const controller = new AbortController();

    async function loadAdminData() {
      try {
        const data = await adminPostsApi.list({ signal: controller.signal });
        if (!Array.isArray(data)) {
          throw new AdminPostsApiError("INVALID_RESPONSE");
        }
        if (!controller.signal.aborted) {
          setPosts(data);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          const safeError = error instanceof AdminPostsApiError
            ? error
            : new AdminPostsApiError("REQUEST_FAILED");
          setPageError(safeError);
          setPageErrorNeedsSignIn(
            safeError.code === "UNAUTHENTICATED" ||
            safeError.code === "FORBIDDEN"
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }

      if (!controller.signal.aborted) {
        try {
          const session = await getSession();
          if (!controller.signal.aborted) {
            setUser(session?.user ?? null);
          }
        } catch {
          if (!controller.signal.aborted) {
            setSessionWarning("Signed-in account details are unavailable.");
          }
        }
      }
    }

    loadAdminData();
    return () => controller.abort();
  }, []);

  async function handleLogout() {
    setActionError(null);
    try {
      await signOut({ redirectTo: "/login" });
    } catch {
      setActionError("Sign out could not be completed. Please try again.");
    }
  }

  async function handleDelete(post) {
    const confirmed = window.confirm(
      `Delete "${post.title_en}"?\n\nThis action cannot be undone.`
    );
    if (!confirmed) return;

    setActionError(null);
    setDeletingId(post.id);
    try {
      await adminPostsApi.delete(post.id);
      setPosts((current) => current.filter((item) => item.id !== post.id));
    } catch (error) {
      setActionError(
        error instanceof AdminPostsApiError
          ? error.message
          : "The post could not be deleted. Please try again."
      );
    } finally {
      setDeletingId(null);
    }
  }

  async function handleTogglePublished(post) {
    setActionError(null);
    setUpdatingId(post.id);
    try {
      await adminPostsApi.update(post.id, { published: !post.published });
      setPosts((prev) =>
        prev.map((item) =>
          item.id === post.id
            ? { ...item, published: !item.published }
            : item
        )
      );
    } catch (error) {
      setActionError(
        error instanceof AdminPostsApiError
          ? error.message
          : "The publication status could not be changed. Please try again."
      );
    } finally {
      setUpdatingId(null);
    }
  }

  return (
    <div
      suppressHydrationWarning
      className="min-h-screen bg-[#FDFCF7] dark:bg-[#121211] text-[#2C2C2C] dark:text-[#E2E2E2] font-sans antialiased"
    >
      {/* ── Top Bar ── */}
      <header className="border-b border-[#E5E3DB] dark:border-[#2C2C2A] bg-white dark:bg-[#1A1A19]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between">
          {/* Brand */}
          <div className="flex items-center gap-4">
            <Link
              href="/"
              className="text-xs font-mono text-[#AC9E85] hover:text-[#824D3B] dark:hover:text-[#D4A373] transition-colors"
            >
              ← Blog
            </Link>
            <span className="text-[#DCD5C6] dark:text-[#2C2C2A]">|</span>
            <span className="text-sm font-semibold text-[#2C2C2C] dark:text-[#F3F4F6]">
              Admin Dashboard
            </span>
          </div>

          {/* User email + Logout */}
          <div className="flex items-center gap-3">
            {user && (
              <span className="hidden sm:block text-xs text-[#AC9E85] dark:text-[#8B8B87] font-mono">
                {user.email || "Administrator"}
              </span>
            )}
            <button
              onClick={handleLogout}
              type="button"
              className="px-3 py-1.5 text-xs font-semibold border border-[#DCD5C6] dark:border-[#40403F] rounded text-[#6B5B4C] dark:text-[#A0A0A0] hover:border-[#824D3B] hover:text-[#824D3B] dark:hover:text-[#D4A373] transition-all"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      {/* ── Main Content ── */}
      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-10">
        <Link href="/admin/genealogy" className="mb-6 inline-block text-sm underline">
          Family tree access
        </Link>
        {sessionWarning && (
          <p role="status" className="mb-4 text-xs text-[#AC9E85]">
            {sessionWarning}
          </p>
        )}

        {pageError && (
          <div
            role="alert"
            className="mb-6 px-4 py-3 bg-red-50 border border-red-200 text-red-600 rounded text-sm"
          >
            <p>{pageError.message}</p>
            {pageErrorNeedsSignIn && (
              <Link href="/login" className="mt-2 inline-block underline">
                Return to Microsoft sign in
              </Link>
            )}
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            className="mb-6 px-4 py-3 bg-red-50 border border-red-200 text-red-600 rounded text-sm"
          >
            {actionError}
          </div>
        )}

        {/* Page heading + Add New Post button */}
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-xl font-bold text-[#2C2C2C] dark:text-[#F3F4F6]">
              Posts
            </h1>
            <p className="mt-0.5 text-xs text-[#AC9E85] dark:text-[#8B8B87]">
              {posts.length} {posts.length === 1 ? "post" : "posts"} total
            </p>
          </div>

          {!pageError && (
            <Link
              href="/admin/new"
              className="px-4 py-2 text-xs font-semibold bg-[#824D3B] text-white rounded hover:bg-[#6B3E2F] transition-all"
            >
              + Add New Post
            </Link>
          )}
        </div>

        {/* ── Loading ── */}
        {loading && (
          <div className="py-16 text-center text-sm text-[#AC9E85] dark:text-[#8B8B87]">
            Loading posts...
          </div>
        )}

        {/* ── Posts ── */}
        {!loading && !pageError && (
          <div className="space-y-4 lg:hidden">
            {posts.length === 0 && (
              <div className="py-12 text-center text-sm text-[#AC9E85] dark:text-[#8B8B87]">
                No posts yet.
              </div>
            )}

            {posts.map((post) => (
              <article
                key={post.id}
                className="min-w-0 rounded border border-[#E5E3DB] dark:border-[#2C2C2A] bg-white dark:bg-[#1A1A19] p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="break-words text-sm font-medium text-[#2C2C2C] dark:text-[#F3F4F6]">
                      {post.title_en || "—"}
                    </h2>
                    {post.title_vi && (
                      <p className="mt-0.5 break-words text-xs text-[#AC9E85] dark:text-[#8B8B87]">
                        {post.title_vi}
                      </p>
                    )}
                  </div>
                  <span
                    className={`shrink-0 rounded px-2 py-1 text-xs font-semibold ${
                      post.published
                        ? "bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300"
                        : "bg-[#F3EFDF] text-[#6B5B4C] dark:bg-[#222220] dark:text-[#A0A0A0]"
                    }`}
                  >
                    {post.published ? "Published" : "Draft"}
                  </span>
                </div>

                <dl className="mt-4 grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
                  <div className="min-w-0">
                    <dt className="text-xs font-semibold text-[#6B5B4C] dark:text-[#A0A0A0]">
                      Category
                    </dt>
                    <dd className="mt-1 break-words text-xs text-[#824D3B] dark:text-[#D4A373]">
                      {post.category || "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold text-[#6B5B4C] dark:text-[#A0A0A0]">
                      Publication date
                    </dt>
                    <dd className="mt-1 whitespace-nowrap text-xs font-mono text-[#AC9E85] dark:text-[#8B8B87]">
                      {post.date_publish || "—"}
                    </dd>
                  </div>
                </dl>

                <div className="mt-4 grid grid-cols-2 gap-2">
                  <Link
                    href={`/admin/edit/${post.id}`}
                    className="flex min-h-11 items-center justify-center rounded border border-[#DCD5C6] px-3 py-2 text-xs font-medium text-[#6B5B4C] transition-colors hover:border-[#824D3B] hover:text-[#824D3B] dark:border-[#40403F] dark:text-[#A0A0A0] dark:hover:text-[#D4A373]"
                  >
                    Edit
                  </Link>
                  <button
                    type="button"
                    onClick={() => handleTogglePublished(post)}
                    disabled={updatingId === post.id || deletingId === post.id}
                    className="min-h-11 rounded border border-[#DCD5C6] px-3 py-2 text-xs font-medium text-[#6B5B4C] transition-colors hover:border-[#824D3B] hover:text-[#824D3B] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#40403F] dark:text-[#A0A0A0] dark:hover:text-[#D4A373]"
                  >
                    {updatingId === post.id
                      ? "Updating..."
                      : post.published ? "Unpublish" : "Publish"}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(post)}
                    disabled={deletingId === post.id || updatingId === post.id}
                    className="col-span-2 min-h-11 rounded border border-red-200 px-3 py-2 text-xs font-medium text-red-500 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950/20"
                  >
                    {deletingId === post.id ? "Deleting..." : "Delete"}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}

        {!loading && !pageError && (
          <div className="hidden border border-[#E5E3DB] dark:border-[#2C2C2A] rounded overflow-hidden lg:block">
            {/* Table header */}
            <div className="grid grid-cols-12 gap-2 px-4 py-3 bg-[#F3EFDF] dark:bg-[#1C1C1B] border-b border-[#E5E3DB] dark:border-[#2C2C2A]">
              <div className="col-span-5 text-xs font-semibold text-[#6B5B4C] dark:text-[#A0A0A0] uppercase tracking-wide">
                Title
              </div>
              <div className="col-span-2 text-xs font-semibold text-[#6B5B4C] dark:text-[#A0A0A0] uppercase tracking-wide">
                Category
              </div>
              <div className="col-span-2 text-xs font-semibold text-[#6B5B4C] dark:text-[#A0A0A0] uppercase tracking-wide">
                Date
              </div>
              <div className="col-span-1 text-xs font-semibold text-[#6B5B4C] dark:text-[#A0A0A0] uppercase tracking-wide">
                Live
              </div>
              <div className="col-span-2 text-xs font-semibold text-[#6B5B4C] dark:text-[#A0A0A0] uppercase tracking-wide text-right">
                Actions
              </div>
            </div>

            {/* Empty state */}
            {posts.length === 0 && (
              <div className="py-12 text-center text-sm text-[#AC9E85] dark:text-[#8B8B87]">
                No posts yet.
              </div>
            )}

            {/* Post rows */}
            {posts.map((post, index) => (
              <div
                key={post.id}
                className={`grid grid-cols-12 gap-2 px-4 py-3.5 items-center transition-colors hover:bg-[#F9F7F0] dark:hover:bg-[#1C1C1B] ${
                  index !== posts.length - 1
                    ? "border-b border-[#E5E3DB] dark:border-[#2C2C2A]"
                    : ""
                }`}
              >
                {/* Title (EN + VI subtitle) */}
                <div className="col-span-5 min-w-0">
                  <p className="text-sm font-medium text-[#2C2C2C] dark:text-[#F3F4F6] truncate">
                    {post.title_en || "—"}
                  </p>
                  <p className="text-xs text-[#AC9E85] dark:text-[#8B8B87] truncate mt-0.5">
                    {post.title_vi || ""}
                  </p>
                </div>

                {/* Category */}
                <div className="col-span-2">
                  <span className="inline-block px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-[#F3EFDF] dark:bg-[#222220] border border-[#DCD5C6] dark:border-[#40403F] text-[#824D3B] dark:text-[#D4A373] rounded">
                    {post.category || "—"}
                  </span>
                </div>

                {/* Date */}
                <div className="col-span-2">
                  <span className="text-xs font-mono text-[#AC9E85] dark:text-[#8B8B87]">
                    {post.date_publish || "—"}
                  </span>
                </div>

                {/* Published toggle */}
                <div className="col-span-1">
                  <button
                    onClick={() => handleTogglePublished(post)}
                    disabled={updatingId === post.id || deletingId === post.id}
                    title={post.published ? "Click to unpublish" : "Click to publish"}
                    className={`w-8 h-4 rounded-full transition-colors duration-200 relative ${
                      post.published
                        ? "bg-green-500"
                        : "bg-[#DCD5C6] dark:bg-[#40403F]"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 w-3 h-3 bg-white rounded-full shadow transition-transform duration-200 ${
                        post.published ? "translate-x-4" : "translate-x-0.5"
                      }`}
                    />
                  </button>
                </div>

                {/* Actions: Edit + Delete */}
                <div className="col-span-2 flex items-center justify-end gap-2">
                  {/* Edit */}
                  <Link
                    href={`/admin/edit/${post.id}`}
                    className="px-2.5 py-1 text-xs font-medium border border-[#DCD5C6] dark:border-[#40403F] rounded text-[#AC9E85] dark:text-[#666665] hover:border-[#824D3B] hover:text-[#824D3B] dark:hover:text-[#D4A373] transition-colors"
                  >
                    Edit
                  </Link>

                  {/* Delete */}
                  <button
                    onClick={() => handleDelete(post)}
                    disabled={deletingId === post.id || updatingId === post.id}
                    className="px-2.5 py-1 text-xs font-medium border border-red-200 dark:border-red-900 rounded text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {deletingId === post.id ? "..." : "Delete"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
