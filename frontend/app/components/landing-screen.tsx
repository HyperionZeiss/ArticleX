"use client";

import Image from "next/image";
import { useState } from "react";
import { AuthDialog } from "@/app/components/auth-dialog";
import { useI18n } from "@/app/lib/i18n";
import Threads from "@/components/Threads";

type AuthMode = "signin" | "signup";

export function LandingScreen({ isCheckingSession = false }: { isCheckingSession?: boolean }) {
  const { language, setLanguage, t } = useI18n();
  const [authMode, setAuthMode] = useState<AuthMode>("signin");
  const [isAuthDialogOpen, setIsAuthDialogOpen] = useState(false);

  function openAuth(mode: AuthMode) {
    setAuthMode(mode);
    setIsAuthDialogOpen(true);
  }

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-[#FFFFFF] text-app-text">
      <div className="absolute inset-0 z-0 opacity-90">
        <Threads
          color={[0.00, 0.00, 0.00]}
          amplitude={1.35}
          distance={0.5}
          enableMouseInteraction
        />
      </div>
      <div className="pointer-events-none absolute inset-0 z-[1] bg-[#ffffff]/35" />

      <header className="relative z-10 border-b border-app-text/55">
        <div className="mx-auto flex h-20 w-full max-w-7xl items-center gap-6 px-6 lg:px-10">
          <Image
            src="/Articlex.svg"
            alt="ArticleX"
            width={166}
            height={40}
            priority
            className="h-9 w-auto"
          />

          <nav className="ml-auto hidden items-center gap-8 text-sm font-semibold text-app-text md:flex">
            <button type="button" className="app-interactive-motion hover:text-app-accent">
              {t("ourStory")}
            </button>
            <button type="button" className="app-interactive-motion hover:text-app-accent">
              {t("membership")}
            </button>
            <button
              type="button"
              onClick={() => {
                openAuth("signin");
              }}
              className="app-interactive-motion hover:text-app-accent"
            >
              {t("write")}
            </button>
            <button
              type="button"
              onClick={() => {
                openAuth("signin");
              }}
              className="app-interactive-motion hover:text-app-accent"
            >
              {t("signIn")}
            </button>
          </nav>

          <div className="hidden rounded-full border border-app-text/40 bg-white/45 p-0.5 text-xs font-bold text-app-text md:flex">
            {(["en", "mn"] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => {
                  setLanguage(item);
                }}
                className={`app-interactive-motion rounded-full px-2.5 py-1 ${
                  language === item ? "bg-app-text text-white" : "hover:bg-white/45"
                }`}
              >
                {item.toUpperCase()}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              openAuth("signup");
            }}
            className="app-interactive-motion ml-auto h-11 rounded-full bg-app-text px-6 text-sm font-bold text-white hover:bg-black md:ml-0"
          >
            {t("getStarted")}
          </button>
        </div>
      </header>

      <main className="relative z-10 flex flex-1 items-center border-b border-app-text/55">
        <div className="mx-auto w-full max-w-7xl px-6 py-16 lg:px-10 lg:py-24">
          <section className="max-w-5xl">
            <h1 className="max-w-4xl text-[clamp(2.5rem,11vw,6.5rem)] font-bold leading-[1] tracking-normal text-app-text">
              {t("humanThoughtStories").split("\n").map((line) => (
                <span key={line} className="block">
                  {line}
                </span>
              ))}
            </h1>
            <p className="mt-10 max-w-2xl text-2xl leading-8 text-app-text">
              {t("writeValueProp")}
            </p>
            <div className="mt-12 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => {
                  openAuth("signup");
                }}
                className="app-interactive-motion h-14 rounded-full bg-app-text px-10 text-xl font-bold text-white hover:bg-black"
              >
                {t("startReading")}
              </button>
              <button
                type="button"
                onClick={() => {
                  openAuth("signin");
                }}
                className="app-interactive-motion h-14 rounded-full border border-app-text px-8 text-base font-bold text-app-text hover:bg-white/45"
              >
                {t("signIn")}
              </button>
            </div>
            {isCheckingSession ? (
              <p className="mt-6 text-sm font-semibold text-app-muted">{t("checkingSession")}</p>
            ) : null}
          </section>
        </div>
      </main>

      <footer className="relative z-10">
        <nav className="mx-auto flex min-h-16 w-full max-w-7xl flex-wrap items-center justify-center gap-x-6 gap-y-2 px-6 py-4 text-sm text-app-muted">
          {[t("help"), t("status"), t("about"), t("careers"), "Press", t("blog"), t("privacy"), t("rules"), t("terms"), t("textToSpeech")].map(
            (item) => (
              <span key={item}>{item}</span>
            ),
          )}
        </nav>
      </footer>

      <AuthDialog
        isOpen={isAuthDialogOpen}
        mode={authMode}
        onModeChange={setAuthMode}
        onClose={() => {
          setIsAuthDialogOpen(false);
        }}
      />
    </div>
  );
}
