// Restrict the optimizer to this deployment's public Appwrite bucket.
// These IDs come from the same deployment variables as the Vite client.
const bucket = process.env.VITE_APPWRITE_STORAGE_ID?.trim();
const project = process.env.VITE_APPWRITE_PROJECT_ID?.trim();
const id = /^[A-Za-z0-9_-]{1,36}$/;

export const config = {
  rewrites: [
    {
      source: "/:page(sign-in|sign-up|forgot-password|reset-password|explore|saved|notifications|all-users|create-post)",
      destination: "/index.html",
    },
    {
      source: "/:section(posts|profile|update-post|update-profile)/:path+",
      destination: "/index.html",
    },
  ],
  images: {
    sizes: [96, 640],
    formats: ["image/webp"],
    minimumCacheTTL: 60,
    localPatterns: [],
    remotePatterns: bucket && project && id.test(bucket) && id.test(project) ? [{
      protocol: "https",
      hostname: "fra.cloud.appwrite.io",
      port: "",
      pathname: "^/v1/storage/buckets/" + bucket + "/files/[A-Za-z0-9_.-]+/view$",
      search: "?project=" + project,
    }] : [],
  },
};
