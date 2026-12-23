import { AppwriteException } from "appwrite";
import { appwriteConfig } from "./config";

const readActions = new Set([
  "publicPosts", "publicPost", "publicProfile", "publicPeople", "get", "listConnections",
  "commentCount", "listComments", "getComment", "getLikes",
]);

type ExecutionResponse = { status: string; responseStatusCode: number; responseBody: string };

// Public browsing has its own transport: the SDK includes browser cookies and
// cookieFallback even after session discovery has identified the visitor as a guest.
export async function executeAnonymous<T extends { action: string }>(request: T): Promise<ExecutionResponse> {
  if (!readActions.has(request.action)) throw new AppwriteException("Sign in to continue.", 401);
  const response = await fetch(`${appwriteConfig.url.replace(/\/+$/, "")}/functions/zeronet-follows/executions`, {
    method: "POST",
    credentials: "omit",
    headers: {
      "content-type": "application/json",
      "X-Appwrite-Project": appwriteConfig.projectId,
      "X-Appwrite-Response-Format": "1.4.0",
    },
    body: JSON.stringify({ body: JSON.stringify(request), async: false, path: "/", method: "POST",
      headers: { "content-type": "application/json" } }),
  });
  if (!response.ok) {
    throw new AppwriteException("This public content could not be loaded. Try again.", response.status);
  }
  const result: unknown = await response.json();
  if (!result || typeof result !== "object" || !("status" in result) || typeof result.status !== "string" ||
    !("responseStatusCode" in result) || typeof result.responseStatusCode !== "number" ||
    !("responseBody" in result) || typeof result.responseBody !== "string") {
    throw new AppwriteException("This public content could not be loaded. Try again.", 502);
  }
  return result as ExecutionResponse;
}
