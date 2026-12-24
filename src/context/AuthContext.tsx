/* eslint-disable react-refresh/only-export-components -- This context intentionally exports its provider, initial value and hook together. */
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

import { portfolioPreview } from "@/lib/portfolio";
import { IUser } from "@/types";
import { getCurrentIdentityProfile } from "@/lib/appwrite/api";
import { account } from "@/lib/appwrite/config";
import { MissingProfileError, ProfileReadError, SessionUnavailableError } from "@/lib/authErrors";

export const INITIAL_USER = { id: "", name: "", username: "", email: "", imageUrl: "", bio: "" };
const INITIAL_STATE = {
  user: INITIAL_USER, isLoading: true, isAuthenticated: false,
  setUser: () => {}, setIsAuthenticated: () => {},
  checkAuthUser: async () => false as boolean,
  signOut: async () => {},
};

type IContextType = {
  user: IUser;
  isLoading: boolean;
  setUser: React.Dispatch<React.SetStateAction<IUser>>;
  isAuthenticated: boolean;
  setIsAuthenticated: React.Dispatch<React.SetStateAction<boolean>>;
  checkAuthUser: (options?: { requireProfile?: boolean }) => Promise<boolean>;
  signOut: () => Promise<void>;
};
const AuthContext = createContext<IContextType>(INITIAL_STATE);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const authRequest = useRef(0);
  const viewerId = useRef<string | null>();
  const viewerAccountId = useRef<string | null>();
  const signingOut = useRef<Promise<void> | null>(null);
  const [user, setUser] = useState<IUser>(INITIAL_USER);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(!portfolioPreview);

  const checkAuthUser = useCallback(async (options: { requireProfile?: boolean } = {}) => {
    if (signingOut.current) return false;
    const request = ++authRequest.current;
    // isLoading covers initial session discovery. A modal login must not replace
    // the already visible public page with a loading screen.
    try {
      const current = await getCurrentIdentityProfile(options);
      if (request !== authRequest.current) return false;
      const nextId = current?.$id ?? null;
      const nextAccountId = typeof current?.accountId === "string" ? current.accountId : null;
      if (nextId !== viewerId.current || nextAccountId !== viewerAccountId.current) {
        await queryClient.cancelQueries({ predicate: (query) => query.meta?.public !== true });
        if (request !== authRequest.current) return false;
        queryClient.removeQueries({ predicate: (query) => query.meta?.public !== true });
        queryClient.getMutationCache().clear();
        viewerId.current = nextId;
        viewerAccountId.current = nextAccountId;
      }
      if (current) {
        setUser({ id: current.$id, name: current.name, username: current.username,
          email: current.email, imageUrl: current.imageUrl, bio: current.bio });
        setIsAuthenticated(true);
        return true;
      }
      setUser(INITIAL_USER);
      setIsAuthenticated(false);
      return false;
    } catch (error) {
      if (request !== authRequest.current) return false;
      const invalidSession = error instanceof MissingProfileError || error instanceof SessionUnavailableError ||
        !!(error && typeof error === "object" && "code" in error && [401, 403].includes(Number(error.code)));
      const changedAccount = error instanceof ProfileReadError && !!error.accountId &&
        !!viewerAccountId.current && error.accountId !== viewerAccountId.current;
      if (invalidSession || changedAccount) {
        if (viewerId.current !== null) {
          await queryClient.cancelQueries({ predicate: (query) => query.meta?.public !== true });
          if (request !== authRequest.current) return false;
          queryClient.removeQueries({ predicate: (query) => query.meta?.public !== true });
          queryClient.getMutationCache().clear();
          viewerId.current = null;
          viewerAccountId.current = null;
        }
        setUser(INITIAL_USER);
        setIsAuthenticated(false);
      }
      // Manual login must distinguish a missing profile from a session or read
      // failure. Initial guest discovery remains a quiet, non-redirecting check.
      if (options.requireProfile) throw error;
      return false;
    } finally {
      if (request === authRequest.current) setIsLoading(false);
    }
  }, [queryClient]);

  const signOut = useCallback(() => {
    if (signingOut.current) return signingOut.current;
    ++authRequest.current;
    const operation = (async () => {
      try {
        await account.deleteSession("current");
      } catch (error) {
        // An expired session is already signed out; other failures remain errors.
        if (!(error && typeof error === "object" && "code" in error && error.code === 401)) throw error;
      }
      ++authRequest.current;
      await queryClient.cancelQueries({ predicate: (query) => query.meta?.public !== true });
      queryClient.removeQueries({ predicate: (query) => query.meta?.public !== true });
      queryClient.getMutationCache().clear();
      viewerId.current = null;
      viewerAccountId.current = null;
      setUser(INITIAL_USER);
      setIsAuthenticated(false);
      setIsLoading(false);
      navigate("/", { replace: true });
    })();
    signingOut.current = operation;
    void operation.finally(() => { signingOut.current = null; }).catch(() => {});
    return operation;
  }, [navigate, queryClient]);

  useEffect(() => {
    if (portfolioPreview) return;
    void checkAuthUser();
    return () => { ++authRequest.current; };
  }, [checkAuthUser]);
  return (
    <AuthContext.Provider value={{ user, setUser, isLoading, isAuthenticated, setIsAuthenticated, checkAuthUser, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useUserContext = () => useContext(AuthContext);
