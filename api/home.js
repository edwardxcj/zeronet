import { z } from "zod";

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/);
const publicUrl = z.string().refine((value) => {
  if (!value) return true;
  if (value.startsWith("/") && !value.startsWith("//") && !value.includes("\\")) return true;
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
});

// Explicit fields, including media JSON, are the only data allowed into the
// shared cache. Never retain raw relationship documents or request credentials.
const profile = z.object({
  $id: id,
  name: z.string(),
  username: z.string(),
  imageUrl: publicUrl,
});
const mediaItem = z.object({
  type: z.enum(["image", "video"]),
  fileId: id,
  url: publicUrl.refine((value) => !!value),
  mimeType: z.string(),
  posterId: id.optional(),
  posterUrl: publicUrl.optional(),
  duration: z.number().finite().positive().optional(),
});
const media = z.string().transform((value, context) => {
  try {
    return JSON.stringify(z.array(mediaItem).max(6).parse(JSON.parse(value)));
  } catch {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid public media" });
    return z.NEVER;
  }
}).nullish();
const post = z.object({
  $id: id,
  $createdAt: z.string(),
  $updatedAt: z.string(),
  caption: z.string(),
  imageId: z.union([id, z.literal("")]),
  imageUrl: publicUrl,
  media,
  location: z.string().optional(),
  tags: z.array(z.string()),
  creator: profile.nullable(),
  likes: z.array(id).optional(),
});
function page(item, maximum) {
  return z.object({
    documents: z.array(item).max(maximum),
    total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    nextCursor: id.nullable(),
  }).superRefine((value, context) => {
    const ids = value.documents.map((document) => document.$id);
    if (value.total < ids.length || new Set(ids).size !== ids.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid public page" });
    }
  });
}
const postsPage = page(post, 20);
const peoplePage = page(profile, 10);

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
    if (!id.safeParse(project).success ||
      !/^https:\/\/[a-z0-9-]+\.cloud\.appwrite\.io\/v1$/.test(endpoint ?? "")) return failure(503);

    const action = view === "posts"
      ? { action: "publicPosts", order: "created" }
      : { action: "publicPeople", limit: 10 };
    try {
      const response = await fetch(endpoint + "/functions/zeronet-follows/executions", {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(3000),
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
      if (result.status !== "completed" || result.responseStatusCode !== 200 ||
        typeof result.responseBody !== "string") return failure(502);
      const data = (view === "posts" ? postsPage : peoplePage).parse(JSON.parse(result.responseBody));
      // Keep the reader's actual cursor, even if it omitted a deleted relation.
      // Reconstructing it from the rendered rows could skip or repeat posts.
      return Response.json(data, {
        headers: {
          "Cache-Control": "public, max-age=0, must-revalidate",
          "Vercel-CDN-Cache-Control": "public, s-maxage=15, stale-while-revalidate=15",
        },
      });
    } catch {
      return failure(502);
    }
  },
};
