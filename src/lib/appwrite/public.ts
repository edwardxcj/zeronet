import { AppwriteException, type Models } from "appwrite";
import { z } from "zod";
import { appwriteConfig } from "./config";
import { normalizeImageUrls } from "./imageUrls";
import { portfolioPreview } from "../portfolio";
import { executeAnonymous } from "./anonymous";
import { readPublicHome } from "../publicHome";

const documentId = z.string().min(1);
const profile = z.object({
  $id: documentId,
  name: z.string(),
  username: z.string(),
  imageUrl: z.string(),
});
const post = z.object({
  $id: documentId,
  $createdAt: z.string(),
  $updatedAt: z.string(),
  caption: z.string(),
  imageId: z.string(),
  imageUrl: z.string(),
  media: z.string().nullable().optional(),
  location: z.string().optional(),
  tags: z.array(z.string()),
  creator: profile.nullable(),
  likes: z.array(z.string()).optional(),
});
const postsPage = z.object({
  documents: z.array(post),
  total: z.number().int().nonnegative(),
  nextCursor: z.string().nullable(),
});
type PublicRequest =
  | { action: "publicPosts"; cursor?: string; order?: "created" | "updated"; search?: string; creatorId?: string }
  | { action: "publicPost"; postId: string }
  | { action: "publicProfile"; targetId: string }
  | { action: "publicPeople"; cursor?: string; limit?: number };

async function execute(request: PublicRequest): Promise<unknown> {
  const result = await executeAnonymous(request);
  if (result.status !== "completed" || result.responseStatusCode < 200 || result.responseStatusCode >= 300) {
    throw new AppwriteException("This public content could not be loaded. Try again.", result.responseStatusCode);
  }
  return JSON.parse(result.responseBody);
}

// A failed cache or an older deployment must not leave an empty preview.
async function readPage<T>(request: PublicRequest, schema: z.ZodType<T>, view?: "posts" | "people") {
  if (portfolioPreview && view) {
    try {
      const response = await fetch("/api/portfolio?view=" + view, {
        signal: AbortSignal.timeout(3000),
      });
      if (response.ok) return schema.parse(await response.json());
    } catch {
      // Retry through the existing anonymous public reader below.
    }
  }
  if (!portfolioPreview && view) {
    return readPublicHome(view, (value) => schema.parse(value), async () => schema.parse(await execute(request)));
  }
  return schema.parse(await execute(request));
}

export async function getPublicPosts(input: Omit<Extract<PublicRequest, { action: "publicPosts" }>, "action"> = {}) {
  const home = input.order === "created" && (portfolioPreview
    ? !input.cursor && !input.creatorId && !input.search
    : input.cursor === undefined && input.creatorId === undefined && input.search === undefined);
  const page = await readPage({ action: "publicPosts", ...input }, postsPage, home ? "posts" : undefined);
  if (portfolioPreview && home) {
    page.documents = page.documents.filter(item => item.creator).slice(0, 2);
    page.nextCursor = null;
  }
  return normalizeImageUrls(page, appwriteConfig.url) as unknown as {
    documents: Models.Document[]; total: number; nextCursor: string | null;
  };
}

export async function getPublicPost(postId: string) {
  const result = z.object({ post }).parse(await execute({ action: "publicPost", postId }));
  return normalizeImageUrls(result.post, appwriteConfig.url) as unknown as Models.Document;
}

export async function getPublicProfile(targetId: string) {
  const result = z.object({ profile: profile.extend({
    bio: z.string(), posts: z.array(post), postCount: z.number().int().nonnegative(),
  }) }).parse(await execute({ action: "publicProfile", targetId }));
  return normalizeImageUrls(result.profile, appwriteConfig.url) as unknown as Models.Document;
}

export async function getPublicPeople(cursor?: string, limit?: number) {
  const result = await readPage(
    { action: "publicPeople", cursor, limit: portfolioPreview ? 3 : limit },
    z.object({ documents: z.array(profile), total: z.number().int().nonnegative(), nextCursor: z.string().nullable() }),
    (portfolioPreview ? !cursor : cursor === undefined && limit === 10) ? "people" : undefined,
  );
  return normalizeImageUrls(result, appwriteConfig.url) as unknown as {
    documents: Models.Document[]; total: number; nextCursor: string | null;
  };
}
