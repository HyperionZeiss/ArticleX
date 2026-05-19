"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { SiteHeader } from "@/app/components/site-header";
import { LandingScreen } from "@/app/components/landing-screen";
import { useAuth } from "@/app/components/auth-provider";
import { AuroraBackground } from "@/components/ui/aurora-background";

const ARTICLEX_LOGO_SHAPES = [
  {
    type: "path",
    d: "M566.93,0h-55.12l-.26.25-51.78,49.99-9.83-16.81-.25-.44h-27.53l.77,1.32,21.29,36.38.57.97.81-.78L513.72,4.76h38.64l-161.8,118.77c-2.19,1.24-3.5,3.46-3.05,5.19.29,1.11,1.23,1.77,2.53,1.77.85,0,1.86-.28,2.99-.84l66.03-33.37,11.75,20.19.25.44h26.91l-.75-1.32-25.92-45.31L564.77,1.59l2.16-1.59ZM445.78,63.84l-15.16-26.09h16.26l9.28,16.03-10.38,10.06ZM489.75,112.16h-15.87l-12.74-21.53-.42-.71-.73.37-50.71,25.63,58.03-42.76,22.44,39.01Z",
  },
  {
    type: "path",
    d: "M52.59,46.14c-2.21-1.42-4.65-2.14-7.34-2.14h-11.61c-2.64,0-5.05.71-7.26,2.14-2.21,1.43-3.85,3.35-4.92,5.77l-7.82,17.5h12.26l5.48-12.26c.27-.59.67-1.06,1.21-1.41.54-.35,1.13-.52,1.77-.52h10.16c.65,0,1.25.18,1.82.52.56.35.98.82,1.25,1.41l9.11,20.49H18.63c-2.64,0-5.05.71-7.26,2.14-2.21,1.43-3.85,3.35-4.92,5.77l-6.45,14.44h12.26l5-11.21h44.44l4.92,11.21h12.26l-21.37-48.07c-1.08-2.42-2.72-4.34-4.92-5.77Z",
  },
  {
    type: "polygon",
    points: "207.08 55.22 217.32 55.22 217.32 88.77 207.08 88.77 207.08 99.98 239.99 99.98 239.99 88.77 229.83 88.77 229.83 55.22 239.99 55.22 239.99 44 207.08 44 207.08 55.22",
  },
  {
    type: "path",
    d: "M261.3,46.14c-3.5,1.43-6.53,3.4-9.11,5.93-2.58,2.53-4.63,5.48-6.13,8.87-1.51,3.39-2.26,7.07-2.26,11.05s.75,7.6,2.26,11.01c1.5,3.42,3.55,6.39,6.13,8.91,2.58,2.53,5.62,4.5,9.11,5.93,3.49,1.43,7.21,2.14,11.13,2.14h39.29v-11.21h-39.29c-2.15,0-4.17-.42-6.05-1.25-1.88-.83-3.52-2-4.92-3.51-1.4-1.5-2.5-3.28-3.31-5.32-.81-2.04-1.21-4.27-1.21-6.69s.4-4.65,1.21-6.69c.81-2.04,1.91-3.82,3.31-5.32,1.4-1.5,3.04-2.67,4.92-3.51,1.88-.83,3.9-1.25,6.05-1.25h39.29v-11.21h-39.29c-3.93,0-7.64.71-11.13,2.14Z",
  },
  {
    type: "path",
    d: "M414.34,99.98l15.27-11.21h-37.58c-3.12,0-5.93-.86-8.43-2.58-2.5-1.72-4.37-4.03-5.61-6.94h35.2v-11.21h-36.25c.38-1.88,1.03-3.62,1.98-5.2.94-1.59,2.07-2.94,3.39-4.07,1.32-1.13,2.81-2,4.48-2.62,1.67-.62,3.41-.93,5.24-.93h37.17l-6.56-11.21h-30.61c-3.98,0-7.72.71-11.21,2.14-3.5,1.43-6.53,3.4-9.11,5.93-2.58,2.53-4.63,5.48-6.13,8.87-1.51,3.39-2.26,7.07-2.26,11.05s.75,7.6,2.26,11.01c1.5,3.42,3.55,6.39,6.13,8.91,2.58,2.53,5.62,4.5,9.11,5.93,3.49,1.43,7.23,2.14,11.21,2.14h22.31Z",
  },
  {
    type: "path",
    d: "M359.05,88.77h-21.85c-.86,0-1.69-.23-2.5-.69-.81-.46-1.52-1.06-2.14-1.81-.62-.75-1.12-1.63-1.49-2.62-.38-.99-.56-2.03-.56-3.11v-36.54h-12.58v36.7c0,3.23.59,6.05,1.77,8.47,1.18,2.42,2.7,4.42,4.56,6.01,1.86,1.59,3.91,2.78,6.17,3.59,2.26.81,4.52,1.21,6.78,1.21h33.6c-2.59-1.31-4.91-2.95-6.94-4.93-1.89-1.85-3.49-3.95-4.81-6.28Z",
  },
  {
    type: "path",
    d: "M134.46,72.28c1.08-3.09,1.42-6.3,1.05-9.64-.38-3.33-1.47-6.38-3.27-9.15-1.8-2.77-4.33-5.05-7.58-6.86-3.25-1.8-7.22-2.7-11.9-2.7h-52.38c1.5,1.58,2.73,3.41,3.65,5.48l2.51,5.65h46.22c2.15,0,3.95.5,5.4,1.49,1.45,1,2.55,2.25,3.31,3.75.75,1.51,1.13,3.12,1.13,4.84s-.36,3.33-1.09,4.84c-.73,1.51-1.82,2.76-3.27,3.75-1.45,1-3.28,1.49-5.49,1.49h-37.26l4.95,11.13h16.98c2.53,0,4.7.83,6.53,2.5l12.58,11.05h19.04l-16.21-14.28c3.92-.91,7.15-2.59,9.68-5.04,2.53-2.45,4.33-5.22,5.4-8.31Z",
  },
  {
    type: "path",
    d: "M131.77,43.99c2.84,1.72,5.09,3.84,6.74,6.36.97,1.49,1.72,3.06,2.28,4.7h23.82v44.93h12.5v-44.93h24.81v-11.13h-70.14v.07Z",
  },
] as const;

export function AppShell({ children }: { children: React.ReactNode }) {
  const { isHydrated, user } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [isEnteringApp, setIsEnteringApp] = useState(false);
  const hasCompletedFirstHydrationRef = useRef(false);
  const previousUserIdRef = useRef<string | null>(null);
  const isWritePage = pathname === "/write";
  const isPublicAuthPage = pathname === "/reset-password";

  useEffect(() => {
    if (!isHydrated || user || isPublicAuthPage || pathname === "/") {
      return;
    }

    router.replace("/");
  }, [isHydrated, isPublicAuthPage, pathname, router, user]);

  useEffect(() => {
    if (!isHydrated) {
      return;
    }

    const previousUserId = previousUserIdRef.current;
    const nextUserId = user?.id ?? null;

    if (!hasCompletedFirstHydrationRef.current) {
      hasCompletedFirstHydrationRef.current = true;
      previousUserIdRef.current = nextUserId;
      return;
    }

    previousUserIdRef.current = nextUserId;

    if (!previousUserId && nextUserId) {
      router.replace("/");
      setIsEnteringApp(true);

      const timeoutId = window.setTimeout(() => {
        setIsEnteringApp(false);
      }, 3000);

      return () => {
        window.clearTimeout(timeoutId);
      };
    }
  }, [isHydrated, router, user?.id]);

  if (!isHydrated) {
    return <LandingScreen isCheckingSession={!isHydrated} />;
  }

  if (!user && isPublicAuthPage) {
    return (
      <AuroraBackground className="min-h-full">
        <main className="min-h-screen w-full">{children}</main>
      </AuroraBackground>
    );
  }

  if (!user) {
    return <LandingScreen isCheckingSession={false} />;
  }

  if (isEnteringApp) {
    return <AuthEntryTransition />;
  }

  return (
    <AuroraBackground className="min-h-full">
      {isWritePage ? null : <SiteHeader />}
      <main className={isWritePage ? "w-full" : "w-full pt-16"}>{children}</main>
    </AuroraBackground>
  );
}

function AuthEntryTransition() {
  return (
    <div className="articlex-login-transition fixed inset-0 z-[120] grid place-items-center bg-white text-app-text">
      <div className="text-center">
        <svg
          className="articlex-split-logo"
          viewBox="0 0 566.93 130.5"
          fill="currentColor"
          xmlns="http://www.w3.org/2000/svg"
          aria-label="ArticleX"
          role="img"
        >
          {ARTICLEX_LOGO_SHAPES.map((shape, index) =>
            shape.type === "polygon" ? (
              <polygon
                key={`${shape.type}-${index}`}
                className="articlex-logo-shape"
                points={shape.points}
                style={{ animationDelay: `${index * 75}ms` }}
              />
            ) : (
              <path
                key={`${shape.type}-${index}`}
                className="articlex-logo-shape"
                d={shape.d}
                style={{ animationDelay: `${index * 75}ms` }}
              />
            ),
          )}
        </svg>
      </div>
    </div>
  );
}
