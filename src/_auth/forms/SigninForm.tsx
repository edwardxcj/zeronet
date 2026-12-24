import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, useLocation, useNavigate } from "react-router-dom";

import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import Loader from "@/components/shared/Loader";

import { SigninValidation } from "@/lib/validation";
import { useSignInAccount } from "@/lib/react-query/queriesAndMutations";
import { useUserContext } from "@/context/AuthContext";
import { authErrorMessage, MissingProfileError } from "@/lib/authErrors";
import { authPageUrl, postLoginDestination, safeReturnTo } from "@/lib/postLoginDestination";

type SigninFormProps = {
  onSuccess?: () => void;
  onSwitch?: (mode: "sign-in" | "sign-up", complete?: boolean) => void;
  returnTo?: string;
};

const SigninForm = ({ onSuccess, onSwitch, returnTo }: SigninFormProps) => {
  const navigate = useNavigate();
  const { state, search } = useLocation();
  const destination = safeReturnTo(returnTo) ?? postLoginDestination(state, search);
  const { checkAuthUser } = useUserContext();
  const [submitError, setSubmitError] = useState("");
  const [needsProfile, setNeedsProfile] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  // Query
  const { mutateAsync: signInAccount } = useSignInAccount();

  const form = useForm<z.infer<typeof SigninValidation>>({
    resolver: zodResolver(SigninValidation),
    defaultValues: {
      email: "",
      password: "",
    },
  });

  const handleSignin = async (user: z.infer<typeof SigninValidation>) => {
    setSubmitError("");
    setNeedsProfile(false);
    try {
      await signInAccount(user);
      const authenticated = await checkAuthUser({ requireProfile: true });
      if (!mounted.current) return;
      if (authenticated) {
        if (onSuccess) onSuccess();
        else navigate(destination, { replace: true });
        return;
      }
      setSubmitError("Your login could not be confirmed. Please try again.");
    } catch (error) {
      if (mounted.current) {
        setNeedsProfile(error instanceof MissingProfileError);
        setSubmitError(authErrorMessage(error, "signin"));
      }
    }
  };

  return (
    <Form {...form}>
      <h1 className="auth-title" id="auth-title">Welcome back</h1>
      <p className="auth-intro">Log in to see what’s new on ZeroNet.</p>
      <form
        onSubmit={form.handleSubmit(handleSignin)}
        className="auth-form"
        noValidate
      >
        <FormField
          control={form.control}
          name="email"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="auth-label">Email</FormLabel>
              <FormControl>
                <Input
                  type="email"
                  autoComplete="email"
                  className="auth-input"
                  {...field}
                />
              </FormControl>
              <FormMessage className="auth-error" />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="password"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="auth-label">Password</FormLabel>
              <FormControl>
                <Input
                  type="password"
                  autoComplete="current-password"
                  className="auth-input"
                  {...field}
                />
              </FormControl>
              <FormMessage className="auth-error" />
            </FormItem>
          )}
        />

        <Link
          to={authPageUrl("/forgot-password", destination)}
          state={{ from: destination }}
          className="text-sm text-[#c2b9ff] underline-offset-4 hover:underline"
        >
          Forgot password?
        </Link>
        {submitError && (
          <p role="alert" className="auth-error text-sm">
            {submitError}{" "}
            {needsProfile && (
              onSwitch ? (
                <button type="button" onClick={() => onSwitch("sign-up", true)} className="underline">Finish your profile</button>
              ) : (
                <Link to={`${authPageUrl("/sign-up", destination)}&complete=1`} state={{ from: destination }} className="underline">Finish your profile</Link>
              )
            )}
          </p>
        )}
        <Button
          type="submit"
          className="auth-submit"
          disabled={form.formState.isSubmitting}
        >
          {form.formState.isSubmitting ? (
            <div className="flex-center gap-2">
              <Loader /> Loading...
            </div>
          ) : (
            "Log in"
          )}
        </Button>
      </form>

      <p className="auth-footer">
        Don&apos;t have an account?{" "}
        {onSwitch ? (
          <button type="button" className="font-semibold text-[#c2b9ff] hover:underline" disabled={form.formState.isSubmitting} onClick={() => onSwitch("sign-up")}>Sign up</button>
        ) : <Link to={authPageUrl("/sign-up", destination)} state={{ from: destination }}>Sign up</Link>}
      </p>
    </Form>
  );
};

export default SigninForm;
