import { Link, NavLink, useLocation } from "react-router-dom";
import { useState } from "react";

import { INavLink } from "@/types";
import { sidebarLinks } from "@/constants";
import { Button } from "@/components/ui/button";
import { useUserContext } from "@/context/AuthContext";
import { useAuthGate } from "@/context/AuthGateContext";
import { useToast } from "@/components/ui/use-toast";
import NotificationLink from "./NotificationLink";
import { appwriteMediaCrossOrigin } from "@/lib/publicMedia";

const LeftSidebar = () => {
  const { pathname } = useLocation();
  const { user, isAuthenticated, signOut } = useUserContext();
  const { requestAuth } = useAuthGate();
  const { toast } = useToast();
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async (
    e: React.MouseEvent<HTMLButtonElement, MouseEvent>
  ) => {
    e.preventDefault();
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
    } catch {
      toast({ title: "Couldn’t sign out. Try again.", variant: "destructive" });
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <nav className="leftsidebar gap-6 overflow-y-auto">
      <div className="flex flex-col gap-8">
        <Link to="/" className="flex gap-3 items-center" aria-label="ZeroNet home">
          <img
            src="/assets/images/zeronet-logo.svg"
            alt=""
            width={160}
            height={36}
          />
        </Link>

        {isAuthenticated && user.id ? (
        <Link to={`/profile/${user.id}`} className="flex min-w-0 gap-3 items-center">
          <img
            crossOrigin={appwriteMediaCrossOrigin(user.imageUrl)}
            src={user.imageUrl || "/assets/icons/profile-placeholder.svg"}
            alt="profile"
            className="h-14 w-14 shrink-0 rounded-full object-cover"
          />
          <div className="flex min-w-0 flex-col">
            <p className="body-bold break-words">{user.name}</p>
            <p className="small-regular break-words text-light-3">@{user.username}</p>
          </div>
        </Link>
        ) : (
          <div className="flex max-w-[222px] flex-col gap-3 rounded-2xl border border-dark-4 bg-dark-1 p-4">
            <p className="base-semibold text-light-1">Welcome to ZeroNet</p>
            <p className="small-regular text-light-3">Discover posts and creators. Join in when you’re ready.</p>
            <Button type="button" className="shad-button_primary w-full" onClick={() => requestAuth()}>
              Sign in
            </Button>
            <Button type="button" variant="outline" className="w-full text-light-1" onClick={() => requestAuth({ mode: "sign-up" })}>
              Sign up
            </Button>
          </div>
        )}

        <ul className="flex flex-col gap-3">
          {sidebarLinks.map((link: INavLink) => {
            const isActive = pathname === link.route;

            return (
              <li
                key={link.label}
                className={`leftsidebar-link group ${
                  isActive && "bg-primary-500"
                }`}
              >
                <NavLink
                  to={link.route}
                  className="flex gap-4 items-center p-4"
                  onClick={(event) => {
                    if ((link.route === "/saved" || link.route === "/create-post") &&
                      !requestAuth({
                        intent: link.route === "/saved" ? "view your saved posts" : "create a post",
                        redirectTo: link.route,
                      })) event.preventDefault();
                  }}
                >
                  <img
                    src={link.imgURL}
                    alt={link.label}
                    className={`group-hover:invert-white ${
                      isActive && "invert-white"
                    }`}
                  />
                  {link.label}
                </NavLink>
              </li>
            );
          })}
          <li className="base-medium">
            <NotificationLink />
          </li>
        </ul>
      </div>

      {isAuthenticated && <Button
        type="button"
        variant="ghost"
        className="shad-button_ghost"
        disabled={signingOut}
        aria-busy={signingOut}
        onClick={(e) => handleSignOut(e)}
      >
        <img src="/assets/icons/logout.svg" alt="logout" />
        <p className="small-medium lg:base-medium">{signingOut ? "Signing out…" : "Logout"}</p>
      </Button>}
    </nav>
  );
};

export default LeftSidebar;
