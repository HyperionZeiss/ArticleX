"use client";

import Image from "next/image";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { AuthDialog } from "@/app/components/auth-dialog";
import { useAuth } from "@/app/components/auth-provider";
import { apiPath } from "@/app/lib/api-client";
import {
  SEARCH_EVENT,
  TOGGLE_NAV_EVENT,
  navigateInApp,
} from "@/app/lib/app-navigation";
import { useI18n } from "@/app/lib/i18n";
import type { ApiListResponse, NotificationItem } from "@/app/lib/types";

type AuthMode = "signin" | "signup";

export function SiteHeader() {
  const { authRequest, isHydrated, signOut, tokens, user } = useAuth();
  const { language, setLanguage, t } = useI18n();

  const [isAuthDialogOpen, setIsAuthDialogOpen] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>("signin");
  const [unreadCount, setUnreadCount] = useState(0);
  const [recentNotifications, setRecentNotifications] = useState<NotificationItem[]>([]);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [isGetAppDialogOpen, setIsGetAppDialogOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const profileMenuRef = useRef<HTMLDivElement | null>(null);

  const loadNotifications = useCallback(async () => {
    if (!user) {
      setUnreadCount(0);
      setRecentNotifications([]);
      return;
    }

    try {
      const [unreadResponse, listResponse] = await Promise.all([
        authRequest<{ count: number }>("/notifications/notifications/unread-count"),
        authRequest<ApiListResponse<NotificationItem>>(
          "/notifications/notifications?limit=5&page=1",
        ),
      ]);

      setUnreadCount(unreadResponse.count);
      setRecentNotifications(listResponse.items);
    } catch {
      setUnreadCount(0);
      setRecentNotifications([]);
    }
  }, [authRequest, user]);

  useEffect(() => {
    if (!isHydrated || !user) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      void loadNotifications();
    }, 0);

    const intervalId = window.setInterval(() => {
      void loadNotifications();
    }, 30000);

    return () => {
      window.clearTimeout(timeoutId);
      window.clearInterval(intervalId);
    };
  }, [isHydrated, loadNotifications, user]);

  useEffect(() => {
    if (!isHydrated || !user || !tokens?.accessToken) {
      return;
    }

    const stream = new EventSource(
      apiPath(`/notifications/stream?accessToken=${encodeURIComponent(tokens.accessToken)}`),
    );

    const onNotification = (event: MessageEvent<string>) => {
      try {
        const notification = JSON.parse(event.data) as NotificationItem;

        setRecentNotifications((current) => {
          const next = [notification, ...current.filter((item) => item.id !== notification.id)];
          return next.slice(0, 5);
        });

        if (!notification.readAt) {
          setUnreadCount((count) => count + 1);
        }
      } catch {
        // Ignore malformed SSE payloads.
      }
    };

    stream.addEventListener("notification", onNotification as EventListener);
    stream.onerror = () => {
      stream.close();
    };

    return () => {
      stream.removeEventListener("notification", onNotification as EventListener);
      stream.close();
    };
  }, [isHydrated, tokens?.accessToken, user]);

  useEffect(() => {
    if (!isProfileMenuOpen) {
      return;
    }

    const onPointerDown = (event: PointerEvent) => {
      if (!profileMenuRef.current?.contains(event.target as Node)) {
        setIsProfileMenuOpen(false);
      }
    };

    window.addEventListener("pointerdown", onPointerDown);

    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [isProfileMenuOpen]);

  const unreadLabel = useMemo(() => {
    if (unreadCount < 1) {
      return "0";
    }

    return unreadCount > 99 ? "99+" : String(unreadCount);
  }, [unreadCount]);

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const query = searchQuery.trim();
    navigateInApp("/");
    window.dispatchEvent(new CustomEvent(SEARCH_EVENT, { detail: query }));
  }

  return (
    <>
      <header className="fixed inset-x-0 top-0 z-40 border-b border-white/70 bg-white/75 shadow-[0_1px_18px_rgba(15,23,42,0.04)] backdrop-blur-xl">
        <div className="flex h-16 items-center gap-5 px-5 lg:px-8">
          <button
            type="button"
            aria-label={t("navigation")}
            title={t("navigation")}
            onClick={() => {
              window.dispatchEvent(new CustomEvent(TOGGLE_NAV_EVENT));
            }}
            className="app-interactive-motion grid h-9 w-9 place-items-center text-app-muted hover:text-app-text"
          >
            <Icon name="menu" />
          </button>

          <Link
            href="/"
            className="shrink-0"
          >
            <Image
              src="/Articlex.svg"
              alt="ArticleX"
              width={160}
              height={38}
              priority
              className="h-8 w-auto"
            />
          </Link>

          <form className="hidden w-full max-w-xs sm:block" onSubmit={handleSearch}>
            <label className="relative block">
              <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-app-muted">
                <Icon name="search" />
              </span>
              <input
                value={searchQuery}
                onChange={(event) => {
                  setSearchQuery(event.target.value);
                }}
                placeholder={t("search")}
                aria-label={t("search")}
                className="app-interactive-motion h-11 w-full rounded-full bg-app-muted-surface pl-11 pr-4 text-sm text-app-text outline-none focus:bg-white focus:ring-1 focus:ring-app-border"
              />
            </label>
          </form>

          <div className="ml-auto flex items-center gap-2">
            <div className="hidden rounded-full border border-app-border bg-white/70 p-0.5 text-xs font-bold text-app-muted sm:flex">
              {(["en", "mn"] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => {
                    setLanguage(item);
                  }}
                  className={`app-interactive-motion rounded-full px-2.5 py-1 ${
                    language === item ? "bg-app-text text-white" : "hover:text-app-text"
                  }`}
                >
                  {item.toUpperCase()}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                setIsGetAppDialogOpen(true);
                setIsNotificationsOpen(false);
                setIsProfileMenuOpen(false);
              }}
              className="app-interactive-motion hidden h-10 items-center gap-2 whitespace-nowrap rounded-full bg-app-text px-4 text-sm font-semibold text-white hover:bg-black md:inline-flex"
            >
              <Icon name="qr" />
              {t("getApp")}
            </button>

            <Link
              href="/write"
              className="app-interactive-motion inline-flex h-10 items-center gap-2 whitespace-nowrap px-3 text-sm text-app-muted hover:text-app-text"
            >
              <Icon name="write" />
              {t("write")}
            </Link>

            {!isHydrated ? null : user ? (
              <>
                <button
                  type="button"
                  aria-label={t("notifications")}
                  title={t("notifications")}
                  onClick={() => {
                    setIsNotificationsOpen((current) => !current);
                    setIsProfileMenuOpen(false);
                  }}
                  className="app-interactive-motion relative grid h-10 w-10 place-items-center rounded-full text-app-muted hover:bg-app-muted-surface hover:text-app-text"
                >
                  <Icon name="bell" />
                  {unreadCount > 0 ? (
                    <span className="absolute right-1 top-1 min-w-5 rounded-full bg-app-accent px-1 text-center text-[10px] font-bold text-white">
                      {unreadLabel}
                    </span>
                  ) : null}
                </button>

                <div ref={profileMenuRef} className="relative">
                  <button
                    type="button"
                    aria-label="Profile menu"
                    aria-expanded={isProfileMenuOpen}
                    title="Profile"
                    onClick={() => {
                      setIsProfileMenuOpen((current) => !current);
                      setIsNotificationsOpen(false);
                    }}
                    className="app-interactive-motion grid h-11 w-11 place-items-center rounded-full hover:border-app-text hover:text-app-text"
                  >
                    <UserAvatar
                      className="h-11 w-11"
                      iconClassName="h-8 w-8"
                      src={user.avatar}
                    />
                  </button>

                  {isProfileMenuOpen ? (
                    <ProfileMenu
                      avatarSrc={user.avatar}
                      email={user.email}
                      username={user.username}
                      onClose={() => {
                        setIsProfileMenuOpen(false);
                      }}
                      onSignOut={() => {
                        void signOut();
                        setIsProfileMenuOpen(false);
                      }}
                    />
                  ) : null}
                </div>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode("signin");
                    setIsAuthDialogOpen(true);
                  }}
                  className="app-interactive-motion hidden h-10 items-center whitespace-nowrap px-3 text-sm text-app-muted hover:text-app-text sm:inline-flex"
                >
                  {t("signIn")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode("signup");
                    setIsAuthDialogOpen(true);
                  }}
                  className="app-interactive-motion h-10 rounded-full border border-app-border px-4 text-sm font-semibold text-app-text hover:border-app-text"
                >
                  {t("join")}
                </button>
              </>
            )}
          </div>
        </div>

        {isNotificationsOpen && user ? (
          <div className="absolute right-5 top-16 w-[min(20rem,calc(100vw-2.5rem))] border border-app-border bg-white p-3 shadow-xl">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-app-text">{t("notifications")}</h3>
              <button
                type="button"
                onClick={() => {
                  void authRequest<void>("/notifications/notifications/read-all", {
                    method: "PATCH",
                  }).then(() => {
                    setUnreadCount(0);
                    setRecentNotifications((items) =>
                      items.map((item) => ({ ...item, readAt: new Date().toISOString() })),
                    );
                  });
                }}
                className="text-xs font-semibold uppercase text-app-muted hover:text-app-text"
              >
                Mark read
              </button>
            </div>

            <div className="space-y-2">
              {recentNotifications.length > 0 ? (
                recentNotifications.map((item) => (
                  <article key={item.id} className="border-b border-app-border pb-2 last:border-0">
                    <p className="text-xs font-medium leading-5 text-app-text">{formatNotification(item)}</p>
                    <p className="mt-1 text-xs text-app-muted">
                      {new Date(item.createdAt).toLocaleString()}
                    </p>
                  </article>
                ))
              ) : (
                <p className="text-xs text-app-muted">{t("noNotifications")}</p>
              )}
            </div>
          </div>
        ) : null}
      </header>

      <AuthDialog
        isOpen={isAuthDialogOpen}
        mode={authMode}
        onModeChange={(nextMode) => {
          setAuthMode(nextMode);
        }}
        onClose={() => {
          setIsAuthDialogOpen(false);
        }}
      />

      {isGetAppDialogOpen ? (
        <GetAppComingSoonDialog
          onClose={() => {
            setIsGetAppDialogOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

function GetAppComingSoonDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();

  return (
    <div
      className="fixed inset-0 z-[90] grid place-items-center bg-black/35 px-5"
      role="presentation"
      onMouseDown={onClose}
    >
      <section
        aria-modal="true"
        role="dialog"
        aria-labelledby="get-app-title"
        className="app-panel-motion w-full max-w-lg border border-app-border bg-white px-8 py-7 text-app-text shadow-2xl sm:px-10 sm:py-9"
        onMouseDown={(event) => {
          event.stopPropagation();
        }}
      >
        <div className="flex items-start justify-between gap-6">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-app-text text-white">
            <Icon name="qr" />
          </div>
          <button
            type="button"
            aria-label="Close"
            title="Close"
            onClick={onClose}
            className="app-interactive-motion grid h-10 w-10 shrink-0 place-items-center rounded-full text-app-muted hover:bg-app-muted-surface hover:text-app-text"
          >
            <Icon name="x" />
          </button>
        </div>

        <h2 id="get-app-title" className="mt-7 text-3xl font-extrabold tracking-normal text-app-text">
          {t("articleXComingSoon")}
        </h2>
        <p className="mt-3 text-base leading-7 text-app-muted">
          {t("articleXComingSoonBody")}
        </p>

        <div className="mt-8 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="app-interactive-motion h-11 rounded-full bg-app-text px-6 text-sm font-semibold text-white hover:bg-black"
          >
            {t("gotIt")}
          </button>
        </div>
      </section>
    </div>
  );
}

function ProfileMenu({
  avatarSrc,
  email,
  onClose,
  onSignOut,
  username,
}: {
  avatarSrc: string | null;
  email: string;
  onClose: () => void;
  onSignOut: () => void;
  username: string;
}) {
  const { t } = useI18n();

  return (
    <div className="absolute right-0 top-[3.25rem] z-50 w-[min(18rem,calc(100vw-2rem))] border border-app-border bg-white text-app-text shadow-xl">
      <Link
        href="/profile"
        onNavigate={(event) => {
          event.preventDefault();
          navigateInApp("/profile");
          onClose();
        }}
        className="app-interactive-motion flex gap-3 px-5 py-4 hover:bg-app-muted-surface"
      >
        <UserAvatar className="h-12 w-12" iconClassName="h-10 w-10" src={avatarSrc} />
        <div className="min-w-0 pt-1">
          <p className="truncate text-sm font-semibold">{username}</p>
          <span className="mt-0.5 block text-xs text-app-muted">
            {t("viewProfile")}
          </span>
        </div>
      </Link>

      <div className="border-t border-app-border py-2">
        <MenuItem
          href="/settings"
          icon="settings"
          onClose={onClose}
        >
          {t("settings")}
        </MenuItem>
        <MenuItem icon="help">{t("help")}</MenuItem>
      </div>

      <div className="border-t border-app-border py-2.5">
        <button
          type="button"
          className="app-interactive-motion flex w-full items-center justify-between gap-3 px-5 py-1.5 text-left text-xs text-app-muted hover:bg-app-muted-surface hover:text-app-text"
        >
          {t("becomeMember")}
          <Icon name="sparkle" />
        </button>
        <button
          type="button"
          className="app-interactive-motion w-full px-5 py-1.5 text-left text-xs text-app-muted hover:bg-app-muted-surface hover:text-app-text"
        >
          {t("applyPartnerProgram")}
        </button>
      </div>

      <div className="border-t border-app-border py-2.5">
        <button
          type="button"
          className="app-interactive-motion w-full px-5 py-1.5 text-left hover:bg-app-muted-surface"
          onClick={onSignOut}
        >
          <span className="block text-xs font-medium text-app-text">{t("signOut")}</span>
          <span className="mt-1 block truncate text-xs text-app-muted">{maskEmail(email)}</span>
        </button>
      </div>

      <nav className="flex flex-wrap gap-x-2.5 gap-y-1 border-t border-app-border px-5 py-3 text-[0.68rem] text-app-muted">
        {[t("about"), t("blog"), t("careers"), t("privacy"), t("terms"), t("textToSpeech"), t("more")].map(
          (item) => (
            <span key={item}>{item}</span>
          ),
        )}
      </nav>
    </div>
  );
}

function MenuItem({
  children,
  href,
  icon,
  onClose,
}: {
  children: ReactNode;
  href?: Parameters<typeof navigateInApp>[0];
  icon: "help" | "settings";
  onClose?: () => void;
}) {
  const content = (
    <>
      <span className="grid h-6 w-6 place-items-center">
        <Icon name={icon} />
      </span>
      {children}
    </>
  );

  if (href) {
    return (
      <Link
        href={href}
        onNavigate={(event) => {
          event.preventDefault();
          navigateInApp(href);
          onClose?.();
        }}
        className="app-interactive-motion flex w-full items-center gap-3.5 px-5 py-2 text-left text-sm text-app-muted hover:bg-app-muted-surface hover:text-app-text"
      >
        {content}
      </Link>
    );
  }

  return (
    <button
      type="button"
      className="app-interactive-motion flex w-full items-center gap-3.5 px-5 py-2 text-left text-sm text-app-muted hover:bg-app-muted-surface hover:text-app-text"
    >
      {content}
    </button>
  );
}

function maskEmail(email: string) {
  const [name, domain] = email.split("@");

  if (!name || !domain) {
    return email;
  }

  const visible = name.slice(0, 1);
  return `${visible}${"*".repeat(Math.min(Math.max(name.length - 1, 4), 8))}@${domain}`;
}

function formatNotification(item: NotificationItem) {
  switch (item.type) {
    case "FOLLOWED":
      return `${item.actor?.username ?? "Someone"} followed you.`;
    case "COMMENT":
      return `${item.actor?.username ?? "Someone"} commented on your post.`;
    case "LIKE":
      return `${item.actor?.username ?? "Someone"} liked your post.`;
    case "BOOKMARK":
      return `${item.actor?.username ?? "Someone"} bookmarked your post.`;
    case "NEW_POST":
      return `${item.actor?.username ?? "A writer"} published a new post.`;
    default:
      return "You have a new notification.";
  }
}

function UserAvatar({
  className,
  iconClassName,
  src,
}: {
  className: string;
  iconClassName: string;
  src: string | null;
}) {
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        alt=""
        src={src}
        className={`${className} shrink-0 rounded-full border border-app-border object-cover`}
      />
    );
  }

  return (
    <span className={`${className} grid shrink-0 place-items-center rounded-full border border-app-border bg-app-muted-surface text-app-muted`}>
      <AvatarIcon className={iconClassName} />
    </span>
  );
}

function Icon({
  name,
}: {
  name: "bell" | "help" | "menu" | "qr" | "search" | "settings" | "sparkle" | "write" | "x";
}) {
  const shared = "h-5 w-5";

  if (name === "menu") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeLinecap="round" />
      </svg>
    );
  }

  if (name === "search") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <path
          d="m20 20-4.2-4.2m1.7-4.8a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0Z"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.7"
        />
      </svg>
    );
  }

  if (name === "write") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <path
          d="M4.5 19.5h15M6.5 16.5l.7-4.1 8.2-8.2a2 2 0 0 1 2.8 2.8L10 15.2l-3.5 1.3Z"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.6"
        />
      </svg>
    );
  }

  if (name === "bell") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <path
          d="M18 9.75a6 6 0 0 0-12 0c0 7-2.25 7.5-2.25 7.5h16.5S18 16.75 18 9.75ZM10 20h4"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.6"
        />
      </svg>
    );
  }

  if (name === "settings") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <path
          d="M12 8.25a3.75 3.75 0 1 0 0 7.5 3.75 3.75 0 0 0 0-7.5Z"
          stroke="currentColor"
          strokeWidth="1.6"
        />
        <path
          d="M19.5 12a7.8 7.8 0 0 0-.1-1.25l2-1.55-2-3.45-2.42.98A7.5 7.5 0 0 0 14.8 5.5L14.45 3h-4.9L9.2 5.5a7.5 7.5 0 0 0-2.18 1.23L4.6 5.75l-2 3.45 2 1.55a7.8 7.8 0 0 0 0 2.5l-2 1.55 2 3.45 2.42-.98A7.5 7.5 0 0 0 9.2 18.5l.35 2.5h4.9l.35-2.5a7.5 7.5 0 0 0 2.18-1.23l2.42.98 2-3.45-2-1.55c.07-.4.1-.82.1-1.25Z"
          stroke="currentColor"
          strokeLinejoin="round"
          strokeWidth="1.4"
        />
      </svg>
    );
  }

  if (name === "help") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6" />
        <path
          d="M9.75 9.25A2.35 2.35 0 0 1 12.2 7c1.35 0 2.3.85 2.3 2.05 0 1.05-.62 1.62-1.45 2.18-.72.5-1.05.9-1.05 1.77M12 16.8h.01"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.7"
        />
      </svg>
    );
  }

  if (name === "sparkle") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <path
          d="M12 3.5 13.8 9l5.7 1.8-5.7 1.8L12 18l-1.8-5.4-5.7-1.8L10.2 9 12 3.5Z"
          fill="currentColor"
        />
      </svg>
    );
  }

  if (name === "x") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <path
          d="M6 6l12 12M18 6 6 18"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.7"
        />
      </svg>
    );
  }

  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
      <path
        d="M5 5h5v5H5V5Zm9 0h5v5h-5V5ZM5 14h5v5H5v-5Zm9 0h2.5v2.5H14V14Zm5 0v5h-2.5v-2.5H19Z"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.5"
      />
    </svg>
  );
}

function AvatarIcon({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" className={className} fill="currentColor">
      <circle cx="24" cy="17" r="10" opacity="0.3" />
      <path d="M7 42c2.5-11.5 8.8-17 17-17s14.5 5.5 17 17H7Z" opacity="0.3" />
    </svg>
  );
}
