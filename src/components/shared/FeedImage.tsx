import type { ComponentPropsWithoutRef } from "react";

import { appwriteConfig } from "@/lib/appwrite/config";
import { portfolioPreview, thumbnail } from "@/lib/portfolio";
import { appwriteMediaCrossOrigin } from "@/lib/publicMedia";

type Props = Pick<ComponentPropsWithoutRef<"img">, "alt" | "className" | "loading"> & {
  src: string;
  size: 96 | 640;
};

export default function FeedImage({ src, size, ...props }: Props) {
  const url = portfolioPreview
    ? thumbnail(src, size, appwriteConfig.storageId, appwriteConfig.projectId)
    : src;
  return (
    <img
      {...props}
      crossOrigin={appwriteMediaCrossOrigin(src)}
      src={url}
      onError={url === src ? undefined : event => {
        const img = event.currentTarget;
        if (img.getAttribute("src") === url) img.src = src;
      }}
    />
  );
}
