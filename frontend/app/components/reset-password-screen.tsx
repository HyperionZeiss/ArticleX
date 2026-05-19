"use client";

import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FormEvent, useMemo, useState } from "react";
import { apiRequest } from "@/app/lib/api-client";

export function ResetPasswordScreen() {
  const searchParams = useSearchParams();
  const token = useMemo(() => searchParams.get("token") ?? "", [searchParams]);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    setError(null);

    if (!token) {
      setError("Password reset link is missing a token.");
      return;
    }

    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setIsBusy(true);

    try {
      const response = await apiRequest<{ message: string }>("/auth/password/reset", {
        method: "POST",
        body: JSON.stringify({ token, password }),
      });
      setMessage(response.message);
      setPassword("");
      setConfirmPassword("");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not reset password.");
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-transparent px-4 py-10 text-app-text">
      <section className="w-full max-w-md rounded-3xl border border-app-border bg-white p-7 shadow-2xl shadow-black/10">
        <div className="mb-7 space-y-4">
          <Image
            src="/Articlex.svg"
            alt="ArticleX"
            width={160}
            height={38}
            priority
            className="h-8 w-auto"
          />
          <div>
            <h1 className="font-[var(--font-display)] text-4xl font-extrabold">
              Reset password
            </h1>
            <p className="mt-2 text-sm leading-6 text-app-muted">
              Choose a new password for your ArticleX account.
            </p>
          </div>
        </div>

        <form className="space-y-4" onSubmit={(event) => void handleSubmit(event)}>
          <label className="block space-y-2 text-sm text-app-muted">
            <span>New password</span>
            <input
              type="password"
              required
              minLength={8}
              maxLength={64}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
              }}
              className="w-full rounded-2xl border border-app-border bg-app-surface px-4 py-3 text-app-text outline-none transition focus:border-app-accent"
              placeholder="Minimum 8 characters"
            />
          </label>

          <label className="block space-y-2 text-sm text-app-muted">
            <span>Confirm password</span>
            <input
              type="password"
              required
              minLength={8}
              maxLength={64}
              value={confirmPassword}
              onChange={(event) => {
                setConfirmPassword(event.target.value);
              }}
              className="w-full rounded-2xl border border-app-border bg-app-surface px-4 py-3 text-app-text outline-none transition focus:border-app-accent"
              placeholder="Repeat new password"
            />
          </label>

          {message ? (
            <p className="rounded-xl border border-emerald-300 bg-emerald-100/70 px-3 py-2 text-sm text-emerald-800">
              {message}
            </p>
          ) : null}
          {error ? (
            <p className="rounded-xl border border-rose-300 bg-rose-100/70 px-3 py-2 text-sm text-rose-700">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={isBusy || !token}
            className="w-full rounded-2xl bg-app-accent px-4 py-3 font-semibold text-white transition hover:bg-app-accent-strong disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isBusy ? "Saving..." : "Reset password"}
          </button>
        </form>

        <Link
          href="/"
          className="mt-5 block text-center text-sm font-semibold text-app-accent hover:text-app-accent-strong"
        >
          Back to ArticleX
        </Link>
      </section>
    </main>
  );
}
