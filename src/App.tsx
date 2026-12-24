import { lazy, Suspense } from "react";
import { Routes, Route } from "react-router-dom";

import Home from "@/_root/pages/Home";
import Loader from "@/components/shared/Loader";
import AuthLayout from "./_auth/AuthLayout";
import RootLayout from "./_root/RootLayout";
import { Toaster } from "@/components/ui/toaster";
import { AuthGateProvider } from "@/context/AuthGateContext";
import RequireAuth from "@/_auth/RequireAuth";

import "./globals.css";

// Keep creation, editing and secondary pages out of the initial feed bundle.
const Explore = lazy(() => import("@/_root/pages/Explore"));
const AllUsers = lazy(() => import("@/_root/pages/AllUsers"));
const PostDetails = lazy(() => import("@/_root/pages/PostDetails"));
const Profile = lazy(() => import("@/_root/pages/Profile"));
const Saved = lazy(() => import("@/_root/pages/Saved"));
const Notifications = lazy(() => import("@/_root/pages/Notifications"));
const CreatePost = lazy(() => import("@/_root/pages/CreatePost"));
const EditPost = lazy(() => import("@/_root/pages/EditPost"));
const UpdateProfile = lazy(() => import("@/_root/pages/UpdateProfile"));
const SigninForm = lazy(() => import("@/_auth/forms/SigninForm"));
const SignupForm = lazy(() => import("@/_auth/forms/SignupForm"));
const ForgotPasswordForm = lazy(() => import("@/_auth/forms/ForgotPasswordForm"));
const ResetPasswordForm = lazy(() => import("@/_auth/forms/ResetPasswordForm"));

const App = () => {
  return (
    <AuthGateProvider>
    <main className="flex h-screen">
      <Suspense fallback={<Loader />}>
        <Routes>
          {/* public routes */}
          <Route element={<AuthLayout />}>
            <Route path="/sign-in" element={<SigninForm />} />
            <Route path="/sign-up" element={<SignupForm />} />
            <Route path="/forgot-password" element={<ForgotPasswordForm />} />
            <Route path="/reset-password" element={<ResetPasswordForm />} />
          </Route>

          {/* Public browsing with authentication only for personal routes. */}
          <Route element={<RootLayout />}>
            <Route index element={<Home />} />
            <Route path="/explore" element={<Explore />} />
            <Route path="/all-users" element={<AllUsers />} />
            <Route path="/posts/:id" element={<PostDetails />} />
            <Route path="/profile/:id/*" element={<Profile />} />
            <Route element={<RequireAuth />}>
              <Route path="/saved" element={<Saved />} />
              <Route path="/notifications" element={<Notifications />} />
              <Route path="/create-post" element={<CreatePost />} />
              <Route path="/update-post/:id" element={<EditPost />} />
              <Route path="/update-profile/:id" element={<UpdateProfile />} />
            </Route>
          </Route>
        </Routes>
      </Suspense>

      <Toaster />
    </main>
    </AuthGateProvider>
  );
};

export default App;
