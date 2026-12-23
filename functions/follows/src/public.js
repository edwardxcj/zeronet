import { SocialError, SocialUpstreamError } from "./social.js";

const isId = (value) => typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(value);
const actions = new Set(["publicPosts", "publicPost", "publicProfile", "publicPeople"]);
export const isPublicAction = (action) => actions.has(action);
const optionalId = (value) => value === undefined || value === null || isId(value);

export function validPublicRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const keys = {
    publicPosts: ["action", "cursor", "order", "search", "creatorId"],
    publicPost: ["action", "postId"],
    publicProfile: ["action", "targetId"],
    publicPeople: ["action", "cursor", "limit"],
  }[body.action];
  if (!Array.isArray(keys) || Object.keys(body).some((key) => !keys.includes(key))) return false;
  switch (body.action) {
    case "publicPosts": return optionalId(body.cursor) && optionalId(body.creatorId) &&
      (body.order === undefined || ["created", "updated"].includes(body.order)) &&
      (body.search === undefined || typeof body.search === "string" && body.search.length <= 200);
    case "publicPost": return isId(body.postId);
    case "publicProfile": return isId(body.targetId);
    case "publicPeople": return optionalId(body.cursor) &&
      (body.limit === undefined || Number.isInteger(body.limit) && body.limit >= 1 && body.limit <= 100);
    default: return false;
  }
}

const equal = (attribute, values) => ({ method: "equal", attribute, values });
const select = (values) => ({ method: "select", values });
const limit = (value) => ({ method: "limit", values: [value] });
const order = (method, attribute) => ({ method, attribute });
function query(path, queries) {
  const params = new URLSearchParams(queries.map((item, index) => [`queries[${index}]`, JSON.stringify(item)]));
  return `${path}?${params}`;
}
async function read(response, publicResource = false) {
  if (response.ok) return response.json();
  if (publicResource && [401, 403, 404].includes(response.status)) throw new SocialError(404, "Content not found.");
  throw new SocialUpstreamError(response, await response.json().catch(() => ({})));
}
function page(value, size, cursor) {
  if (!Array.isArray(value?.documents) || value.documents.length > size ||
    !Number.isSafeInteger(value.total) || value.total < 0) throw new Error("Invalid public page");
  const seen = new Set();
  for (const row of value.documents) {
    if (!isId(row?.$id) || row.$id === cursor || seen.has(row.$id)) throw new Error("Invalid public cursor");
    seen.add(row.$id);
  }
  return { ...value, nextCursor: value.documents.length === size ? value.documents.at(-1).$id : null };
}
function safeUrl(value) {
  if (typeof value !== "string") return "";
  if (value.startsWith("/") && !value.startsWith("//") && !value.includes("\\")) return value;
  try { return ["https:", "http:"].includes(new URL(value).protocol) ? value : ""; } catch { return ""; }
}
function profileDTO(profile, bio = false) {
  if (!isId(profile?.$id)) return null;
  return { $id: profile.$id,
    name: typeof profile.name === "string" ? profile.name : "ZeroNet member",
    username: typeof profile.username === "string" ? profile.username : "",
    imageUrl: safeUrl(profile.imageUrl),
    ...(bio ? { bio: typeof profile.bio === "string" ? profile.bio : "" } : {}),
  };
}
function mediaDTO(value) {
  if (typeof value === "string") { try { value = JSON.parse(value); } catch { return null; } }
  if (!Array.isArray(value)) return null;
  const result = [];
  for (const item of value.slice(0, 6)) {
    if (!item || !["image", "video"].includes(item.type) || !isId(item.fileId) || !safeUrl(item.url)) continue;
    result.push({ type: item.type, fileId: item.fileId, url: safeUrl(item.url),
      mimeType: typeof item.mimeType === "string" ? item.mimeType : "",
      ...(isId(item.posterId) ? { posterId: item.posterId } : {}),
      ...(safeUrl(item.posterUrl) ? { posterUrl: safeUrl(item.posterUrl) } : {}),
      ...(typeof item.duration === "number" && Number.isFinite(item.duration) && item.duration > 0 ? { duration: item.duration } : {}),
    });
  }
  return result.length ? JSON.stringify(result) : null;
}
const relationId = (value) => typeof value === "string" ? value : value?.$id;

export function createPublicService({ request, publicRequest, usersPath, postsPath }) {
  const publicFields = ["$id", "name", "username", "imageUrl", "bio"];
  const postFields = ["$id", "$createdAt", "$updatedAt", "caption", "location", "tags", "imageId", "imageUrl", "media"];
  const getProfile = async (id) => {
    const row = await read(await request(query(`${usersPath}/${encodeURIComponent(id)}`, [select(publicFields)])), true);
    if (!isId(row?.$id) || row.$id !== id) throw new Error("Invalid public profile");
    return profileDTO(row, true);
  };

  async function postsDTO(rows) {
    if (!rows.length) return [];
    const ids = rows.map((row) => row.$id);
    // Content comes from the permission-filtered request. Admin reads are limited
    // to relationship IDs for these already-confirmed public posts and safe profiles.
    const relations = page(await read(await request(query(postsPath, [equal("$id", ids), limit(ids.length),
      select(["$id", "creator.$id", "likes.$id"])]))), ids.length);
    const matchingRelations = relations.documents.filter((row) => ids.includes(row.$id));
    const byId = new Map(matchingRelations.map((row) => [row.$id, row]));
    const creatorIds = [...new Set(matchingRelations.map((row) => relationId(row.creator)).filter(isId))];
    const creators = new Map();
    for (let offset = 0; offset < creatorIds.length; offset += 25) {
      const batch = creatorIds.slice(offset, offset + 25);
      const profiles = page(await read(await request(query(usersPath, [equal("$id", batch), limit(batch.length), select(publicFields)]))), batch.length);
      for (const row of profiles.documents) if (batch.includes(row.$id)) creators.set(row.$id, profileDTO(row));
    }
    return rows.flatMap((row) => {
      const relation = byId.get(row.$id);
      if (!relation) return [];
      if (!Array.isArray(relation.likes)) throw new Error("Public likes unavailable");
      const likes = relation.likes.map(relationId);
      if (!likes.every(isId)) throw new Error("Public likes unavailable");
      return [{ $id: row.$id,
        $createdAt: typeof row.$createdAt === "string" ? row.$createdAt : "",
        $updatedAt: typeof row.$updatedAt === "string" ? row.$updatedAt : "",
        caption: typeof row.caption === "string" ? row.caption : "",
        location: typeof row.location === "string" ? row.location : "",
        tags: Array.isArray(row.tags) ? row.tags.filter((tag) => typeof tag === "string") : [],
        imageId: isId(row.imageId) ? row.imageId : "",
        imageUrl: safeUrl(row.imageUrl), media: mediaDTO(row.media),
        creator: creators.get(relationId(relation.creator)) ?? null,
        likes: [...new Set(likes)],
      }];
    });
  }

  async function posts(body) {
    const size = 20;
    const queries = [select(postFields), order("orderDesc", body.order === "updated" ? "$updatedAt" : "$createdAt"),
      order("orderDesc", "$id"), limit(size)];
    if (body.search?.trim()) queries.push({ method: "search", attribute: "caption", values: [body.search.trim()] });
    if (body.creatorId) queries.push(equal("creator", [body.creatorId]));
    if (body.cursor) queries.push({ method: "cursorAfter", values: [body.cursor] });
    const result = page(await read(await publicRequest(query(postsPath, queries)), true), size, body.cursor);
    return { documents: await postsDTO(result.documents), total: result.total, nextCursor: result.nextCursor };
  }

  async function dispatch(body) {
    if (!validPublicRequest(body)) throw new SocialError(400, "Invalid public request.");
    switch (body.action) {
      case "publicPosts": return posts(body);
      case "publicPost": {
        const row = await read(await publicRequest(query(`${postsPath}/${encodeURIComponent(body.postId)}`, [select(postFields)])), true);
        if (row?.$id !== body.postId) throw new Error("Invalid public post");
        const [post] = await postsDTO([row]);
        if (!post) throw new SocialError(404, "Content not found.");
        return { post };
      }
      case "publicProfile": {
        const profile = await getProfile(body.targetId);
        const result = await posts({ creatorId: body.targetId });
        return { profile: { ...profile, posts: result.documents, postCount: result.total } };
      }
      case "publicPeople": {
        const size = body.limit ?? 50;
        const queries = [select(publicFields), order("orderAsc", "$id"), limit(size)];
        if (body.cursor) queries.push({ method: "cursorAfter", values: [body.cursor] });
        const result = page(await read(await request(query(usersPath, queries))), size, body.cursor);
        return { documents: result.documents.map((row) => profileDTO(row, true)), total: result.total, nextCursor: result.nextCursor };
      }
      default: throw new SocialError(400, "Invalid public request.");
    }
  }
  return { dispatch };
}
