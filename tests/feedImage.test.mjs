import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const moduleUrl = (source) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const source = await readFile(new URL("../src/components/shared/FeedImage.tsx", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
});
const imports = {
  "@/lib/appwrite/config": moduleUrl('export const appwriteConfig={storageId:"photos",projectId:"zero"};'),
  "@/lib/portfolio": new URL("../src/lib/portfolio.ts", import.meta.url).href,
  "@/lib/publicMedia": new URL("../src/lib/publicMedia.ts", import.meta.url).href,
  "react/jsx-runtime": new URL("../node_modules/react/jsx-runtime.js", import.meta.url).href,
};
const executable = outputText.replace(/from "([^"]+)"/g, (_match, specifier) => {
  assert.ok(imports[specifier], specifier);
  return `from "${imports[specifier]}"`;
});
const { default: FeedImage } = await import(moduleUrl(executable));
const original = "https://fra.cloud.appwrite.io/v1/storage/buckets/photos/files/photo-1/view?project=zero";

test("normal feed visits request a thumbnail and a failed thumbnail falls back to its original once", () => {
  const image = FeedImage({ src: original, size: 640, alt: "Post photo", loading: "lazy" });
  const resized = new URL(image.props.src, "https://zeronet.vercel.app");
  assert.equal(resized.pathname, "/_vercel/image");
  assert.equal(resized.searchParams.get("w"), "640");
  assert.equal(resized.searchParams.get("url"), original);
  assert.equal(image.props.loading, "lazy");
  assert.equal(image.props.decoding, "async");
  assert.equal(image.props.crossOrigin, "anonymous");
  let current = image.props.src;
  let changes = 0;
  const target = { getAttribute: () => current, set src(value) { current = value; changes++; } };
  image.props.onError({ currentTarget: target });
  assert.equal(current, original);
  image.props.onError({ currentTarget: target });
  assert.equal(changes, 1, "an unavailable original must not enter an error retry loop");
});

test("avatars use the small thumbnail while details and other image hosts preserve originals", () => {
  assert.equal(new URL(FeedImage({ src: original, size: 96, alt: "Creator" }).props.src,
    "https://zeronet.vercel.app").searchParams.get("w"), "96");
  for (const props of [
    { src: original, original: true },
    { src: "https://images.example.test/photo.jpg" },
    { src: original + "&token=private" },
  ]) {
    const image = FeedImage({ ...props, size: 640, alt: "Photo" });
    assert.equal(image.props.src, props.src);
    assert.equal(image.props.onError, undefined);
  }
});
