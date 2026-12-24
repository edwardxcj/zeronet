import type { ComponentPropsWithoutRef } from "react";

import { appwriteMediaCrossOrigin } from "@/lib/publicMedia";

type Props = Pick<ComponentPropsWithoutRef<"img">, "alt" | "className" | "loading" | "width" | "height"> & {
  src: string;
  size: 96 | 640;
  original?: boolean;
};

export default function FeedImage({ src, alt, className, loading, width, height }: Props) {
  return (
    <img
      alt={alt}
      className={className}
      loading={loading}
      width={width}
      height={height}
      decoding="async"
      crossOrigin={appwriteMediaCrossOrigin(src)}
      src={src}
    />
  );
}
