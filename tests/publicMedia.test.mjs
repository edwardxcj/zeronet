import assert from "node:assert/strict";
import test from "node:test";
import { appwriteMediaCrossOrigin } from "../src/lib/publicMedia.ts";

test("public Appwrite photo, video and avatar URLs load without cross-site session cookies", () => {
  for (const value of [
    "https://cloud.appwrite.io/v1/storage/buckets/photos/files/photo/view?project=p",
    "https://fra.cloud.appwrite.io/v1/storage/buckets/photos/files/video/view?project=p",
    "https://syd.cloud.appwrite.io/v1/storage/buckets/photos/files/cover/preview?project=p",
    "https://cloud.appwrite.io/v1/avatars/initials?name=Creator&project=p",
    new URL("https://fra.cloud.appwrite.io/v1/storage/buckets/photos/files/photo/view?project=p"),
  ]) assert.equal(appwriteMediaCrossOrigin(value), "anonymous");
});

test("icons, local previews and unrelated hosts retain their normal loading behavior", () => {
  for (const value of [
    "/assets/icons/profile-placeholder.svg", "/assets/images/zeronet-logo.svg",
    "blob:https://zeronet.vercel.app/preview", "data:image/png;base64,AA==",
    "https://images.example.test/photo.jpg", "https://cloud.appwrite.io.example.test/v1/storage/buckets/a/files/b/view",
    "https://evilcloud.appwrite.io/v1/avatars/initials", "https://fra.cloud.appwrite.io/v1/account",
    "https://fra.cloud.appwrite.io/assets/logo.svg", "javascript:alert(1)", null, undefined, 1,
  ]) assert.equal(appwriteMediaCrossOrigin(value), undefined);
});
