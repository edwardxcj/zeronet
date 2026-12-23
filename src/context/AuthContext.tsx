/* eslint-disable react-refresh/only-export-components -- This context intentionally exports its provider, initial value and hook together. */
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

import { IUser } from "@/types";
import { getCurrentUser } from "@/lib/appwrite/api";
import { account } from "@/lib/appwrite/config";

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
  checkAuthUser: () => Promise<boolean>;
  signOut: () => Promise<void>;
};
const AuthContext = createContext<IContextType>(INITIAL_STATE);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const authRequest = useRef(0);
  const viewerId = useRef<string | null>();
  const signingOut = useRef<Promise<void> | null>(null);
  const [user, setUser] = useState<IUser>(INITIAL_USER);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const checkAuthUser = useCallback(async () => {
    if (signingOut.current) return false;
    const request = ++authRequest.current;
    // isLoading covers initial session discovery. A modal login must not replace
    // the already visible public page with a loading screen.
    try {
      const current = await getCurrentUser();
      if (request !== authRequest.current) return false;
      const nextId = current?.$id ?? null;
      if (nextId !== viewerId.current) {
        await queryClient.cancelQueries({ predicate: (query) => query.meta?.public !== true });
        if (request !== authRequest.current) return false;
        queryClient.removeQueries({ predicate: (query) => query.meta?.public !== true });
        queryClient.getMutationCache().clear();
        viewerId.current = nextId;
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
    } catch {
      if (request === authRequest.current) {
        if (viewerId.current !== null) {
          await queryClient.cancelQueries({ predicate: (query) => query.meta?.public !== true });
          if (request !== authRequest.current) return false;
          queryClient.removeQueries({ predicate: (query) => query.meta?.public !== true });
          queryClient.getMutationCache().clear();
          viewerId.current = null;
        }
        setUser(INITIAL_USER);
        setIsAuthenticated(false);
      }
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
