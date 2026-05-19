"use client";

import Image from "next/image";
import { GoogleLogin, type CredentialResponse } from "@react-oauth/google";
import { FormEvent, useEffect, useState } from "react";
import { useAuth } from "@/app/components/auth-provider";
import { apiRequest } from "@/app/lib/api-client";

type AuthMode = "signin" | "signup";

interface AuthDialogProps {
  isOpen: boolean;
  mode: AuthMode;
  onModeChange: (mode: AuthMode) => void;
  onClose: () => void;
}

export function AuthDialog({ isOpen, mode, onModeChange, onClose }: AuthDialogProps) {
  const {
    signIn,
    verifyLoginOtp,
    resendLoginOtp,
    signInWithGoogle,
    signUp,
    isBusy,
    error,
    clearError,
  } = useAuth();

  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpChallenge, setOtpChallenge] = useState<{
    challengeId: string;
    email: string;
    expiresInSeconds: number;
  } | null>(null);
  const [otpSecondsLeft, setOtpSecondsLeft] = useState(0);
  const [otpMessage, setOtpMessage] = useState<string | null>(null);
  const [isForgotMode, setIsForgotMode] = useState(false);
  const [forgotMessage, setForgotMessage] = useState<string | null>(null);
  const [forgotError, setForgotError] = useState<string | null>(null);
  const [isForgotBusy, setIsForgotBusy] = useState(false);
  const isGoogleConfigured = Boolean(process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID);
  const isOtpMode = Boolean(otpChallenge);

  useEffect(() => {
    if (isOpen) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setEmail("");
      setUsername("");
      setPassword("");
      setOtpCode("");
      setOtpChallenge(null);
      setOtpSecondsLeft(0);
      setOtpMessage(null);
      setIsForgotMode(false);
      setForgotMessage(null);
      setForgotError(null);
      clearError();
    }, 0);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [clearError, isOpen]);

  useEffect(() => {
    if (!isOpen || mode !== "signup") {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setEmail("");
      setUsername("");
      setPassword("");
      setOtpCode("");
      setOtpChallenge(null);
      setOtpSecondsLeft(0);
      setOtpMessage(null);
      setIsForgotMode(false);
      setForgotMessage(null);
      setForgotError(null);
      clearError();
    }, 0);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [clearError, isOpen, mode]);

  useEffect(() => {
    if (!otpChallenge) {
      return;
    }

    const intervalId = window.setInterval(() => {
      setOtpSecondsLeft((seconds) => Math.max(0, seconds - 1));
    }, 1000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [otpChallenge]);

  if (!isOpen) {
    return null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearError();
    setOtpMessage(null);

    try {
      if (mode === "signin") {
        const result = await signIn({ email, password });
        if (result.status === "otp_required") {
          setOtpChallenge({
            challengeId: result.challengeId,
            email: result.email,
            expiresInSeconds: result.expiresInSeconds,
          });
          setOtpSecondsLeft(result.expiresInSeconds);
          setOtpCode("");
          setOtpMessage(null);
          return;
        }

        onClose();
        return;
      }

      await signUp({ email, username, password });
      onClose();
    } catch {
      // AuthProvider already stores the user-facing error message.
    }
  }

  async function handleOtpSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearError();

    if (!otpChallenge) {
      return;
    }

    try {
      await verifyLoginOtp({
        challengeId: otpChallenge.challengeId,
        code: otpCode,
      });
      onClose();
    } catch {
      // AuthProvider already stores the user-facing error message.
    }
  }

  async function handleResendOtp() {
    clearError();
    setOtpMessage(null);

    if (!otpChallenge) {
      return;
    }

    try {
      const result = await resendLoginOtp(otpChallenge.challengeId);
      setOtpChallenge({
        challengeId: result.challengeId,
        email: result.email,
        expiresInSeconds: result.expiresInSeconds,
      });
      setOtpSecondsLeft(result.expiresInSeconds);
      setOtpCode("");
      setOtpMessage("We sent a new code.");
    } catch {
      // AuthProvider already stores the user-facing error message.
    }
  }

  async function handleForgotSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearError();
    setForgotMessage(null);
    setForgotError(null);
    setIsForgotBusy(true);

    try {
      const response = await apiRequest<{ message: string }>("/auth/password/forgot", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      setForgotMessage(response.message);
    } catch (requestError) {
      setForgotError(
        requestError instanceof Error ? requestError.message : "Unable to send reset email.",
      );
    } finally {
      setIsForgotBusy(false);
    }
  }

  async function handleGoogleSuccess(response: CredentialResponse) {
    clearError();

    if (!response.credential) {
      return;
    }

    try {
      await signInWithGoogle(response.credential);
      onClose();
    } catch {
      // AuthProvider already stores the user-facing error message.
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 px-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-3xl border border-white/50 bg-app-surface p-6 shadow-2xl shadow-black/15">
        <div className="mb-5 flex items-start justify-between gap-4">
          <div className="space-y-3">
            <Image
              src="/Articlex.svg"
              alt="Platform logo"
              width={150}
              height={36}
              priority
              className="h-8 w-auto"
            />
            <h2 className="font-[var(--font-display)] text-3xl text-app-text">
              {isOtpMode
                ? "Check your email"
                : isForgotMode
                ? "Reset your password"
                : mode === "signin"
                  ? "Welcome back"
                  : "Create your account"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-app-border px-3 py-1 text-sm text-app-muted transition hover:border-app-accent hover:text-app-text"
          >
            Close
          </button>
        </div>

        {isOtpMode && otpChallenge ? (
          <form className="space-y-4" onSubmit={(event) => void handleOtpSubmit(event)}>
            <p className="text-sm leading-6 text-app-muted">
              {otpSecondsLeft > 0 ? (
                <>
                  We sent a 6 digit code to {otpChallenge.email}. It expires in{" "}
                  {otpSecondsLeft} seconds.
                </>
              ) : (
                <>
                  The code sent to {otpChallenge.email} has expired. Request a new code
                  to continue.
                </>
              )}
            </p>
            <label className="block space-y-2 text-sm text-app-muted">
              <span>Verification code</span>
              <input
                type="text"
                required
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                value={otpCode}
                onChange={(event) => {
                  setOtpCode(event.target.value.replace(/\D/g, "").slice(0, 6));
                }}
                className="w-full rounded-2xl border border-app-border bg-white/70 px-4 py-3 text-center text-2xl font-semibold tracking-[0.35em] text-app-text outline-none transition focus:border-app-accent"
                placeholder="000000"
              />
            </label>

            {error ? (
              <p className="rounded-xl border border-rose-300 bg-rose-100/70 px-3 py-2 text-sm text-rose-700">
                {error}
              </p>
            ) : null}
            {otpMessage ? (
              <p className="rounded-xl border border-emerald-300 bg-emerald-100/70 px-3 py-2 text-sm text-emerald-800">
                {otpMessage}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={isBusy || otpCode.length !== 6 || otpSecondsLeft === 0}
              className="w-full rounded-2xl bg-app-accent px-4 py-3 font-semibold text-white transition hover:bg-app-accent-strong disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isBusy ? "Verifying..." : "Verify and sign in"}
            </button>
            {otpSecondsLeft === 0 ? (
              <button
                type="button"
                onClick={() => {
                  void handleResendOtp();
                }}
                disabled={isBusy}
                className="w-full rounded-2xl border border-app-accent px-4 py-3 font-semibold text-app-accent transition hover:border-app-accent-strong hover:text-app-accent-strong disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isBusy ? "Sending..." : "Resend code"}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => {
                setOtpChallenge(null);
                setOtpCode("");
                setOtpSecondsLeft(0);
                setOtpMessage(null);
                clearError();
              }}
              className="w-full text-sm font-semibold text-app-accent hover:text-app-accent-strong"
            >
              Back to sign in
            </button>
          </form>
        ) : isForgotMode ? (
          <form className="space-y-4" onSubmit={(event) => void handleForgotSubmit(event)}>
            <p className="text-sm leading-6 text-app-muted">
              Enter your account email and we will send a reset link if the account exists.
            </p>
            <label className="block space-y-2 text-sm text-app-muted">
              <span>Email</span>
              <input
                type="email"
                required
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                }}
                className="w-full rounded-2xl border border-app-border bg-white/70 px-4 py-3 text-app-text outline-none transition focus:border-app-accent"
                placeholder="you@example.com"
              />
            </label>

            {forgotMessage ? (
              <p className="rounded-xl border border-emerald-300 bg-emerald-100/70 px-3 py-2 text-sm text-emerald-800">
                {forgotMessage}
              </p>
            ) : null}
            {forgotError ? (
              <p className="rounded-xl border border-rose-300 bg-rose-100/70 px-3 py-2 text-sm text-rose-700">
                {forgotError}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={isForgotBusy}
              className="w-full rounded-2xl bg-app-accent px-4 py-3 font-semibold text-white transition hover:bg-app-accent-strong disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isForgotBusy ? "Sending..." : "Send reset link"}
            </button>
            <button
              type="button"
              onClick={() => {
                setIsForgotMode(false);
                setForgotMessage(null);
                setForgotError(null);
              }}
              className="w-full text-sm font-semibold text-app-accent hover:text-app-accent-strong"
            >
              Back to sign in
            </button>
          </form>
        ) : isGoogleConfigured ? (
          <>
            <div className="mb-4 overflow-hidden rounded-2xl">
              <GoogleLogin
                onSuccess={(response) => {
                  void handleGoogleSuccess(response);
                }}
                onError={() => {
                  clearError();
                }}
                text={mode === "signin" ? "signin_with" : "signup_with"}
                shape="pill"
                size="large"
                theme="outline"
                width="400"
              />
            </div>

            <div className="mb-4 flex items-center gap-3 text-xs uppercase tracking-wide text-app-muted">
              <span className="h-px flex-1 bg-app-border" />
              or
              <span className="h-px flex-1 bg-app-border" />
            </div>
          </>
        ) : null}

        {isForgotMode || isOtpMode ? null : (
        <form
          key={mode}
          autoComplete={mode === "signup" ? "off" : "on"}
          className="space-y-4"
          onSubmit={(event) => void handleSubmit(event)}
        >
          <label className="block space-y-2 text-sm text-app-muted">
            <span>Email</span>
            <input
              type="email"
              required
              autoComplete={mode === "signup" ? "off" : "email"}
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
              className="w-full rounded-2xl border border-app-border bg-white/70 px-4 py-3 text-app-text outline-none transition focus:border-app-accent"
              placeholder="you@example.com"
            />
          </label>

          {mode === "signup" ? (
            <label className="block space-y-2 text-sm text-app-muted">
              <span>Username</span>
              <input
                type="text"
                required
                autoComplete="off"
                minLength={3}
                maxLength={40}
                value={username}
                onChange={(event) => {
                  setUsername(event.target.value);
                }}
                className="w-full rounded-2xl border border-app-border bg-white/70 px-4 py-3 text-app-text outline-none transition focus:border-app-accent"
                placeholder="writer_name"
              />
            </label>
          ) : null}

          <label className="block space-y-2 text-sm text-app-muted">
            <span>Password</span>
            <input
              type="password"
              required
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              minLength={8}
              maxLength={64}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
              }}
              className="w-full rounded-2xl border border-app-border bg-white/70 px-4 py-3 text-app-text outline-none transition focus:border-app-accent"
              placeholder="••••••••"
            />
          </label>

          {error ? (
            <p className="rounded-xl border border-rose-300 bg-rose-100/70 px-3 py-2 text-sm text-rose-700">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={isBusy}
            className="w-full rounded-2xl bg-app-accent px-4 py-3 font-semibold text-white transition hover:bg-app-accent-strong disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isBusy
              ? "Please wait..."
              : mode === "signin"
                ? "Sign in"
                : "Create account"}
          </button>
        </form>
        )}

        {isForgotMode || isOtpMode ? null : (
        <div className="mt-4 text-sm text-app-muted">
          {mode === "signin" ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setIsForgotMode(true);
                  clearError();
                }}
                className="font-semibold text-app-accent hover:text-app-accent-strong"
              >
                Forgot password?
              </button>
              <p>
                New here?{" "}
                <button
                  type="button"
                  onClick={() => {
                    onModeChange("signup");
                  }}
                  className="font-semibold text-app-accent hover:text-app-accent-strong"
                >
                  Create an account
                </button>
              </p>
            </div>
          ) : (
            <p>
              Already have an account?{" "}
              <button
                type="button"
                onClick={() => {
                  onModeChange("signin");
                  setIsForgotMode(false);
                }}
                className="font-semibold text-app-accent hover:text-app-accent-strong"
              >
                Sign in
              </button>
            </p>
          )}
        </div>
        )}
      </div>
    </div>
  );
}
