import { useState } from "react";
import {
  Route,
  Routes,
  Link,
  Outlet,
  useParams,
  useLocation,
} from "react-router-dom";

import { Button } from "@/components/ui/button";
import LikedPosts from "@/_root/pages/LikedPosts";
import { useUserContext } from "@/context/AuthContext";
import { usePublicProfilePosts } from "@/lib/react-query/publicProfilePosts";
import { useGetProfileHeader } from "@/lib/react-query/queriesAndMutations";
import { useGetFollow } from "@/lib/react-query/follows";
import FollowList from "@/components/shared/FollowList";
import type { ConnectionDirection } from "@/lib/appwrite/follows";
import FollowButton from "@/components/shared/FollowButton";
import Loader from "@/components/shared/Loader";
import GridPostList from "@/components/shared/GridPostList";
import { relationshipDocuments } from "@/lib/appwrite/relationships";
import { completeProfilePosts } from "@/lib/profilePosts";
import FeedImage from "@/components/shared/FeedImage";

interface StabBlockProps {
  value: string | number;
  label: string;
  onClick?: () => void;
}

const StatBlock = ({ value, label, onClick }: StabBlockProps) => {
  const content = (
    <>
      <span className="small-semibold lg:body-bold text-primary-500">{value}</span>
      <span className="small-medium lg:base-medium text-light-2">{label}</span>
    </>
  );
  return onClick ? (
    <button
      type="button"
      className="flex-center gap-2 rounded-md hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500"
      aria-label={`${value} ${label}. View list`}
      onClick={onClick}
    >
      {content}
    </button>
  ) : <div className="flex-center gap-2">{content}</div>;
};

const Profile = () => {
  const { id } = useParams();
  const { user } = useUserContext();
  const { pathname } = useLocation();
  const [connections, setConnections] = useState<ConnectionDirection | null>(null);

  const { data: currentUser, isLoading, refetch } = useGetProfileHeader(id || "");
  const completePosts = completeProfilePosts(currentUser);
  const publicPosts = usePublicProfilePosts(id, !!currentUser && completePosts === undefined);
  const follow = useGetFollow(currentUser?.$id, true);

  if (isLoading)
    return (
      <div className="flex-center w-full h-full">
        <Loader />
      </div>
    );

  if (!currentUser) {
    return (
      <div className="flex-center flex-col w-full h-full gap-4 px-5 text-center">
        <p role="alert">Couldn’t load this profile.</p>
        {id && <Button onClick={() => void refetch()}>Try again</Button>}
        <Link to="/" className="text-primary-500">Back to Home</Link>
      </div>
    );
  }

  const posts = completePosts ?? publicPosts.data?.pages.flatMap((page) => page.documents) ?? relationshipDocuments(currentUser.posts);
  const postCount = currentUser.postCount ?? publicPosts.data?.pages[0]?.total ?? "—";
  const counts = follow.data?.counts;

  return (
    <div className="profile-container">
      <div className="profile-inner_container">
        <div className="flex xl:flex-row flex-col max-xl:items-center flex-1 gap-7">
          <FeedImage
            size={640}
            src={
              currentUser.imageUrl || "/assets/icons/profile-placeholder.svg"
            }
            alt="profile"
            className="w-28 h-28 lg:h-36 lg:w-36 rounded-full"
          />
          <div className="flex flex-col flex-1 justify-between md:mt-2">
            <div className="flex flex-col w-full">
              <h1 className="text-center xl:text-left h3-bold md:h1-semibold w-full">
                {currentUser.name}
              </h1>
              <p className="small-regular md:body-medium text-light-3 text-center xl:text-left">
                @{currentUser.username}
              </p>
            </div>

            <div className="flex gap-8 mt-10 items-center justify-center xl:justify-start flex-wrap z-20">
              <StatBlock value={postCount} label="Posts" />
              <StatBlock value={counts?.followers ?? "—"} label="Followers" onClick={() => setConnections("followers")} />
              <StatBlock value={counts?.following ?? "—"} label="Following" onClick={() => setConnections("following")} />
            </div>
            {follow.isError && !counts && currentUser.$id === user.id && (
              <Button
                type="button"
                variant="ghost"
                className="self-center xl:self-start mt-2 text-light-3"
                disabled={follow.isFetching}
                onClick={() => void follow.refetch()}
              >
                Retry loading follow counts
              </Button>
            )}

            <p className="small-medium md:base-medium text-center xl:text-left mt-7 max-w-screen-sm">
              {currentUser.bio}
            </p>
          </div>

          <div className="flex justify-center gap-4">
            <div className={`${user.id !== currentUser.$id && "hidden"}`}>
              <Link
                to={`/update-profile/${currentUser.$id}`}
                className={`h-12 bg-dark-4 px-5 text-light-1 flex-center gap-2 rounded-lg ${
                  user.id !== currentUser.$id && "hidden"
                }`}
              >
                <img
                  src={"/assets/icons/edit.svg"}
                  alt="edit"
                  width={20}
                  height={20}
                />
                <p className="flex whitespace-nowrap small-medium">
                  Edit Profile
                </p>
              </Link>
            </div>
            <FollowButton targetId={currentUser.$id} status={follow} className="px-8" />
          </div>
        </div>
      </div>

      {currentUser.$id === user.id && (
        <div className="flex max-w-5xl w-full">
          <Link
            to={`/profile/${id}`}
            className={`profile-tab rounded-l-lg ${
              pathname === `/profile/${id}` && "!bg-dark-3"
            }`}
          >
            <img
              src={"/assets/icons/posts.svg"}
              alt="posts"
              width={20}
              height={20}
            />
            Posts
          </Link>
          <Link
            to={`/profile/${id}/liked-posts`}
            className={`profile-tab rounded-r-lg ${
              pathname === `/profile/${id}/liked-posts` && "!bg-dark-3"
            }`}
          >
            <img
              src={"/assets/icons/like.svg"}
              alt="like"
              width={20}
              height={20}
            />
            Liked Posts
          </Link>
        </div>
      )}

      <Routes>
        <Route
          index
          element={
            posts.length > 0 ? (
              <div className="flex w-full flex-col items-center gap-6">
                <GridPostList posts={posts} showUser={false} />
                {completePosts === undefined && publicPosts.hasNextPage && <Button type="button" className="shad-button_dark_4" disabled={publicPosts.isFetchingNextPage} onClick={() => void publicPosts.fetchNextPage()}>{publicPosts.isFetchingNextPage ? "Loading…" : "Load more posts"}</Button>}
                {completePosts === undefined && publicPosts.isError && <Button type="button" variant="ghost" onClick={() => void publicPosts.refetch()}>Try loading posts again</Button>}
              </div>
            ) : completePosts === undefined && publicPosts.isPending ? (
              <Loader />
            ) : completePosts === undefined && publicPosts.isError ? (
              <Button type="button" className="shad-button_dark_4" onClick={() => void publicPosts.refetch()}>Try loading posts again</Button>
            ) : (
              <p className="text-light-4">No posts yet</p>
            )
          }
        />
        {currentUser.$id === user.id && (
          <Route path="/liked-posts" element={<LikedPosts />} />
        )}
      </Routes>
      <Outlet />
      {connections && (
        <FollowList
          key={`${currentUser.$id}:${connections}`}
          targetId={currentUser.$id}
          direction={connections}
          onClose={() => setConnections(null)}
        />
      )}
    </div>
  );
};

export default Profile;
