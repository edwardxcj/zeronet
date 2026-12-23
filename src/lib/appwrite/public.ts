import { AppwriteException, Functions, type Models } from "appwrite";
import { z } from "zod";
import { appwriteConfig, client } from "./config";
import { normalizeImageUrls } from "./imageUrls";

const functions = new Functions(client);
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
  const result = await functions.createExecution("zeronet-follows", JSON.stringify(request), false, "/", "POST", { "content-type": "application/json" });
  if (result.status !== "completed" || result.responseStatusCode < 200 || result.responseStatusCode >= 300) {
    throw new AppwriteException("This public content could not be loaded. Try again.", result.responseStatusCode);
  }
  return JSON.parse(result.responseBody);
}

export async function getPublicPosts(input: Omit<Extract<PublicRequest, { action: "publicPosts" }>, "action"> = {}) {
  const page = postsPage.parse(await execute({ action: "publicPosts", ...input }));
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
  const result = z.object({ documents: z.array(profile), total: z.number().int().nonnegative(), nextCursor: z.string().nullable() })
    .parse(await execute({ action: "publicPeople", cursor, limit }));
  return normalizeImageUrls(result, appwriteConfig.url) as unknown as {
    documents: Models.Document[]; total: number; nextCursor: string | null;
  };
}
