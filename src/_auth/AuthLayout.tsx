import { Link, Outlet, useLocation } from "react-router-dom";
import { postLoginDestination, publicBrowseDestination } from "@/lib/postLoginDestination";

import "./auth.css";

const AuthLayout = () => {
  const { state, search } = useLocation();
  const browse = publicBrowseDestination(postLoginDestination(state, search));
  return (
  <div className="auth-shell">
    <div className="auth-scene" aria-hidden="true" />
    <div className="auth-scroll">
      <div className="auth-content">
        <section className="auth-panel" aria-labelledby="auth-title">
          <img
            className="auth-logo"
            src="/assets/images/zeronet-logo.svg"
            alt="ZeroNet"
            width={160}
            height={36}
          />
          <Outlet />
          <Link to={browse} className="mt-5 block py-2 text-center text-sm text-light-3 hover:text-white hover:underline">Continue browsing</Link>
        </section>
      </div>
    </div>
  </div>
  );
};

export default AuthLayout;
