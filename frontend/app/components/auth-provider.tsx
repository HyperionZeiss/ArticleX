"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ApiError, apiRequest } from "@/app/lib/api-client";
import type { AuthUser, TokenPair } from "@/app/lib/types";

interface SignInInput {
  email: string;
  password: string;
}

interface SignUpInput {
  email: string;
  username: string;
  password: string;
}

interface OtpChallengeResult {
  status: "otp_required";
  challengeId: string;
  expiresInSeconds: number;
  email: string;
}

interface SignedInResult {
  status: "signed_in";
}

type SignInResult = SignedInResult | OtpChallengeResult;

interface VerifyOtpInput {
  challengeId: string;
  code: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  tokens: TokenPair | null;
  isHydrated: boolean;
  isBusy: boolean;
  error: string | null;
  signIn: (input: SignInInput) => Promise<SignInResult>;
  verifyLoginOtp: (input: VerifyOtpInput) => Promise<void>;
  resendLoginOtp: (challengeId: string) => Promise<OtpChallengeResult>;
  signInWithGoogle: (credential: string) => Promise<void>;
  signUp: (input: SignUpInput) => Promise<void>;
  signOut: () => Promise<void>;
  authRequest: <T>(path: string, init?: RequestInit) => Promise<T>;
  updateUser: (nextUser: AuthUser) => void;
  clearError: () => void;
}

interface StoredSession {
  user: AuthUser;
  tokens: TokenPair;
}

const SESSION_STORAGE_KEY = "articlex.session";

const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredSession(): StoredSession | null {
  if (typeof window === "undefined") {
    return null;
  }

  const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw) as StoredSession;
  } catch {
    return null;
  }
}

function writeStoredSession(session: StoredSession | null) {
  if (typeof window === "undefined") {
    return;
  }

  if (!session) {
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
    return;
  }

  try {
    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    window.localStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify({
        ...session,
        user: {
          ...session.user,
          avatar: session.user.avatar?.startsWith("data:image/") ? null : session.user.avatar,
        },
      }),
    );
  }
}

function toMessage(error: unknown) {
  if (error instanceof ApiError) {
    return error.message;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return "Unexpected error. Please try again.";
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [tokens, setTokens] = useState<TokenPair | null>(null);
  const [isHydrated, setIsHydrated] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refreshPromiseRef = useRef<Promise<TokenPair> | null>(null);

  const applySession = useCallback((nextUser: AuthUser | null, nextTokens: TokenPair | null) => {
    setUser(nextUser);
    setTokens(nextTokens);
    writeStoredSession(nextUser && nextTokens ? { user: nextUser, tokens: nextTokens } : null);
  }, []);

  const refreshTokens = useCallback(
    async (refreshToken: string) => {
      if (refreshPromiseRef.current) {
        return refreshPromiseRef.current;
      }

      const refreshPromise = apiRequest<{ user: AuthUser; tokens: TokenPair }>("/auth/refresh", {
        method: "POST",
        body: JSON.stringify({ refreshToken }),
      })
        .then((response) => {
          applySession(response.user, response.tokens);
          return response.tokens;
        })
        .catch((refreshError) => {
          applySession(null, null);
          throw refreshError;
        })
        .finally(() => {
          refreshPromiseRef.current = null;
        });

      refreshPromiseRef.current = refreshPromise;
      return refreshPromise;
    },
    [applySession],
  );

  const signIn = useCallback(
    async (input: SignInInput) => {
      setIsBusy(true);
      setError(null);

      try {
        const response = await apiRequest<
          | { user: AuthUser; tokens: TokenPair }
          | {
              requiresOtp: true;
              challengeId: string;
              expiresInSeconds: number;
              email: string;
            }
        >("/auth/login", {
          method: "POST",
          body: JSON.stringify(input),
        });

        if (!("user" in response)) {
          return {
            status: "otp_required" as const,
            challengeId: response.challengeId,
            expiresInSeconds: response.expiresInSeconds,
            email: response.email,
          };
        }

        applySession(response.user, response.tokens);
        return { status: "signed_in" as const };
      } catch (authError) {
        setError(toMessage(authError));
        throw authError;
      } finally {
        setIsBusy(false);
      }
    },
    [applySession],
  );

  const verifyLoginOtp = useCallback(
    async (input: VerifyOtpInput) => {
      setIsBusy(true);
      setError(null);

      try {
        const response = await apiRequest<{ user: AuthUser; tokens: TokenPair }>(
          "/auth/login/verify-otp",
          {
            method: "POST",
            body: JSON.stringify(input),
          },
        );

        applySession(response.user, response.tokens);
      } catch (authError) {
        setError(toMessage(authError));
        throw authError;
      } finally {
        setIsBusy(false);
      }
    },
    [applySession],
  );

  const resendLoginOtp = useCallback(async (challengeId: string) => {
    setIsBusy(true);
    setError(null);

    try {
      const response = await apiRequest<{
        requiresOtp: true;
        challengeId: string;
        expiresInSeconds: number;
        email: string;
      }>("/auth/login/resend-otp", {
        method: "POST",
        body: JSON.stringify({ challengeId }),
      });

      return {
        status: "otp_required" as const,
        challengeId: response.challengeId,
        expiresInSeconds: response.expiresInSeconds,
        email: response.email,
      };
    } catch (authError) {
      setError(toMessage(authError));
      throw authError;
    } finally {
      setIsBusy(false);
    }
  }, []);

  const signUp = useCallback(
    async (input: SignUpInput) => {
      setIsBusy(true);
      setError(null);

      try {
        const response = await apiRequest<{ user: AuthUser; tokens: TokenPair }>(
          "/auth/register",
          {
            method: "POST",
            body: JSON.stringify(input),
          },
        );

        applySession(response.user, response.tokens);
      } catch (authError) {
        setError(toMessage(authError));
        throw authError;
      } finally {
        setIsBusy(false);
      }
    },
    [applySession],
  );

  const signInWithGoogle = useCallback(
    async (credential: string) => {
      setIsBusy(true);
      setError(null);

      try {
        const response = await apiRequest<{ user: AuthUser; tokens: TokenPair }>("/auth/google", {
          method: "POST",
          body: JSON.stringify({ credential }),
        });

        applySession(response.user, response.tokens);
      } catch (authError) {
        setError(toMessage(authError));
        throw authError;
      } finally {
        setIsBusy(false);
      }
    },
    [applySession],
  );

  const refreshToken = tokens?.refreshToken;

  const signOut = useCallback(async () => {
    setError(null);

    if (refreshToken) {
      try {
        await apiRequest<void>("/auth/logout", {
          method: "POST",
          body: JSON.stringify({ refreshToken }),
        });
      } catch {
        // best effort logout; local session will still be cleared
      }
    }

    applySession(null, null);
  }, [applySession, refreshToken]);

  const updateUser = useCallback(
    (nextUser: AuthUser) => {
      setUser(nextUser);

      if (tokens) {
        writeStoredSession({ user: nextUser, tokens });
      }
    },
    [tokens],
  );

  const authRequest = useCallback(
    async <T,>(path: string, init: RequestInit = {}) => {
      if (!tokens?.accessToken) {
        throw new ApiError("You must be signed in", 401);
      }

      const execute = (accessToken: string) =>
        apiRequest<T>(path, {
          ...init,
          headers: {
            ...(init.headers ?? {}),
            Authorization: `Bearer ${accessToken}`,
          },
        });

      try {
        return await execute(tokens.accessToken);
      } catch (requestError) {
        if (
          requestError instanceof ApiError &&
          requestError.status === 401 &&
          tokens.refreshToken
        ) {
          const refreshedTokens = await refreshTokens(tokens.refreshToken);
          return execute(refreshedTokens.accessToken);
        }

        throw requestError;
      }
    },
    [refreshTokens, tokens],
  );

  useEffect(() => {
    let active = true;

    async function bootstrapSession() {
      const stored = readStoredSession();

      if (!stored) {
        if (active) {
          setIsHydrated(true);
        }
        return;
      }

      if (active) {
        setUser(stored.user);
        setTokens(stored.tokens);
      }

      try {
        const me = await apiRequest<{ user: AuthUser }>("/auth/me", {
          headers: {
            Authorization: `Bearer ${stored.tokens.accessToken}`,
          },
        });

        if (active) {
          applySession(me.user, stored.tokens);
        }
      } catch (bootstrapError) {
        if (bootstrapError instanceof ApiError && bootstrapError.status === 401) {
          try {
            await refreshTokens(stored.tokens.refreshToken);
          } catch {
            if (active) {
              applySession(null, null);
            }
          }
        } else if (active) {
          setError(toMessage(bootstrapError));
        }
      } finally {
        if (active) {
          setIsHydrated(true);
        }
      }
    }

    void bootstrapSession();

    return () => {
      active = false;
    };
  }, [applySession, refreshTokens]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      tokens,
      isHydrated,
      isBusy,
      error,
      signIn,
      verifyLoginOtp,
      resendLoginOtp,
      signInWithGoogle,
      signUp,
      signOut,
      authRequest,
      updateUser,
      clearError: () => {
        setError(null);
      },
    }),
    [
      authRequest,
      error,
      isBusy,
      isHydrated,
      resendLoginOtp,
      signIn,
      verifyLoginOtp,
      signInWithGoogle,
      signOut,
      signUp,
      tokens,
      updateUser,
      user,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }

  return context;
}
