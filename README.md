# ZeroNet

**A responsive photo and short-video sharing app built with React, TypeScript, and Appwrite.**

Publish up to six photos or a 60-second video in one post. Save a draft on your device, follow creators and pick up where you left off in the feed.

**[Open the live demo](https://zeronet.vercel.app/)** · [Features](#features) · [Run locally](#run-locally)

[![ZeroNet sign-in page with a neon street at night](docs/images/sign-in.jpg)](https://zeronet.vercel.app/)

<details>
<summary>See the signed-in feed</summary>

![ZeroNet desktop interface with the photo feed and creator cards](https://github.com/edwardxcj/zeronet/assets/54835538/8fe47cfa-c6d9-4ad8-98e5-cd0c005eaa63)

</details>

## Features

- **Browse before joining.** Home, Explore, People, public profiles, posts, comments, photos and videos are available to visitors. Signing in is requested when liking, following, commenting, saving or publishing. The dialog keeps the current page mounted, supports registration, and can be dismissed to continue browsing. Personal pages stay protected.
- **Publish photos and videos.** Share up to six photos (7 MB each) or one MP4/WebM video (60 seconds, 30 MB) per post. Preview, remove, and reorder selected photos before publishing. Videos get an automatically generated cover and inline playback controls. Existing single-photo posts remain compatible.
- **Keep your work.** Upload progress covers every file, with a separate video preparation step. Drafts save text and all selected media on the current device, separately for each account and post. Edit text without replacing media, replace the entire media set, or delete your own post.
- **Explore the feed.** Browse paginated All posts and Following feeds, keep your place when returning from a post, or search captions in Explore.
- **Share posts.** Use the device share menu or copy a link to the original site. Shared post links return to the post after login.
- **Keep your favorites.** Like posts and bookmark them in a dedicated Saved view.
- **Make it yours.** Sign up with email and password, then customize your name, bio, and avatar.
- **Discover creators.** Browse the People directory and open creator profiles.

## Tech stack

| Area | Tools |
| --- | --- |
| Frontend | React, TypeScript, Vite, React Router |
| UI and forms | Tailwind CSS, Radix UI, React Hook Form, Zod |
| Data fetching | TanStack Query for caching and pagination |
| Backend | Appwrite Authentication, Databases, and Storage |
| Hosting | Vercel |

## Run locally

You will need **Node.js 24.x**, npm, and an Appwrite project. The repository contains the web client; configure the Appwrite resources separately.

```bash
git clone https://github.com/edwardxcj/zeronet.git
cd zeronet
npm ci
```

### Configure Appwrite

Add `localhost` and your deployment hostname as [Appwrite Web platforms](https://appwrite.io/docs/quick-starts/web). Enable email/password sign-in and configure collections for users, posts, and saves, plus a storage bucket for photos and avatars. Match the fields and relationships in the [Appwrite API module](src/lib/appwrite/api.ts). For caption search, add a [full-text index](https://appwrite.io/docs/products/databases/tablesdb/queries#search) on the posts collection's `caption` field.

Create `.env.local` at the repository root and fill in your Appwrite endpoint and resource IDs:

```dotenv
VITE_APPWRITE_URL=https://YOUR_REGION.cloud.appwrite.io/v1
VITE_APPWRITE_PROJECT_ID=your-project-id
VITE_APPWRITE_DATABASE_ID=your-database-id
VITE_APPWRITE_STORAGE_ID=your-bucket-id
VITE_APPWRITE_USER_COLLECTION_ID=your-users-collection-id
VITE_APPWRITE_POST_COLLECTION_ID=your-posts-collection-id
VITE_APPWRITE_SAVES_COLLECTION_ID=your-saves-collection-id
```

### Start the app

```bash
npm run dev
```

Open the local URL printed by Vite. To deploy your own instance on Vercel, configure the same environment variables for the deployment.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Vite development server |
| `npm run build` | Type-check and build the site into `dist/` |
| `npm run preview` | Preview the production build locally |
| `npm test` | Run the regression tests |

<details>
<summary>Implementation notes</summary>

- Images are served from Appwrite Storage using original file URLs. The client converts older preview links when reading existing posts and avatars.
- For media posts, add an optional `media` VARCHAR/string field with size 6,000 to the posts collection. It stores an ordered JSON media list; legacy `imageId`/`imageUrl` fields remain the cover. Configure the existing storage bucket for at least 30,000,000 bytes and allow `jpg`, `jpeg`, `png`, `gif`, `webp`, `mp4`, and `webm` while preserving any other existing extensions. Video playback depends on the device's codec support; this version creates covers in the browser and does not transcode videos. Explore and profile grids load covers rather than video streams.
- Profiles show follower and following totals from persisted follow records. The follow button is available on profiles and user cards.
- To enable follows and visitor browsing on your own Appwrite project, create a private table named `Follows` with ID `follows`, no client permissions, and indexed `followerId` and `followingId` columns (both VARCHAR, length 36). Deploy all files in `functions/follows` as the Node.js function `zeronet-follows`, with entrypoint `src/main.js`, execution available to `any`, and the legacy `documents.read` and `documents.write` scopes used by its Appwrite database API. Public actions are an explicit read-only allowlist; mutations and personal data require a verified account JWT. Set `FOLLOWS_DATABASE_ID`, `FOLLOWS_USERS_COLLECTION_ID` and `SOCIAL_POSTS_COLLECTION_ID` in the function environment.
- Allow public reads of posts and media while restricting their create/update/delete permissions to signed-in users. Require sign-in for raw users and saves collection access. Keep follows, comments and notifications tables private; the function returns only safe public fields for visitor browsing and verifies post read permissions before aggregating data. Public profile responses never include email, account IDs, saved posts or notification data. Cache entries containing personal data are isolated by viewer and cleared on login/logout; public feed data can remain visible.

</details>

### Live portfolio preview

The portfolio frames `/?preview=portfolio`. The frame renders the same Home components in guest mode, starts public requests alongside the JavaScript bundle and skips account discovery. Opening the site directly keeps normal authentication and pagination. Feed images, grid covers and avatars use cached public thumbnails with original-file fallback; post details and animated GIFs retain original media. Secondary pages and sign-in forms load on demand, and mobile views skip the hidden creator sidebar.

The Vercel function serves up to two public posts and three creators. The browser caches successful responses for 10 seconds and the CDN for 20 seconds, with up to 20 seconds of stale content during revalidation. The visible preview refreshes its feed every minute. Image optimization is scoped to the configured public Appwrite bucket. If the cache or optimizer is unavailable, the preview falls back to the public reader or original image.

### Homepage first visit

The normal homepage starts its public first-page request in the HTML head, alongside the app bundle. Desktop views also start the public creator list; mobile views skip it. `/api/home` returns the full first page and its real pagination cursor, using a public-field whitelist and no forwarded credentials. The CDN caches it for 15 seconds, with up to 15 seconds of stale content during revalidation.

Publishing, editing, deleting, liking and profile updates bypass that cache for 40 seconds, including after a refresh. Older in-flight results cannot overwrite a newer write. A slow cache is raced against the existing anonymous reader after 600 ms; pagination, search, profiles, Following and private actions keep their existing paths. Login and notification data never enter the shared cache.
