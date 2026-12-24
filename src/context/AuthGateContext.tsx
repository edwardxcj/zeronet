/* eslint-disable react-refresh/only-export-components -- Consumers import the gate hook alongside its provider. */
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { X } from "lucide-react";

import { useUserContext } from "./AuthContext";
import { safeReturnTo } from "@/lib/postLoginDestination";
import "@/_auth/auth.css";

const SigninForm = lazy(() => import("@/_auth/forms/SigninForm"));
const SignupForm = lazy(() => import("@/_auth/forms/SignupForm"));

function AuthFormFocus({ children }: { children: ReactNode }) {
  const container = useRef<HTMLDivElement>(null);
  // This boundary commits only after the lazy form has loaded. Focusing when
  // the dialog opens can run before its first input exists on a cold visit.
  useEffect(() => {
    container.current?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
  }, []);
  return <div ref={container}>{children}</div>;
}

export type AuthGateOptions = {
  intent?: string;
  redirectTo?: string;
  mode?: "sign-in" | "sign-up";
};
type AuthRequest = {
  id: number;
  intent?: string;
  redirectTo?: string;
  returnTo: string;
  locationKey: string;
  mode: "sign-in" | "sign-up";
};
const AuthGateContext = createContext<{ requestAuth: (options?: AuthGateOptions) => boolean }>({ requestAuth: () => false });

function authIntent(intent: string | undefined) {
  const text = intent?.trim();
  if (!text) return undefined;
  if (/^(?:log in|sign in|sign up)\b/i.test(text)) return text;
  return `Log in to ${text.charAt(0).toLowerCase()}${text.slice(1).replace(/[.!?]+$/, "")}.`;
}

function AuthDialog({ request, onClose, onSuccess }: {
  request: AuthRequest;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState(request.mode);
  const [completeProfile, setCompleteProfile] = useState(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (dialog.current) dialog.current.scrollTop = 0;
    const element = dialog.current;
    if (!element) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    element.showModal();
    return () => {
      element.close();
      document.documentElement.style.overflow = previousOverflow;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (dialog.current) dialog.current.scrollTop = 0;
  }, [mode, completeProfile]);

  const switchMode = (next: "sign-in" | "sign-up", complete = false) => {
    setMode(next);
    setCompleteProfile(complete);
  };
  return createPortal(
    <dialog
      ref={dialog}
      aria-labelledby="auth-title"
      aria-describedby={request.intent ? "auth-gate-intent" : undefined}
      onCancel={(event) => { event.preventDefault(); closeRef.current(); }}
      onClose={(event) => { if (!event.currentTarget.open) closeRef.current(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className="m-auto max-h-[calc(100dvh-32px)] w-[calc(100%-32px)] max-w-lg overflow-y-auto rounded-2xl border border-[#b1c9ff36] bg-[#0c1424] p-0 text-light-1 shadow-2xl backdrop:bg-black/75"
    >
      <div className="relative px-6 pb-7 pt-7 sm:px-9">
        <button type="button" aria-label="Close login dialog" onClick={onClose}
          className="absolute right-3 top-3 rounded-lg p-2 text-light-3 hover:bg-dark-4 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500">
          <X aria-hidden="true" size={22} />
        </button>
        <img src="/assets/images/zeronet-logo.svg" alt="ZeroNet" width={144} height={33} className="mb-6" />
        {request.intent && <p id="auth-gate-intent" className="mb-3 text-sm text-light-3">{request.intent}</p>}
        <Suspense fallback={<p id="auth-title" role="status" className="py-10 text-center text-light-3">Loading sign in…</p>}>
          <AuthFormFocus key={`${mode}-${completeProfile}`}>
            {mode === "sign-in"
              ? <SigninForm onSuccess={onSuccess} onSwitch={switchMode} returnTo={request.returnTo} />
              : <SignupForm onSuccess={onSuccess} onSwitch={switchMode} returnTo={request.returnTo} completeProfile={completeProfile} />}
          </AuthFormFocus>
        </Suspense>
        <button type="button" onClick={onClose} className="mt-5 w-full py-2 text-center text-sm text-light-3 underline-offset-4 hover:text-white hover:underline">
          Continue browsing
        </button>
      </div>
    </dialog>, document.body
  );
}

export function AuthGateProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useUserContext();
  const location = useLocation();
  const navigate = useNavigate();
  const latest = useRef({ isAuthenticated, location });
  latest.current = { isAuthenticated, location };
  const active = useRef<AuthRequest | null>(null);
  const sequence = useRef(0);
  const [request, setRequest] = useState<AuthRequest | null>(null);

  const close = useCallback(() => { active.current = null; setRequest(null); }, []);
  const requestAuth = useCallback((options: AuthGateOptions = {}) => {
    if (latest.current.isAuthenticated) return true;
    const current = latest.current.location;
    const redirectTo = safeReturnTo(options.redirectTo);
    const next: AuthRequest = {
      id: ++sequence.current,
      intent: authIntent(options.intent),
      redirectTo,
      returnTo: redirectTo ?? safeReturnTo(current.pathname + current.search + current.hash) ?? "/",
      locationKey: current.key,
      mode: options.mode ?? "sign-in",
    };
    active.current = next;
    setRequest(next);
    return false;
  }, []);

  const complete = useCallback((id: number) => {
    const current = active.current;
    if (!current || current.id !== id) return;
    close();
    if (current.redirectTo) navigate(current.redirectTo, { replace: true });
  }, [close, navigate]);

  useEffect(() => {
    if (request && request.locationKey !== location.key) close();
  }, [request, location.key, close]);
  useEffect(() => {
    if (isAuthenticated && request) complete(request.id);
  }, [isAuthenticated, request, complete]);
  const value = useMemo(() => ({ requestAuth }), [requestAuth]);
  return (
    <AuthGateContext.Provider value={value}>
      {children}
      {request && <AuthDialog key={request.id} request={request} onClose={close} onSuccess={() => complete(request.id)} />}
    </AuthGateContext.Provider>
  );
}

export const useAuthGate = () => useContext(AuthGateContext);
