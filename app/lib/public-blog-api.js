async function requestJson(url, fetchImpl) {
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error("PUBLIC_BLOG_API_ERROR");
  }
  return response.json();
}

export async function fetchPublishedPosts(fetchImpl = fetch) {
  const posts = await requestJson("/api/posts", fetchImpl);
  if (!Array.isArray(posts)) {
    throw new Error("PUBLIC_BLOG_API_ERROR");
  }
  return posts;
}

export async function fetchPublishedPost(slug, fetchImpl = fetch) {
  const response = await fetchImpl(`/api/posts/${encodeURIComponent(slug)}`);
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error("PUBLIC_BLOG_API_ERROR");
  }
  return response.json();
}

export function getAdjacentPublishedPosts(posts, currentDate) {
  if (!currentDate) {
    return { previous: null, next: null };
  }

  let previous = null;
  let next = null;
  for (const post of posts) {
    const date = post.date_publish;
    if (typeof date !== "string") {
      continue;
    }

    if (
      date < currentDate &&
      (!previous || date > previous.date_publish)
    ) {
      previous = post;
    } else if (
      date > currentDate &&
      (!next || date < next.date_publish)
    ) {
      next = post;
    }
  }

  const navigationPost = (post) => post && ({
    slug: post.slug,
    title_en: post.title_en,
    title_vi: post.title_vi,
  });

  return {
    previous: navigationPost(previous),
    next: navigationPost(next),
  };
}
