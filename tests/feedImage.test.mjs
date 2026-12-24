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
  "@/lib/publicMedia": new URL("../src/lib/publicMedia.ts", import.meta.url).href,
  "react/jsx-runtime": new URL("../node_modules/react/jsx-runtime.js", import.meta.url).href,
};
const executable = outputText.replace(/from "([^"]+)"/g, (_match, specifier) => {
  assert.ok(imports[specifier], specifier);
  return `from "${imports[specifier]}"`;
});
const { default: FeedImage } = await import(moduleUrl(executable));
const original = "https://fra.cloud.appwrite.io/v1/storage/buckets/photos/files/photo-1/view?project=zero";

test("feed, grid and avatar size hints always request the unchanged original file", () => {
  for (const size of [96, 640]) {
    for (const originalHint of [undefined, false, true]) {
      const image = FeedImage({ src: original, size, original: originalHint, alt: "Post photo", loading: "lazy", className: "h-full w-full object-contain", width: 32, height: 32 });
      assert.equal(image.props.src, original);
      assert.equal(image.props.loading, "lazy");
      assert.equal(image.props.decoding, "async");
      assert.equal(image.props.crossOrigin, "anonymous");
      assert.equal(image.props.className, "h-full w-full object-contain");
      assert.equal(image.props.alt, "Post photo");
      assert.equal(image.props.width, 32);
      assert.equal(image.props.height, 32);
      assert.equal(image.props.size, undefined);
      assert.equal(image.props.original, undefined);
      assert.equal(image.props.onError, undefined);
    }
  }
});

test("original query parameters and other image sources are preserved without a resizing fallback", () => {
  for (const src of [original + "&custom=keep", original + "&token=private", "https://images.example.test/photo.jpg", "/assets/icons/profile-placeholder.svg"]) {
    const image = FeedImage({ src, original: false, size: 640, alt: "Photo" });
    assert.equal(image.props.src, src);
    assert.equal(image.props.onError, undefined);
  }
});
