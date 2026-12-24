import type { ComponentPropsWithoutRef } from "react";

import { appwriteConfig } from "@/lib/appwrite/config";
import { thumbnail } from "@/lib/portfolio";
import { appwriteMediaCrossOrigin } from "@/lib/publicMedia";

type Props = Pick<ComponentPropsWithoutRef<"img">, "alt" | "className" | "loading" | "width" | "height"> & {
  src: string;
  size: 96 | 640;
  original?: boolean;
};

export default function FeedImage({ src, size, original = false, ...props }: Props) {
  const url = original ? src : thumbnail(src, size, appwriteConfig.storageId, appwriteConfig.projectId);
  return (
    <img
      {...props}
      decoding="async"
      crossOrigin={appwriteMediaCrossOrigin(src)}
      src={url}
      onError={url === src ? undefined : event => {
        const img = event.currentTarget;
        if (img.getAttribute("src") === url) img.src = src;
      }}
    />
  );
}
