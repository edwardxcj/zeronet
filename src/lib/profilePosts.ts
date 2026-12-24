import type { Models } from "appwrite";

// A public profile already includes its first page. Reuse it only when it is
// provably the complete set; incomplete sets still need the server's real cursor.
export function completeProfilePosts(profile?: { [key: string]: unknown; posts?: unknown; postCount?: unknown } | null): Models.Document[] | undefined {
  if (!profile || !Array.isArray(profile.posts) || !Number.isSafeInteger(profile.postCount) ||
    profile.postCount !== profile.posts.length || profile.posts.length > 20) return undefined;
  const seen = new Set<string>();
  for (const post of profile.posts) {
    if (!post || typeof post !== "object" || typeof post.$id !== "string" ||
      !post.$id || seen.has(post.$id)) return undefined;
    seen.add(post.$id);
  }
  return profile.posts;
}
