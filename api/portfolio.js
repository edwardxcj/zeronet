import { z } from "zod";

// Only the fields displayed by the public home feed can enter the shared cache.
const profile = z.object({
  $id: z.string().min(1), name: z.string(), username: z.string(), imageUrl: z.string(),
});
const post = z.object({
  $id: z.string().min(1), $createdAt: z.string(), $updatedAt: z.string(),
  caption: z.string(), imageId: z.string(), imageUrl: z.string(),
  media: z.string().nullish(), location: z.string().optional(), tags: z.array(z.string()),
  creator: profile.nullable(), likes: z.array(z.string()).optional(),
});
const page = (item) => z.object({
  documents: z.array(item), total: z.number().int().nonnegative(), nextCursor: z.string().nullable(),
});
const postsPage = page(post);
const peoplePage = page(profile);

function failure(status) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

export default {
  async fetch(request) {
    if (request.method !== "GET") return failure(405);
    const query = new URL(request.url).searchParams;
    const view = query.get("view");
    if (query.size !== 1 || !["posts", "people"].includes(view)) return failure(400);

    const project = process.env.VITE_APPWRITE_PROJECT_ID?.trim();
    const endpoint = process.env.VITE_APPWRITE_URL?.trim().replace(/\/+$/, "")
      .replace(/^https:\/\/cloud\.appwrite\.io\/v1$/, "https://fra.cloud.appwrite.io/v1");
    if (!project || !/^https:\/\/[a-z0-9-]+\.cloud\.appwrite\.io\/v1$/.test(endpoint)) return failure(503);

    // Never forward cookies, authentication or client-supplied function arguments.
    const action = view === "posts"
      ? { action: "publicPosts", order: "created" }
      : { action: "publicPeople", limit: 3 };
    try {
      const response = await fetch(endpoint + "/functions/zeronet-follows/executions", {
        method: "POST", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(3000),
        headers: {
          "Content-Type": "application/json",
          "X-Appwrite-Project": project,
          "X-Appwrite-Response-Format": "1.4.0",
        },
        body: JSON.stringify({
          body: JSON.stringify(action), async: false, path: "/", method: "POST",
          headers: { "content-type": "application/json" },
        }),
      });
      if (!response.ok) return failure(502);
      const result = await response.json();
      if (result.status !== "completed" || result.responseStatusCode !== 200) return failure(502);
      const data = JSON.parse(result.responseBody);
      const { documents, total } = view === "posts" ? postsPage.parse(data) : peoplePage.parse(data);
      const visible = view === "posts"
        ? documents.filter((item) => item.creator).slice(0, 2)
        : documents.slice(0, 3);
      return Response.json({ documents: visible, total, nextCursor: null }, {
        headers: {
          "Cache-Control": "public, max-age=10",
          "Vercel-CDN-Cache-Control": "public, s-maxage=20, stale-while-revalidate=20",
        },
      });
    } catch {
      return failure(502);
    }
  },
};
