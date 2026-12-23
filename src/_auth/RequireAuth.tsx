import { useEffect } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";

import { useUserContext } from "@/context/AuthContext";
import { useAuthGate } from "@/context/AuthGateContext";
import { Button } from "@/components/ui/button";
import Loader from "@/components/shared/Loader";

export default function RequireAuth() {
  const { isAuthenticated, isLoading } = useUserContext();
  const { requestAuth } = useAuthGate();
  const { pathname, search, hash } = useLocation();
  const destination = pathname + search + hash;
  useEffect(() => {
    if (!isLoading && !isAuthenticated) requestAuth({ intent: "Log in to continue to this page.", redirectTo: destination });
  }, [isLoading, isAuthenticated, requestAuth, destination]);
  if (isLoading) return <div className="flex-center w-full py-12"><Loader /></div>;
  if (isAuthenticated) return <Outlet />;
  return (
    <div className="common-container text-center">
      <h1 className="h3-bold">Log in to continue</h1>
      <p className="text-light-3">Your account is needed for this page.</p>
      <Button onClick={() => requestAuth({ intent: "Log in to continue to this page.", redirectTo: destination })}>Log in</Button>
      <Link to="/" className="text-primary-500 hover:underline">Browse public posts</Link>
    </div>
  );
}
