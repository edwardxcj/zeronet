import { useState } from "react";
import { Link } from "react-router-dom";

import { Button } from "../ui/button";
import { useUserContext } from "@/context/AuthContext";
import { useAuthGate } from "@/context/AuthGateContext";
import { useToast } from "../ui/use-toast";
import NotificationLink from "./NotificationLink";
import { appwriteMediaCrossOrigin } from "@/lib/publicMedia";

const Topbar = () => {
  const { user, isAuthenticated, signOut } = useUserContext();
  const { requestAuth } = useAuthGate();
  const { toast } = useToast();
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async () => {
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
    <section className="topbar">
      <div className="flex-between py-4 px-5">
        <Link to="/" className="flex gap-3 items-center" aria-label="ZeroNet home">
          <img
            src="/assets/images/zeronet-logo.svg"
            alt=""
            width={128}
            height={29}
          />
        </Link>

        {isAuthenticated && user.id ? <div className="flex items-center gap-2">
          <NotificationLink compact />
          <Button
            type="button"
            variant="ghost"
            className="shad-button_ghost"
            disabled={signingOut}
            aria-busy={signingOut}
            aria-label={signingOut ? "Signing out" : "Logout"}
            onClick={handleSignOut}
          >
            <img src="/assets/icons/logout.svg" alt="" />
          </Button>
          <Link to={`/profile/${user.id}`} className="flex-center gap-3">
            <img
              crossOrigin={appwriteMediaCrossOrigin(user.imageUrl)}
              src={user.imageUrl || "/assets/icons/profile-placeholder.svg"}
              alt="profile"
              className="h-8 w-8 rounded-full"
            />
          </Link>
        </div> : (
          <Button type="button" className="shad-button_primary" onClick={() => requestAuth()}>
            Sign in
          </Button>
        )}
      </div>
    </section>
  );
};

export default Topbar;
