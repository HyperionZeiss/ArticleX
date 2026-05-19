"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { CSSProperties, ChangeEvent, FormEvent, ReactNode } from "react";
import { useAuth } from "@/app/components/auth-provider";
import { PostCard, extractFirstImage } from "@/app/components/post-card";
import { apiRequest, ApiError } from "@/app/lib/api-client";
import {
  APP_NAVIGATE_EVENT,
  SEARCH_EVENT,
  TOGGLE_NAV_EVENT,
  navigateInApp,
  type AppNavigationDetail,
  type AppRoute,
} from "@/app/lib/app-navigation";
import { useI18n } from "@/app/lib/i18n";
import type {
  ApiListResponse,
  AuthUser,
  BookmarkItem,
  PostSummary,
  PublicUser,
  ReadHistoryItem,
  ResponseItem,
} from "@/app/lib/types";

type FeedMode = "trending" | "following";
type AppView = "home" | "library" | "profile" | "settings" | "stats";

export const FOLLOWING_UPDATED_EVENT = "articlex:following-updated";

interface UploadedProfileMedia {
  url: string;
  resourceType: "image" | "video";
}

interface FollowingListItem {
  createdAt: string;
  following: PublicUser;
}

const RECOMMENDED_TOPICS = [
  "Artificial Intelligence",
  "Coder",
  "Developer",
  "Programming",
  "DevOps",
  "DataScience",
  "Tech",
  "DataCenter",
  "Cloud",
  "Blockchain",
];

interface InteractionState {
  liked: boolean;
  bookmarked: boolean;
}

export function HomeScreen({
  initialFeedMode = "trending",
  initialView = "home",
}: {
  initialFeedMode?: FeedMode;
  initialView?: AppView;
}) {
  const { authRequest, isHydrated, signOut, updateUser, user } = useAuth();
  const { t } = useI18n();

  const [activeView, setActiveView] = useState<AppView>(initialView);
  const [feedMode, setFeedMode] = useState<FeedMode>(initialFeedMode);
  const [isNavOpen, setIsNavOpen] = useState(false);
  const [posts, setPosts] = useState<PostSummary[]>([]);
  const [profilePosts, setProfilePosts] = useState<PostSummary[]>([]);
  const [isLoadingFeed, setIsLoadingFeed] = useState(false);
  const [isLoadingProfilePosts, setIsLoadingProfilePosts] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [profilePostsError, setProfilePostsError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [isProfileEditorOpen, setIsProfileEditorOpen] = useState(false);
  const [openStoryMenuPostId, setOpenStoryMenuPostId] = useState<string | null>(null);
  const [deletingPostId, setDeletingPostId] = useState<string | null>(null);
  const [accountAction, setAccountAction] = useState<"deactivate" | "delete" | null>(null);
  const [activeTopic, setActiveTopic] = useState("");

  const [interactionByPostId, setInteractionByPostId] = useState<Record<string, InteractionState>>({});
  const [activeAction, setActiveAction] = useState<string | null>(null);

  const applyRoute = useCallback((path: string, search = "") => {
    setSearchQuery("");
    const topic = new URLSearchParams(search).get("topic")?.trim() ?? "";
    setActiveTopic(path === "/" ? topic : "");

    if (path === "/library") {
      setActiveView("library");
      return;
    }

    if (path === "/profile") {
      setActiveView("profile");
      return;
    }

    if (path === "/settings") {
      setActiveView("settings");
      return;
    }

    if (path === "/stats") {
      setActiveView("stats");
      return;
    }

    setActiveView("home");
    setFeedMode(path === "/following" ? "following" : "trending");
  }, []);

  const normalizePost = useCallback((post: PostSummary): PostSummary => {
    if (post.tags) {
      return post;
    }

    return {
      ...post,
      tags: post.postTags?.map((item) => item.tag) ?? [],
    };
  }, []);

  const loadInteractions = useCallback(
    async (items: PostSummary[]) => {
      if (!user || items.length === 0) {
        setInteractionByPostId({});
        return;
      }

      const entries = await Promise.all(
        items.map(async (post) => {
          try {
            const state = await authRequest<InteractionState>(
              `/interactions/posts/${post.id}/me-state`,
            );
            return [post.id, state] as const;
          } catch {
            return [post.id, { liked: false, bookmarked: false }] as const;
          }
        }),
      );

      setInteractionByPostId(Object.fromEntries(entries));
    },
    [authRequest, user],
  );

  const applyPosts = useCallback(
    async (items: PostSummary[]) => {
      const normalized = items.map(normalizePost);
      setPosts(normalized);
      await loadInteractions(normalized);
    },
    [loadInteractions, normalizePost],
  );

  const loadFeed = useCallback(
    async (mode: FeedMode, topic = activeTopic) => {
      setFeedError(null);
      setIsLoadingFeed(true);

      try {
        let response: ApiListResponse<PostSummary>;

        if (mode === "trending") {
          const topicFilter = topic.trim();
          const topicQuery = topicFilter ? `&tag=${encodeURIComponent(topicFilter)}` : "";
          response = await apiRequest<ApiListResponse<PostSummary>>(
            `/posts/posts?status=PUBLISHED&limit=12&page=1${topicQuery}`,
          );
        } else {
          response = await authRequest<ApiListResponse<PostSummary>>(
            "/feed/following?limit=12&page=1",
          );
        }

        await applyPosts(response.items);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          setFeedError("Sign in to access this feed.");
        } else {
          setFeedError(
            error instanceof Error ? error.message : "Unable to load feed right now.",
          );
        }
      } finally {
        setIsLoadingFeed(false);
      }
    },
    [activeTopic, applyPosts, authRequest],
  );

  const searchPosts = useCallback(
    async (query: string) => {
      const cleanQuery = query.trim();
      setSearchQuery(cleanQuery);
      setActiveTopic("");

      if (cleanQuery.length < 2) {
        await loadFeed(feedMode, "");
        return;
      }

      setFeedError(null);
      setIsLoadingFeed(true);

      try {
        const response = await apiRequest<ApiListResponse<PostSummary>>(
          `/posts/posts/search?q=${encodeURIComponent(cleanQuery)}&limit=12&page=1`,
        );
        await applyPosts(response.items);
      } catch (error) {
        setFeedError(error instanceof Error ? error.message : "Search failed.");
      } finally {
        setIsLoadingFeed(false);
      }
    },
    [applyPosts, feedMode, loadFeed],
  );

  const loadProfilePosts = useCallback(async () => {
    if (!user) {
      setProfilePosts([]);
      return;
    }

    setProfilePostsError(null);
    setIsLoadingProfilePosts(true);

    try {
      const [publishedResponse, draftResponse] = await Promise.all([
        authRequest<ApiListResponse<PostSummary>>(
          `/posts/posts?authorId=${encodeURIComponent(user.id)}&status=PUBLISHED&limit=30&page=1`,
        ),
        authRequest<ApiListResponse<PostSummary>>(
          `/posts/posts?authorId=${encodeURIComponent(user.id)}&status=DRAFT&limit=30&page=1`,
        ),
      ]);

      const postById = new Map<string, PostSummary>();
      [...publishedResponse.items, ...draftResponse.items].forEach((post) => {
        postById.set(post.id, normalizePost(post));
      });

      setProfilePosts(
        [...postById.values()].sort((left, right) => {
          const leftDate = new Date(left.updatedAt ?? left.publishedAt ?? left.createdAt).getTime();
          const rightDate = new Date(right.updatedAt ?? right.publishedAt ?? right.createdAt).getTime();
          return rightDate - leftDate;
        }),
      );
    } catch (error) {
      setProfilePostsError(
        error instanceof Error ? error.message : "Unable to load your stories.",
      );
    } finally {
      setIsLoadingProfilePosts(false);
    }
  }, [authRequest, normalizePost, user]);

  useEffect(() => {
    if (!isHydrated || activeView !== "home") {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      void loadFeed(feedMode);
    }, 0);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [activeTopic, activeView, feedMode, isHydrated, loadFeed, searchPosts, user?.id]);

  useEffect(() => {
    if (!isHydrated || activeView !== "profile") {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      void loadProfilePosts();
    }, 0);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [activeView, isHydrated, loadProfilePosts]);

  useEffect(() => {
    const onNavigate = (event: Event) => {
      const detail = (event as CustomEvent<AppNavigationDetail>).detail;
      applyRoute(detail.path, detail.search);
      window.scrollTo({ top: 0, behavior: "smooth" });
    };

    const onPopState = () => {
      applyRoute(window.location.pathname, window.location.search);
    };

    const initialRouteTimeout = window.setTimeout(() => {
      applyRoute(window.location.pathname, window.location.search);
    }, 0);

    window.addEventListener(APP_NAVIGATE_EVENT, onNavigate);
    window.addEventListener("popstate", onPopState);

    return () => {
      window.clearTimeout(initialRouteTimeout);
      window.removeEventListener(APP_NAVIGATE_EVENT, onNavigate);
      window.removeEventListener("popstate", onPopState);
    };
  }, [applyRoute]);

  const handleTopicSelect = useCallback((topic: string) => {
    const cleanTopic = topic.trim();
    if (!cleanTopic) {
      return;
    }

    navigateInApp("/", `?topic=${encodeURIComponent(cleanTopic)}`);
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const syncNavWithViewport = () => {
      setIsNavOpen(media.matches);
    };

    syncNavWithViewport();
    media.addEventListener("change", syncNavWithViewport);

    return () => {
      media.removeEventListener("change", syncNavWithViewport);
    };
  }, []);

  useEffect(() => {
    const onSearch = (event: Event) => {
      const query = (event as CustomEvent<string>).detail ?? "";
      setActiveView("home");
      void searchPosts(query);
    };

    const onToggleNav = () => {
      setIsNavOpen((current) => !current);
    };

    window.addEventListener(SEARCH_EVENT, onSearch);
    window.addEventListener(TOGGLE_NAV_EVENT, onToggleNav);

    return () => {
      window.removeEventListener(SEARCH_EVENT, onSearch);
      window.removeEventListener(TOGGLE_NAV_EVENT, onToggleNav);
    };
  }, [searchPosts]);

  async function handleToggleLike(postId: string, liked: boolean) {
    if (!user) {
      setFeedError("Sign in to react to posts.");
      return;
    }

    const actionKey = `like:${postId}`;
    setActiveAction(actionKey);

    try {
      await authRequest(`/interactions/posts/${postId}/likes`, {
        method: liked ? "DELETE" : "POST",
      });

      setInteractionByPostId((current) => ({
        ...current,
        [postId]: {
          liked: !liked,
          bookmarked: current[postId]?.bookmarked ?? false,
        },
      }));

      setPosts((current) =>
        current.map((post) =>
          post.id === postId
            ? {
                ...post,
                _count: {
                  ...post._count,
                  likes: Math.max(0, post._count.likes + (liked ? -1 : 1)),
                },
              }
            : post,
        ),
      );
    } catch (error) {
      setFeedError(error instanceof Error ? error.message : "Unable to update likes.");
    } finally {
      setActiveAction(null);
    }
  }

  async function handleToggleBookmark(postId: string, bookmarked: boolean) {
    if (!user) {
      setFeedError("Sign in to bookmark posts.");
      return;
    }

    const actionKey = `bookmark:${postId}`;
    setActiveAction(actionKey);

    try {
      await authRequest(`/interactions/posts/${postId}/bookmarks`, {
        method: bookmarked ? "DELETE" : "POST",
      });

      setInteractionByPostId((current) => ({
        ...current,
        [postId]: {
          liked: current[postId]?.liked ?? false,
          bookmarked: !bookmarked,
        },
      }));

      setPosts((current) =>
        current.map((post) =>
          post.id === postId
            ? {
                ...post,
                _count: {
                  ...post._count,
                  bookmarks: Math.max(0, post._count.bookmarks + (bookmarked ? -1 : 1)),
                },
              }
            : post,
        ),
      );
    } catch (error) {
      setFeedError(error instanceof Error ? error.message : "Unable to update bookmarks.");
    } finally {
      setActiveAction(null);
    }
  }

  async function handleDeleteStory(postId: string) {
    if (!window.confirm("Delete this story?")) {
      return;
    }

    setDeletingPostId(postId);
    setProfilePostsError(null);

    try {
      await authRequest(`/posts/posts/${postId}`, {
        method: "DELETE",
      });

      setProfilePosts((current) => current.filter((post) => post.id !== postId));
      setPosts((current) => current.filter((post) => post.id !== postId));
      setOpenStoryMenuPostId(null);
    } catch (error) {
      setProfilePostsError(error instanceof Error ? error.message : "Could not delete story.");
    } finally {
      setDeletingPostId(null);
    }
  }

  const trendingPosts = useMemo(
    () =>
      [...posts]
        .sort(
          (left, right) =>
            right._count.likes +
            right._count.comments +
            right._count.bookmarks -
            (left._count.likes + left._count.comments + left._count.bookmarks),
        )
        .slice(0, 4),
    [posts],
  );

  const handleProfileSaved = useCallback(
    (nextUser: AuthUser) => {
      updateUser(nextUser);
      setPosts((currentPosts) =>
        currentPosts.map((post) =>
          post.author.id === nextUser.id
            ? {
                ...post,
                author: {
                  ...post.author,
                  avatar: nextUser.avatar,
                  bio: nextUser.bio,
                  username: nextUser.username,
                },
              }
            : post,
        ),
      );
      setProfilePosts((currentPosts) =>
        currentPosts.map((post) =>
          post.author.id === nextUser.id
            ? {
                ...post,
                author: {
                  ...post.author,
                  avatar: nextUser.avatar,
                  bio: nextUser.bio,
                  username: nextUser.username,
                },
              }
            : post,
        ),
      );
    },
    [updateUser],
  );

  const layoutStyle = {
    "--nav-column": isNavOpen ? "14rem" : "0rem",
  } as CSSProperties;

  return (
    <>
      <div
      style={layoutStyle}
      className={`app-layout-motion grid grid-cols-1 lg:justify-center lg:gap-x-10 lg:px-8 xl:gap-x-12 xl:px-10 2xl:gap-x-16 ${
        activeView === "settings"
          ? "h-[calc(100vh-4rem)] min-h-0 overflow-hidden"
          : "min-h-[calc(100vh-4rem)]"
      } ${
        activeView === "library"
          ? "lg:grid-cols-[var(--nav-column)_minmax(0,48rem)]"
          : activeView === "stats"
            ? "lg:grid-cols-[var(--nav-column)_minmax(0,74rem)]"
          : activeView === "settings"
            ? "lg:grid-cols-[var(--nav-column)_minmax(0,48rem)] xl:grid-cols-[var(--nav-column)_minmax(0,48rem)_22rem]"
          : activeView === "profile"
            ? "lg:grid-cols-[var(--nav-column)_minmax(0,48rem)] xl:grid-cols-[var(--nav-column)_minmax(0,48rem)_22rem]"
          : "lg:grid-cols-[var(--nav-column)_minmax(0,48rem)] xl:grid-cols-[var(--nav-column)_minmax(0,48rem)_22rem]"
      }`}
    >
      {isNavOpen ? (
        <button
          type="button"
          aria-label="Close navigation"
          className="app-panel-motion fixed inset-0 top-16 z-20 bg-black/20 lg:hidden"
          onClick={() => {
            setIsNavOpen(false);
          }}
        />
      ) : null}

      <LeftRail
        activeView={activeView}
        isOpen={isNavOpen}
        userName={user?.username}
        activeMode={feedMode}
      />

      {activeView === "library" ? (
        <LibraryView userName={user?.username ?? "Guest"} />
      ) : activeView === "stats" ? (
        <StatsView />
      ) : activeView === "settings" ? (
        <>
          <SettingsView
            email={user?.email ?? "guest@example.com"}
            onEditProfile={() => {
              setIsProfileEditorOpen(true);
            }}
            onOpenAccountAction={setAccountAction}
            userAvatar={user?.avatar ?? null}
            userName={user?.username ?? "Guest"}
          />
          <SettingsRail />
        </>
      ) : activeView === "profile" ? (
        <>
          <ProfileView
            deletingPostId={deletingPostId}
            isLoadingPosts={isLoadingProfilePosts}
            onDeleteStory={handleDeleteStory}
            onToggleStoryMenu={(postId) => {
              setOpenStoryMenuPostId((current) => (current === postId ? null : postId));
            }}
            openStoryMenuPostId={openStoryMenuPostId}
            posts={profilePosts}
            postsError={profilePostsError}
            userAvatar={user?.avatar ?? null}
            userBio={user?.bio ?? null}
            userName={user?.username ?? "Guest"}
          />
          <ProfileRail
            onEditProfile={() => {
              setIsProfileEditorOpen(true);
            }}
            userAvatar={user?.avatar ?? null}
            userBio={user?.bio ?? null}
            userName={user?.username ?? "Guest"}
          />
        </>
      ) : (
        <>
          <section className="min-w-0 border-r border-app-border px-5 py-10 sm:px-8 lg:px-12">
            <div className="border-b border-app-border">
              <div className="flex items-center gap-8">
                <TabButton
                  active={!searchQuery && !activeTopic && feedMode !== "following"}
                  onClick={() => {
                    navigateInApp("/");
                  }}
                >
                  {t("forYou")}
                </TabButton>
              </div>
            </div>

            {searchQuery ? (
              <div className="mt-6 flex items-center justify-between gap-4 border-b border-app-border pb-5 text-sm text-app-muted">
                <span>Search results for &quot;{searchQuery}&quot;</span>
                <button
                  type="button"
                  className="font-semibold text-app-text"
                  onClick={() => {
                    setSearchQuery("");
                    navigateInApp("/");
                  }}
                >
                  Clear
                </button>
              </div>
            ) : null}

            {!searchQuery && activeTopic ? (
              <div className="mt-6 flex items-center justify-between gap-4 border-b border-app-border pb-5 text-sm text-app-muted">
                <span>
                  Topic: <span className="font-semibold text-app-text">{activeTopic}</span>
                </span>
                <button
                  type="button"
                  className="font-semibold text-app-text"
                  onClick={() => {
                    navigateInApp("/");
                  }}
                >
                  Clear
                </button>
              </div>
            ) : null}

            {feedError ? (
              <p className="mt-6 border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                {feedError}
              </p>
            ) : null}

            {isLoadingFeed ? (
              <div className="divide-y divide-app-border">
                {Array.from({ length: 3 }).map((_, index) => (
                  <div key={`skeleton-${index}`} className="py-8">
                    <div className="h-4 w-48 animate-pulse bg-app-muted-surface" />
                    <div className="mt-5 h-7 w-4/5 animate-pulse bg-app-muted-surface" />
                    <div className="mt-3 h-4 w-3/5 animate-pulse bg-app-muted-surface" />
                  </div>
                ))}
              </div>
            ) : posts.length > 0 ? (
              <div>
                {posts.map((post) => (
                  <PostCard
                    key={post.id}
                    post={post}
                    isAuthenticated={Boolean(user)}
                    interactionState={interactionByPostId[post.id]}
                    onToggleLike={handleToggleLike}
                    onToggleBookmark={handleToggleBookmark}
                    onTopicSelect={handleTopicSelect}
                    activeAction={activeAction}
                  />
                ))}
              </div>
            ) : (
              <div className="py-16 text-center text-app-muted">
                No published posts yet.
              </div>
            )}
          </section>

          <RightRail
            activeTopic={activeTopic}
            onTopicSelect={handleTopicSelect}
            trendingPosts={trendingPosts}
          />
        </>
      )}
      </div>

      {isProfileEditorOpen ? (
        <ProfileEditorModal
          authRequest={authRequest}
          onClose={() => {
            setIsProfileEditorOpen(false);
          }}
          onSaved={handleProfileSaved}
          user={user}
        />
      ) : null}

      {accountAction ? (
        <AccountActionModal
          action={accountAction}
          authRequest={authRequest}
          email={user?.email ?? ""}
          onClose={() => {
            setAccountAction(null);
          }}
          onSignedOut={() => {
            void signOut();
          }}
        />
      ) : null}
    </>
  );
}

export function LeftRail({
  activeView,
  activeMode,
  isOpen,
  userName,
}: {
  activeView: AppView;
  activeMode: FeedMode;
  isOpen: boolean;
  userName?: string;
}) {
  const { authRequest, user } = useAuth();
  const { t } = useI18n();
  const [followingUsers, setFollowingUsers] = useState<PublicUser[]>([]);

  const loadFollowingUsers = useCallback(async () => {
    if (!user) {
      return;
    }

    try {
      const response = await authRequest<ApiListResponse<FollowingListItem>>(
        `/users/${user.id}/following?limit=5&page=1`,
      );
      setFollowingUsers(response.items.map((item) => item.following));
    } catch {
      setFollowingUsers([]);
    }
  }, [authRequest, user]);

  const visibleFollowingUsers = user ? followingUsers : [];

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      void loadFollowingUsers();
    }, 0);

    window.addEventListener(FOLLOWING_UPDATED_EVENT, loadFollowingUsers);
    return () => {
      window.clearTimeout(timeoutId);
      window.removeEventListener(FOLLOWING_UPDATED_EVENT, loadFollowingUsers);
    };
  }, [loadFollowingUsers]);

  return (
    <div className="contents lg:block">
      <aside
        aria-hidden={!isOpen}
        className={`app-panel-motion fixed left-0 top-16 z-30 h-[calc(100vh-4rem)] w-72 border-r border-app-border bg-app-surface px-7 py-10 shadow-xl lg:fixed lg:left-12 lg:top-16 lg:z-10 lg:w-[17rem] lg:border-r-0 lg:bg-transparent lg:px-0 lg:shadow-none lg:will-change-transform ${
          isOpen
            ? "translate-x-0 opacity-100 lg:pointer-events-auto lg:-translate-x-6 lg:opacity-100 lg:shadow-none"
            : "-translate-x-full opacity-0 lg:pointer-events-none lg:-translate-x-[calc(100%+1rem)] lg:opacity-0"
        }`}
      >
        <nav className="space-y-2">
          <RailButton active={activeView === "home" && activeMode === "trending"} href="/" icon="home">
            {t("home")}
          </RailButton>
          <RailButton active={activeView === "library"} href="/library" icon="library">
            {t("library")}
          </RailButton>
          <RailButton active={activeView === "profile"} href="/profile" icon="profile">
            {t("profile")}
          </RailButton>
          <RailButton active={activeView === "stats"} href="/stats" icon="stats">
            {t("stats")}
          </RailButton>
        </nav>

        <div className="my-8 border-t border-app-border" />

        <RailButton active={activeView === "home" && activeMode === "following"} href="/following" icon="following">
          {t("following")}
        </RailButton>

        {visibleFollowingUsers.length > 0 ? (
          <div className="mt-4 space-y-1.5 pl-1">
            {visibleFollowingUsers.map((followingUser) => (
              <Link
                key={followingUser.id}
                href={`/users/${encodeURIComponent(followingUser.username)}`}
                className="app-interactive-motion flex w-full items-center gap-3 rounded-full px-2 py-2 text-left text-sm text-app-muted hover:bg-black/[0.04] hover:text-app-text"
              >
                <UserAvatar
                  className="h-7 w-7 shrink-0 border-app-border bg-white"
                  iconClassName="h-5 w-5"
                  src={followingUser.avatar}
                />
                <span className="min-w-0 truncate">{followingUser.username}</span>
              </Link>
            ))}
          </div>
        ) : null}

        {userName ? (
          <div className="mt-8 border-t border-app-border pt-6 text-sm text-app-muted">
            <p className="font-semibold text-app-text">{userName}</p>
            <p className="mt-1">{t("signedIn")}</p>
          </div>
        ) : null}
      </aside>
    </div>
  );
}

type LibraryTab = "read" | "saved" | "responses";
type ProfileTab = "home" | "about";

function LibraryView({ userName }: { userName: string }) {
  const { authRequest, user } = useAuth();
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<LibraryTab>("read");
  const [readItems, setReadItems] = useState<ReadHistoryItem[]>([]);
  const [savedItems, setSavedItems] = useState<BookmarkItem[]>([]);
  const [responseItems, setResponseItems] = useState<ResponseItem[]>([]);
  const [isLoadingLibrary, setIsLoadingLibrary] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);

  const tabs: Array<{ id: LibraryTab; label: string }> = [
    { id: "read", label: t("yourLists") },
    { id: "saved", label: t("savedLists") },
    { id: "responses", label: t("responsesOnly") },
  ];

  const loadLibrary = useCallback(async () => {
    if (!user) {
      setReadItems([]);
      setSavedItems([]);
      setResponseItems([]);
      return;
    }

    setIsLoadingLibrary(true);
    setLibraryError(null);

    try {
      const [readResponse, savedResponse, responsesResponse] = await Promise.all([
        authRequest<ApiListResponse<ReadHistoryItem>>("/interactions/me/read-history?limit=30&page=1"),
        authRequest<ApiListResponse<BookmarkItem>>("/interactions/me/bookmarks?limit=30&page=1"),
        authRequest<ApiListResponse<ResponseItem>>("/interactions/me/responses?limit=30&page=1"),
      ]);

      setReadItems(readResponse.items);
      setSavedItems(savedResponse.items);
      setResponseItems(responsesResponse.items);
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : "Unable to load library.");
    } finally {
      setIsLoadingLibrary(false);
    }
  }, [authRequest, user]);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      void loadLibrary();
    }, 0);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [loadLibrary]);

  return (
    <section className="min-w-0 px-5 py-16 sm:px-8 lg:px-12">
      <h1 className="text-5xl font-extrabold leading-tight text-app-text">{t("yourLibrary")}</h1>

      <div className="mt-10 border-b border-app-border">
        <div className="flex gap-8 overflow-x-auto">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`app-interactive-motion shrink-0 border-b py-4 text-sm ${
                activeTab === tab.id
                  ? "border-app-text font-semibold text-app-text"
                  : "border-transparent text-app-muted hover:text-app-text"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {libraryError ? (
        <p className="mt-8 rounded-sm border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {libraryError}
        </p>
      ) : null}

      {isLoadingLibrary ? (
        <p className="py-16 text-center text-sm text-app-muted">Loading library...</p>
      ) : null}

      {!isLoadingLibrary && activeTab === "read" ? (
        readItems.length > 0 ? (
          <LibraryPostList
            items={readItems.map((item) => ({
              dateLabel: `Read ${formatRelativeStoryTime(item.readAt)}`,
              id: item.id,
              post: item.post,
            }))}
          />
        ) : (
          <ReadingListCard userName={userName} className="mt-9" />
        )
      ) : null}

      {!isLoadingLibrary && activeTab === "saved" ? (
        savedItems.length > 0 ? (
          <LibraryPostList
            items={savedItems.map((item) => ({
              dateLabel: `Saved ${formatRelativeStoryTime(item.createdAt)}`,
              id: item.id,
              post: item.post,
            }))}
          />
        ) : (
          <LibraryEmptyState title="No saved posts yet." body="Saved posts will appear here." />
        )
      ) : null}

      {!isLoadingLibrary && activeTab === "responses" ? (
        responseItems.length > 0 ? (
          <LibraryResponseList items={responseItems} />
        ) : (
          <LibraryEmptyState title="No responses yet." body="Your post responses will appear here." />
        )
      ) : null}
    </section>
  );
}

function LibraryPostList({
  items,
}: {
  items: Array<{
    dateLabel: string;
    id: string;
    post: PostSummary;
  }>;
}) {
  return (
    <div className="mt-8 divide-y divide-app-border">
      {items.map(({ dateLabel, id, post }) => {
        const thumbnail = extractFirstImage(post.content);

        return (
          <article key={id} className="py-7">
            <div className="flex items-start gap-6">
              <div className="min-w-0 flex-1">
                <Link
                  href={`/users/${encodeURIComponent(post.author.username)}`}
                  className="app-interactive-motion flex w-fit max-w-full items-center gap-2 text-sm text-app-muted hover:text-app-text"
                >
                  <UserAvatar className="h-6 w-6" iconClassName="h-5 w-5" src={post.author.avatar} />
                  <span className="truncate">By {post.author.username}</span>
                </Link>

                <Link href={`/posts/${post.slug}`} className="group mt-3 block">
                  <h2 className="line-clamp-2 text-2xl font-extrabold leading-tight text-app-text group-hover:underline">
                    {post.title}
                  </h2>
                  <p className="mt-2 line-clamp-2 text-base leading-relaxed text-app-muted">
                    {post.excerpt ?? extractStoryPreview(post.content)}
                  </p>
                </Link>

                <div className="mt-4 flex flex-wrap items-center gap-3 text-sm text-app-muted">
                  <span>{dateLabel}</span>
                  <span>{post._count.likes} likes</span>
                  <span>{post._count.comments} responses</span>
                </div>
              </div>

              {thumbnail ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={thumbnail.src}
                  alt={thumbnail.alt}
                  className="hidden h-28 w-40 shrink-0 rounded-sm object-cover sm:block"
                />
              ) : null}
            </div>
          </article>
        );
      })}
    </div>
  );
}

function LibraryResponseList({ items }: { items: ResponseItem[] }) {
  return (
    <div className="mt-8 divide-y divide-app-border">
      {items.map((item) => (
        <article key={item.id} className="py-7">
          <Link href={`/posts/${item.post.slug}`} className="group block">
            <h2 className="line-clamp-2 text-2xl font-extrabold leading-tight text-app-text group-hover:underline">
              {item.post.title}
            </h2>
            <p className="mt-3 line-clamp-3 text-base leading-relaxed text-app-muted">{item.content}</p>
          </Link>
          <p className="mt-4 text-sm text-app-muted">{formatRelativeStoryTime(item.createdAt)}</p>
        </article>
      ))}
    </div>
  );
}

function LibraryEmptyState({ body, title }: { body: string; title: string }) {
  return (
    <div className="grid min-h-[18rem] place-items-center text-center">
      <div>
        <p className="text-base font-semibold text-app-text">{title}</p>
        <p className="mt-2 text-sm text-app-muted">{body}</p>
      </div>
    </div>
  );
}

function StatsView() {
  const { authRequest, user } = useAuth();
  const { t } = useI18n();
  const [stats, setStats] = useState({
    followers: 0,
    reads: 0,
    subscribers: 0,
    views: 0,
  });
  const [periodStart, setPeriodStart] = useState<string | null>(null);
  const [isLoadingStats, setIsLoadingStats] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) {
      return;
    }

    let isMounted = true;

    void Promise.resolve()
      .then(() => {
        if (!isMounted) {
          return null;
        }

        setIsLoadingStats(true);
        setStatsError(null);
        return authRequest<{
          period: {
            end: string;
            start: string;
          };
          stats: {
            followers: number;
            reads: number;
            subscribers: number;
            views: number;
          };
        }>("/interactions/me/stats");
      })
      .then((response) => {
        if (!isMounted || !response) {
          return;
        }

        setStats(response.stats);
        setPeriodStart(response.period.start);
      })
      .catch((error: unknown) => {
        if (!isMounted) {
          return;
        }

        setStatsError(error instanceof Error ? error.message : "Unable to load stats.");
      })
      .finally(() => {
        if (isMounted) {
          setIsLoadingStats(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [authRequest, user]);

  const displayedStats = user
    ? stats
    : {
        followers: 0,
        reads: 0,
        subscribers: 0,
        views: 0,
      };

  const metrics = [
    { label: "Views", value: displayedStats.views },
    { label: "Reads", value: displayedStats.reads },
    { label: "Followers", value: displayedStats.followers },
    { label: "Subscribers", value: displayedStats.subscribers },
  ];
  const periodLabel = user && periodStart
    ? `${new Date(periodStart).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })} - Today (UTC)`
    : "This month";

  return (
    <section className="min-w-0 px-5 py-16 sm:px-8 lg:px-12">
      <h1 className="text-5xl font-extrabold leading-tight text-app-text">{t("stats")}</h1>

      <div className="mt-10 border-b border-app-border">
        <div className="flex gap-8 overflow-x-auto">
          {[t("stories"), t("audience")].map((tab, index) => (
            <button
              key={tab}
              type="button"
              className={`app-interactive-motion shrink-0 border-b py-4 text-sm ${
                index === 0
                  ? "border-app-text font-semibold text-app-text"
                  : "border-transparent text-app-muted hover:text-app-text"
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-12 flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-2xl font-extrabold leading-tight text-app-text">Monthly</h2>
          <p className="mt-3 text-sm text-app-muted">{periodLabel} - Updated live</p>
          {statsError ? <p className="mt-2 text-sm text-red-500">{statsError}</p> : null}
        </div>

        <button
          type="button"
          className="app-interactive-motion inline-flex h-12 w-fit items-center gap-10 rounded-full border border-app-border px-5 text-sm text-app-text hover:border-app-text"
        >
          May 2026
          <SmallIcon name="chevron-down" />
        </button>
      </div>

      <div className="mt-10 grid grid-cols-2 gap-x-8 gap-y-7 sm:grid-cols-4">
        {metrics.map((metric) => (
          <div key={metric.label}>
            <p className="text-center text-4xl font-extrabold leading-none text-app-text">
              {isLoadingStats ? "..." : metric.value}
            </p>
            <p className="mt-3 flex items-center justify-center gap-1.5 text-sm text-app-text">
              {metric.label}
            </p>
          </div>
        ))}
      </div>

      <div className="mt-12">
        <div className="relative h-[17rem] border-b border-l border-app-border sm:h-[21rem]">
          <span className="absolute -left-3 top-0 text-xs text-app-muted">1</span>
          <span className="absolute -bottom-2 -left-3 text-xs text-app-muted">0</span>

          <div className="grid h-full grid-cols-7">
            {Array.from({ length: 7 }).map((_, index) => (
              <div key={index} className="border-r border-app-border" />
            ))}
          </div>

          <div className="absolute inset-x-0 bottom-0 h-0.5 bg-app-accent" />
        </div>

        <div className="mt-3 flex justify-between text-xs text-app-muted">
          <span>May 1</span>
          <span>May 8</span>
        </div>
      </div>
    </section>
  );
}

export function ProfileView({
  deletingPostId,
  emptyMessage = "You have not written any stories yet.",
  isOwnProfile = true,
  isLoadingPosts,
  onDeleteStory,
  onToggleStoryMenu,
  openStoryMenuPostId,
  posts,
  postsError,
  userAvatar,
  userBio,
  userName,
}: {
  deletingPostId: string | null;
  emptyMessage?: string;
  isOwnProfile?: boolean;
  isLoadingPosts: boolean;
  onDeleteStory?: (postId: string) => void;
  onToggleStoryMenu?: (postId: string) => void;
  openStoryMenuPostId: string | null;
  posts: PostSummary[];
  postsError: string | null;
  userAvatar: string | null;
  userBio: string | null;
  userName: string;
}) {
  const { t } = useI18n();
  const [activeProfileTab, setActiveProfileTab] = useState<ProfileTab>("home");
  const profileTabs: Array<{ id: ProfileTab; label: string }> = [
    { id: "home", label: "Home" },
    { id: "about", label: t("about") },
  ];

  return (
    <section className="h-full min-h-0 min-w-0 overflow-y-auto overscroll-contain border-r border-app-border px-5 py-16 sm:px-8 lg:px-12">
      <h1 className="min-w-0 truncate text-5xl font-extrabold leading-tight text-app-text">
        {userName}
      </h1>

      <div className="mt-8 flex items-center gap-5 border-b border-app-border pb-8 xl:hidden">
        <UserAvatar
          className="h-20 w-20"
          iconClassName="h-16 w-16"
          src={userAvatar}
        />
        <div className="min-w-0">
          <p className="truncate text-lg font-bold text-app-text">{userName}</p>
          {userBio ? (
            <p className="mt-2 line-clamp-2 text-sm leading-6 text-app-muted">{userBio}</p>
          ) : (
            <p className="mt-2 text-sm text-app-muted">No bio yet.</p>
          )}
        </div>
      </div>

      <div className="mt-10 border-b border-app-border">
        <div className="flex gap-8 overflow-x-auto">
          {profileTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveProfileTab(tab.id)}
              className={`app-interactive-motion shrink-0 border-b py-4 text-sm ${
                activeProfileTab === tab.id
                  ? "border-app-text font-semibold text-app-text"
                  : "border-transparent text-app-muted hover:text-app-text"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {activeProfileTab === "home" ? (
        <>
          {postsError ? (
            <p className="mt-8 border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              {postsError}
            </p>
          ) : null}

          {isLoadingPosts ? (
            <div className="divide-y divide-app-border">
              {Array.from({ length: 2 }).map((_, index) => (
                <div key={`profile-post-skeleton-${index}`} className="py-9">
                  <div className="h-8 w-2/5 animate-pulse bg-app-muted-surface" />
                  <div className="mt-4 h-5 w-3/4 animate-pulse bg-app-muted-surface" />
                  <div className="mt-7 h-4 w-24 animate-pulse bg-app-muted-surface" />
                </div>
              ))}
            </div>
          ) : posts.length > 0 ? (
            <div className="divide-y divide-app-border">
              {posts.map((post) => (
                <ProfileStoryItem
                  key={post.id}
                  deletingPostId={deletingPostId}
                  isMenuOpen={openStoryMenuPostId === post.id}
                  isOwnProfile={isOwnProfile}
                  onDeleteStory={onDeleteStory}
                  onToggleMenu={onToggleStoryMenu}
                  post={post}
                />
              ))}
            </div>
          ) : (
            <div className="py-16 text-center text-app-muted">
              <p>{emptyMessage}</p>
              {isOwnProfile ? (
                <Link
                  href="/write"
                  className="app-interactive-motion mt-3 inline-flex underline decoration-app-text underline-offset-2 hover:text-app-text"
                >
                  Start writing one
                </Link>
              ) : null}
            </div>
          )}
        </>
      ) : (
        <ProfileAbout userBio={userBio} userName={userName} />
      )}
    </section>
  );
}

function ProfileAbout({ userBio, userName }: { userBio: string | null; userName: string }) {
  return (
    <section className="max-w-2xl py-12">
      <h2 className="text-2xl font-extrabold leading-tight text-app-text">About {userName}</h2>
      {userBio ? (
        <p className="mt-5 whitespace-pre-wrap text-lg leading-8 text-app-text">{userBio}</p>
      ) : (
        <p className="mt-5 text-base leading-7 text-app-muted">No profile description yet.</p>
      )}
    </section>
  );
}

function ProfileStoryItem({
  deletingPostId,
  isMenuOpen,
  isOwnProfile,
  onDeleteStory,
  onToggleMenu,
  post,
}: {
  deletingPostId: string | null;
  isMenuOpen: boolean;
  isOwnProfile: boolean;
  onDeleteStory?: (postId: string) => void;
  onToggleMenu?: (postId: string) => void;
  post: PostSummary;
}) {
  const storyDate = post.publishedAt ?? post.updatedAt ?? post.createdAt;
  const thumbnail = extractFirstImage(post.content);

  return (
    <article className="relative py-9">
      <div className="flex items-start justify-between gap-6">
        <Link href={`/posts/${post.slug}`} className="group block min-w-0 max-w-2xl flex-1">
          <div className="flex items-center gap-2">
            <h2 className="line-clamp-2 text-2xl font-extrabold leading-tight text-app-text group-hover:underline">
              {post.title}
            </h2>
            {post.status === "DRAFT" ? (
              <span className="rounded bg-app-muted-surface px-2 py-1 text-[11px] font-bold uppercase tracking-wide text-app-muted">
                Draft
              </span>
            ) : null}
          </div>
          <p className="mt-3 line-clamp-2 text-base leading-7 text-app-muted">
            {post.excerpt || extractStoryPreview(post.content)}
          </p>
        </Link>

        {thumbnail ? (
          <Link
            href={`/posts/${post.slug}`}
            aria-label={`Read ${post.title}`}
            className="app-interactive-motion hidden h-28 w-44 shrink-0 overflow-hidden rounded-sm bg-app-muted-surface sm:block"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={thumbnail.src}
              alt={thumbnail.alt}
              className="h-full w-full object-cover"
              loading="lazy"
            />
          </Link>
        ) : null}
      </div>

      <div className="mt-7 flex items-center justify-between gap-5 text-sm text-app-muted">
        <span>{formatRelativeStoryTime(storyDate)}</span>

        <div className="relative flex items-center gap-5">
          <button
            type="button"
            aria-label="Save story"
            className="app-interactive-motion text-app-muted hover:text-app-text"
          >
            <StoryActionIcon name="bookmark" />
          </button>
          <button
            type="button"
            aria-label="Story options"
            aria-expanded={isMenuOpen}
            onClick={() => {
              onToggleMenu?.(post.id);
            }}
            className={`app-interactive-motion h-8 w-8 place-items-center rounded-full text-app-muted hover:bg-app-muted-surface hover:text-app-text ${
              isOwnProfile ? "grid" : "hidden"
            }`}
          >
            <SmallIcon name="dots" />
          </button>

          {isOwnProfile && isMenuOpen ? (
            <div className="absolute right-0 top-9 z-20 w-56 rounded border border-app-border bg-white py-2 text-xs text-app-muted shadow-lg">
              <span
                aria-hidden="true"
                className="absolute -top-1.5 right-10 h-3 w-3 rotate-45 border-l border-t border-app-border bg-white"
              />
              <Link
                href={`/write?edit=${encodeURIComponent(post.slug)}`}
                className="app-interactive-motion block px-5 py-2 text-app-muted hover:bg-app-surface hover:text-app-text"
              >
                Edit story
              </Link>
              <button
                type="button"
                className="block w-full px-5 py-2 text-left text-app-muted"
                disabled
              >
                Pin this story to your profile
              </button>
              <div className="my-1.5 border-t border-app-border" />
              <button type="button" className="block w-full px-5 py-2 text-left text-app-muted" disabled>
                Story settings
              </button>
              <button type="button" className="block w-full px-5 py-2 text-left text-app-muted" disabled>
                Story stats
              </button>
              <div className="my-1.5 border-t border-app-border" />
              <button type="button" className="block w-full px-5 py-2 text-left text-app-muted" disabled>
                Hide responses
              </button>
              <button type="button" className="block w-full px-5 py-2 text-left text-app-muted" disabled>
                Submit to publication
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteStory?.(post.id);
                }}
                disabled={deletingPostId === post.id}
                className="app-interactive-motion block w-full px-5 py-2 text-left text-red-500 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {deletingPostId === post.id ? "Deleting..." : "Delete story"}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function extractStoryPreview(content?: string) {
  if (!content) {
    return "No preview available.";
  }

  const cleanText = content
    .replace(/!\[[^\]]*]\([^)]+\)/g, " ")
    .replace(/<video[^>]*><\/video>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return cleanText || "Media story";
}

function formatRelativeStoryTime(dateValue?: string | null) {
  if (!dateValue) {
    return "Just now";
  }

  const deltaMs = Date.now() - new Date(dateValue).getTime();
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (deltaMs < minute) {
    return "Just now";
  }

  if (deltaMs < hour) {
    return `${Math.max(1, Math.floor(deltaMs / minute))}m ago`;
  }

  if (deltaMs < day) {
    return `${Math.max(1, Math.floor(deltaMs / hour))}h ago`;
  }

  if (deltaMs < 7 * day) {
    return `${Math.max(1, Math.floor(deltaMs / day))}d ago`;
  }

  return new Date(dateValue).toLocaleDateString();
}

function StoryActionIcon({ name }: { name: "bookmark" }) {
  if (name === "bookmark") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6" fill="currentColor">
        <path d="M7 4.5A1.5 1.5 0 0 1 8.5 3h7A1.5 1.5 0 0 1 17 4.5V21l-5-3-5 3V4.5Z" />
      </svg>
    );
  }

  return null;
}

export function ProfileRail({
  onEditProfile,
  showEditProfile = true,
  userAvatar,
  userBio,
  userName,
}: {
  onEditProfile?: () => void;
  showEditProfile?: boolean;
  userAvatar: string | null;
  userBio: string | null;
  userName: string;
}) {
  const { t } = useI18n();

  return (
    <aside className="hidden min-h-[calc(100vh-4rem)] px-8 py-16 xl:flex xl:flex-col">
      <div>
        <UserAvatar
          className="h-28 w-28"
          iconClassName="h-24 w-24"
          src={userAvatar}
        />
        <h2 className="mt-6 text-base font-extrabold text-app-text">{userName}</h2>
        {userBio ? (
          <p className="mt-3 max-w-64 text-sm leading-6 text-app-muted">{userBio}</p>
        ) : null}
        {showEditProfile ? (
          <button
            type="button"
            onClick={onEditProfile}
            className="app-interactive-motion mt-7 text-sm font-semibold text-app-accent hover:text-app-accent-strong"
          >
            {t("editProfile")}
          </button>
        ) : null}
      </div>

      <nav className="mt-auto flex flex-wrap gap-x-3 gap-y-1 text-xs text-app-muted">
        {[t("help"), t("status"), t("about"), t("careers"), "Press", t("blog"), t("privacy"), t("rules"), t("terms"), t("textToSpeech")].map(
          (item) => (
            <span key={item}>{item}</span>
          ),
        )}
      </nav>
    </aside>
  );
}

function SettingsView({
  email,
  onEditProfile,
  onOpenAccountAction,
  userAvatar,
  userName,
}: {
  email: string;
  onEditProfile: () => void;
  onOpenAccountAction: (action: "deactivate" | "delete") => void;
  userAvatar: string | null;
  userName: string;
}) {
  const { t } = useI18n();
  const accountItems = [
    {
      title: "Email address",
      value: email,
    },
    {
      title: "Username and subdomain",
      value: `@${userName}`,
    },
    {
      title: t("profileInformation"),
      description: "Edit your photo, name, pronouns, short bio, etc.",
      value: userName,
      avatar: true,
      avatarSrc: userAvatar,
      onSelect: onEditProfile,
    },
    {
      title: "Profile design",
      description: "Customize the appearance of your profile.",
      action: true,
    },
    {
      title: "Custom domain",
      description: "Upgrade to an ArticleX Membership to redirect your profile URL to a domain like yourdomain.com.",
      value: "None",
      action: true,
    },
    {
      title: "Partner Program",
      description: "You are not enrolled in the Partner Program.",
      action: true,
    },
    {
      title: "Third-party AI and your stories",
      description: "Review how AI companies access your content.",
      action: true,
    },
    {
      title: "Provide Feedback",
      description: "Receive occasional invitations to share your feedback with ArticleX.",
      extra: "Share feedback now",
      checkbox: true,
    },
    {
      title: "Refine recommendations",
      description: "Adjust recommendations by updating what you're following and more.",
      action: true,
      separated: true,
    },
    {
      title: "Muted writers and publications",
      action: true,
    },
    {
      title: "Blocked users",
    },
  ];

  return (
    <section className="relative h-full min-h-0 min-w-0 overflow-hidden border-r border-app-border">
      <div className="app-scrollbar-hidden h-full overflow-y-auto overscroll-contain px-5 py-16 sm:px-8 lg:px-12">
        <h1 className="text-5xl font-extrabold leading-tight text-app-text">{t("settings")}</h1>

        <div className="mt-10 border-b border-app-border">
          <div className="flex gap-8 overflow-x-auto">
            {[t("account"), t("publishing"), t("notifications"), "Membership and payment", t("securityApps")].map(
              (tab, index) => (
                <button
                  key={tab}
                  type="button"
                  className={`app-interactive-motion shrink-0 border-b py-4 text-sm ${
                    index === 0
                      ? "border-app-text font-semibold text-app-text"
                      : "border-transparent text-app-muted hover:text-app-text"
                  }`}
                >
                  {tab}
                </button>
              ),
            )}
          </div>
        </div>

        <div className="pb-20">
          {accountItems.map((item) => (
            <SettingsRow key={item.title} item={item} />
          ))}

          <div className="mt-10 border-t border-app-border pt-8">
            <button
              type="button"
              onClick={() => {
                onOpenAccountAction("deactivate");
              }}
              className="app-interactive-motion block text-left text-base text-red-600 hover:text-red-700"
            >
              Deactivate account
              <span className="mt-2 block text-sm text-app-muted">
                Deactivating will suspend your account until you sign back in.
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenAccountAction("delete");
              }}
              className="app-interactive-motion mt-10 block text-left text-base text-red-600 hover:text-red-700"
            >
              Delete account
              <span className="mt-2 block text-sm text-app-muted">
                Permanently delete your account and all of your content.
              </span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

type SettingsItem = {
  action?: boolean;
  avatar?: boolean;
  avatarSrc?: string | null;
  checkbox?: boolean;
  description?: string;
  extra?: string;
  onSelect?: () => void;
  separated?: boolean;
  title: string;
  value?: string;
};

function SettingsRow({ item }: { item: SettingsItem }) {
  return (
    <div className={`${item.separated ? "mt-8 border-t border-app-border pt-8" : ""}`}>
      <button
        type="button"
        onClick={item.onSelect}
        className="app-interactive-motion flex w-full items-center justify-between gap-8 py-5 text-left hover:text-app-text"
      >
        <span className="min-w-0">
          <span className="block text-base font-semibold text-app-text">{item.title}</span>
          {item.description ? (
            <span className="mt-2 block text-sm leading-6 text-app-muted">{item.description}</span>
          ) : null}
          {item.extra ? (
            <span className="mt-1 block text-sm text-app-muted">{item.extra}</span>
          ) : null}
        </span>

        <span className="flex shrink-0 items-center gap-4 text-base text-app-muted">
          {item.value ? <span className="max-w-56 truncate">{item.value}</span> : null}
          {item.avatar ? (
            <UserAvatar className="h-9 w-9" iconClassName="h-7 w-7" src={item.avatarSrc ?? null} />
          ) : null}
          {item.action ? <SmallIcon name="external" /> : null}
          {item.checkbox ? <SmallIcon name="checkbox" /> : null}
        </span>
      </button>
    </div>
  );
}

function SettingsRail() {
  return (
    <aside className="hidden h-[calc(100vh-4rem)] px-8 py-16 xl:flex xl:flex-col">
      <section>
        <h2 className="text-base font-bold text-app-text">Suggested help articles</h2>
        <nav className="mt-9 space-y-7 text-base text-app-text">
          {[
            "Sign in or sign up to ArticleX",
            "Your profile page",
            "Writing and publishing your first story",
            "About ArticleX's distribution system",
            "Get started with the Partner Program",
          ].map((item) => (
            <button
              key={item}
              type="button"
              className="app-interactive-motion block text-left hover:text-app-muted"
            >
              {item}
            </button>
          ))}
        </nav>
      </section>

      <nav className="mt-auto flex flex-wrap gap-x-3 gap-y-1 text-xs text-app-muted">
        {["Help", "Status", "About", "Careers", "Press", "Blog", "Privacy", "Rules", "Terms", "Text to speech"].map(
          (item) => (
            <span key={item}>{item}</span>
          ),
        )}
      </nav>
    </aside>
  );
}

function AccountActionModal({
  action,
  authRequest,
  email,
  onClose,
  onSignedOut,
}: {
  action: "deactivate" | "delete";
  authRequest: <T>(path: string, init?: RequestInit) => Promise<T>;
  email: string;
  onClose: () => void;
  onSignedOut: () => void;
}) {
  const [challenge, setChallenge] = useState<{
    challengeId: string;
    email: string;
    expiresInSeconds: number;
  } | null>(null);
  const [code, setCode] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleDeactivate() {
    setIsBusy(true);
    setError(null);

    try {
      await authRequest<{ message: string }>("/auth/account/deactivate", {
        method: "POST",
      });
      onSignedOut();
      onClose();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to deactivate account.");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleRequestDeleteCode() {
    setIsBusy(true);
    setError(null);
    setMessage(null);

    try {
      const response = await authRequest<{
        challengeId: string;
        email: string;
        expiresInSeconds: number;
      }>("/auth/account/deletion/request", {
        method: "POST",
      });
      setChallenge(response);
      setMessage(`Verification code sent to ${response.email}.`);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to send verification code.");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleConfirmDelete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!challenge) {
      return;
    }

    setIsBusy(true);
    setError(null);

    try {
      await authRequest<{ message: string }>("/auth/account/deletion/confirm", {
        method: "POST",
        body: JSON.stringify({
          challengeId: challenge.challengeId,
          code,
        }),
      });
      onSignedOut();
      onClose();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to delete account.");
    } finally {
      setIsBusy(false);
    }
  }

  const isDelete = action === "delete";

  return (
    <div className="fixed inset-0 z-[90] grid place-items-center bg-black/35 px-4">
      <div className="w-full max-w-lg bg-white p-7 shadow-2xl">
        <div className="flex items-start justify-between gap-6">
          <div>
            <h2 className="text-2xl font-extrabold text-app-text">
              {isDelete ? "Delete account" : "Deactivate account"}
            </h2>
            <p className="mt-3 text-sm leading-6 text-app-muted">
              {isDelete
                ? "This permanently deletes your profile, posts, comments, likes, bookmarks, follows, and notifications."
                : "This suspends your account and signs you out. Your content remains in the database."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-2xl leading-none text-app-muted hover:text-app-text"
            aria-label="Close"
          >
            ×
          </button>
        </div>

        <div className="mt-6 border border-red-200 bg-red-50 px-4 py-3 text-sm leading-6 text-red-800">
          {isDelete
            ? `We will send a verification code to ${email}. The account is deleted only after the code is confirmed.`
            : "You will need admin/manual recovery to reactivate this MVP account later."}
        </div>

        {message ? (
          <p className="mt-4 border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {message}
          </p>
        ) : null}
        {error ? (
          <p className="mt-4 border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </p>
        ) : null}

        {isDelete ? (
          <div className="mt-6">
            {!challenge ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleRequestDeleteCode()}
                className="app-interactive-motion w-full rounded-full bg-red-600 px-5 py-3 text-sm font-bold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isBusy ? "Sending..." : "Send verification code"}
              </button>
            ) : (
              <form className="space-y-4" onSubmit={(event) => void handleConfirmDelete(event)}>
                <label className="block space-y-2 text-sm text-app-muted">
                  <span>Verification code</span>
                  <input
                    type="text"
                    required
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    value={code}
                    onChange={(event) => {
                      setCode(event.target.value.replace(/\D/g, "").slice(0, 6));
                    }}
                    className="w-full border border-app-border bg-app-muted-surface px-4 py-3 text-center text-2xl font-semibold tracking-[0.35em] text-app-text outline-none focus:bg-white"
                    placeholder="000000"
                  />
                </label>
                <button
                  type="submit"
                  disabled={isBusy || code.length !== 6}
                  className="app-interactive-motion w-full rounded-full bg-red-600 px-5 py-3 text-sm font-bold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isBusy ? "Deleting..." : "Confirm permanent delete"}
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleRequestDeleteCode()}
                  className="w-full text-sm font-semibold text-app-muted hover:text-app-text"
                >
                  Send a new code
                </button>
              </form>
            )}
          </div>
        ) : (
          <div className="mt-7 flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="app-interactive-motion rounded-full border border-app-border px-5 py-2 text-sm font-semibold text-app-text hover:border-app-text"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleDeactivate()}
              className="app-interactive-motion rounded-full bg-red-600 px-5 py-2 text-sm font-bold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isBusy ? "Deactivating..." : "Deactivate"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function ReadingListCard({
  className = "",
  userName,
}: {
  className?: string;
  userName: string;
}) {
  return (
    <article className={`${className} overflow-hidden rounded-sm border border-app-border bg-app-muted-surface`}>
      <div className="grid min-h-40 grid-cols-[minmax(0,1fr),8rem,5rem] sm:grid-cols-[minmax(0,1fr),11rem,6rem]">
        <div className="flex min-w-0 flex-col justify-between p-7">
          <div>
            <div className="flex items-center gap-3 text-sm text-app-text">
              <span className="grid h-6 w-6 place-items-center rounded-full bg-app-border text-app-muted">
                <SmallIcon name="user" />
              </span>
              <span className="truncate">{userName}</span>
            </div>
            <h2 className="mt-6 text-2xl font-extrabold leading-tight text-app-text">
              Reading list
            </h2>
          </div>

          <div className="mt-5 flex items-center justify-between gap-4 text-sm text-app-muted">
            <span className="inline-flex items-center gap-2">
              No stories
              <SmallIcon name="lock" />
            </span>
            <button
              type="button"
              aria-label="Reading list options"
              title="Options"
              className="app-interactive-motion grid h-8 w-8 place-items-center rounded-full hover:bg-white"
            >
              <SmallIcon name="dots" />
            </button>
          </div>
        </div>

        <div className="border-l border-white bg-[#f1f1f1]" />
        <div className="border-l border-white bg-[#ededed]" />
      </div>
    </article>
  );
}

function ProfileEditorModal({
  authRequest,
  onClose,
  onSaved,
  user,
}: {
  authRequest: <T>(path: string, init?: RequestInit) => Promise<T>;
  onClose: () => void;
  onSaved: (nextUser: AuthUser) => void;
  user: AuthUser | null;
}) {
  const [avatar, setAvatar] = useState<string | null>(user?.avatar ?? null);
  const [bio, setBio] = useState(user?.bio ?? "");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [name, setName] = useState(user?.username ?? "");

  async function handleImageChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) {
      return;
    }

    if (!file.type.startsWith("image/")) {
      setError("Please choose a JPG, PNG, WebP, or GIF image.");
      return;
    }

    const formData = new FormData();
    formData.append("file", file);

    setIsUploadingAvatar(true);
    setError(null);

    try {
      const response = await authRequest<{ media: UploadedProfileMedia }>("/posts/media", {
        method: "POST",
        body: formData,
      });

      if (response.media.resourceType !== "image") {
        throw new Error("Please choose an image file.");
      }

      setAvatar(response.media.url);
    } catch (imageError) {
      setError(imageError instanceof Error ? imageError.message : "Unable to upload image.");
    } finally {
      setIsUploadingAvatar(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const cleanName = name.trim();
    const cleanBio = bio.trim();

    if (!user) {
      setError("Sign in before editing your profile.");
      return;
    }

    if (cleanName.length < 3) {
      setError("Name must be at least 3 characters.");
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      const response = await authRequest<{ user: AuthUser }>("/users/me", {
        method: "PATCH",
        body: JSON.stringify({
          avatar,
          bio: cleanBio || null,
          username: cleanName,
        }),
      });

      onSaved(response.user);
      onClose();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Unable to save profile.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[80] overflow-y-auto bg-black/35 px-4 py-8 backdrop-blur-[1px]"
      onMouseDown={onClose}
      role="presentation"
    >
      <form
        onSubmit={handleSubmit}
        onMouseDown={(event) => {
          event.stopPropagation();
        }}
        className="mx-auto flex min-h-[min(48rem,calc(100vh-4rem))] w-full max-w-3xl flex-col rounded-lg bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-app-border px-8 py-6">
          <h2 className="text-2xl font-extrabold text-app-text">Profile information</h2>
          <button
            type="button"
            aria-label="Close profile information"
            title="Close"
            onClick={onClose}
            className="app-interactive-motion grid h-10 w-10 place-items-center rounded-full text-app-muted hover:bg-app-muted-surface hover:text-app-text"
          >
            <SmallIcon name="x" />
          </button>
        </div>

        <div className="app-scrollbar-hidden flex-1 overflow-y-auto px-8 py-7">
          <div>
            <p className="text-base font-semibold text-app-text">Photo</p>
            <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-center">
              <UserAvatar className="h-28 w-28" iconClassName="h-24 w-24" src={avatar} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-4">
                  <label
                    aria-disabled={isUploadingAvatar}
                    className={`app-interactive-motion rounded-full border border-app-accent px-5 py-2.5 text-sm font-bold text-app-accent hover:bg-app-muted-surface ${
                      isUploadingAvatar ? "pointer-events-none opacity-50" : "cursor-pointer"
                    }`}
                  >
                    {isUploadingAvatar ? "Uploading..." : "Update"}
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={(event) => {
                        void handleImageChange(event);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setAvatar(null);
                    }}
                    className="app-interactive-motion rounded-full px-4 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50"
                  >
                    Remove
                  </button>
                </div>
                <p className="mt-4 max-w-lg text-sm leading-6 text-app-muted">
                  Recommended: square JPG, PNG, WebP, or GIF. Images are resized before saving.
                </p>
              </div>
            </div>
          </div>

          <label className="mt-8 block">
            <span className="text-base font-semibold text-app-text">Name</span>
            <input
              value={name}
              maxLength={40}
              onChange={(event) => {
                setName(event.target.value);
              }}
              className="mt-3 h-14 w-full rounded-md border border-transparent bg-app-muted-surface px-4 text-base text-app-text outline-none focus:border-app-text focus:bg-white"
            />
            <span className="mt-2 block text-right text-sm text-app-muted">{name.length}/40</span>
          </label>

          <label className="mt-6 block">
            <span className="text-base font-semibold text-app-text">Short bio</span>
            <textarea
              value={bio}
              maxLength={160}
              onChange={(event) => {
                setBio(event.target.value);
              }}
              className="mt-3 min-h-36 w-full resize-none rounded-md border border-transparent bg-app-muted-surface px-4 py-4 text-base leading-7 text-app-text outline-none focus:border-app-text focus:bg-white"
              placeholder="Tell readers a little about yourself."
            />
            <span className="mt-2 block text-right text-sm text-app-muted">{bio.length}/160</span>
          </label>

          <div className="mt-8 border-t border-app-border pt-7">
            <h3 className="text-base font-semibold text-app-text">Activity tab</h3>
            <p className="mt-2 text-sm leading-6 text-app-muted">
              Control which public actions appear on your profile&apos;s recent activity tab.
            </p>
            <div className="mt-5 grid gap-4">
              {["Claps", "Responses", "Highlights"].map((item) => (
                <label
                  key={item}
                  className="flex items-center justify-between gap-4 text-base text-app-text"
                >
                  {item}
                  <input type="checkbox" defaultChecked className="h-5 w-5 accent-app-text" />
                </label>
              ))}
            </div>
          </div>

          {error ? (
            <p className="mt-7 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {error}
            </p>
          ) : null}
        </div>

        <div className="flex justify-end gap-3 border-t border-app-border px-8 py-6">
          <button
            type="button"
            onClick={onClose}
            className="app-interactive-motion h-12 rounded-full border border-app-accent px-6 text-base font-semibold text-app-accent hover:bg-app-muted-surface"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving || isUploadingAvatar || name.trim().length < 3}
            className="app-interactive-motion h-12 rounded-full bg-app-accent px-7 text-base font-bold text-white hover:bg-app-accent-strong disabled:cursor-not-allowed disabled:bg-app-accent/35"
          >
            {isSaving ? "Saving..." : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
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
    <span className={`${className} grid shrink-0 place-items-center overflow-hidden rounded-full border border-app-border bg-app-muted-surface text-app-muted`}>
      <AvatarIcon className={iconClassName} />
    </span>
  );
}

function AvatarIcon({ className = "h-24 w-24" }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 96 96" className={className} fill="currentColor">
      <circle cx="48" cy="34" r="18" opacity="0.32" />
      <path
        d="M16 84c3.5-18.7 15-29 32-29s28.5 10.3 32 29H16Z"
        opacity="0.32"
      />
    </svg>
  );
}

function RightRail({
  activeTopic,
  onTopicSelect,
  trendingPosts,
}: {
  activeTopic: string;
  onTopicSelect: (topic: string) => void;
  trendingPosts: PostSummary[];
}) {
  const { t } = useI18n();

  return (
    <aside className="hidden py-10 xl:block">
      <section>
        <h2 className="text-base font-bold text-app-text">{t("trendingOnArticleX")}</h2>
        <div className="mt-5 space-y-6">
          {trendingPosts.length > 0 ? (
            trendingPosts.map((post) => <RailPost key={`trend-${post.id}`} post={post} />)
          ) : (
            <p className="text-sm text-app-muted">No trending posts yet.</p>
          )}
        </div>
      </section>

      <section className="mt-12">
        <h2 className="text-base font-bold text-app-text">{t("recommendedTopics")}</h2>
        <div className="mt-5 flex flex-wrap gap-3">
          {RECOMMENDED_TOPICS.map((topic) => (
            <button
              key={topic}
              type="button"
              onClick={() => {
                onTopicSelect(topic);
              }}
              className={`app-interactive-motion rounded-full px-4 py-2 text-sm font-medium ${
                activeTopic.toLowerCase() === topic.toLowerCase()
                  ? "bg-app-text text-white"
                  : "bg-app-muted-surface text-app-text hover:bg-black/[0.08]"
              }`}
            >
              {topic}
            </button>
          ))}
        </div>
      </section>
    </aside>
  );
}

function SmallIcon({
  name,
}: {
  name: "checkbox" | "chevron-down" | "dots" | "external" | "info" | "lock" | "user" | "x";
}) {
  const shared = "h-4 w-4";

  if (name === "chevron-down") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <path
          d="m6 9 6 6 6-6"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.8"
        />
      </svg>
    );
  }

  if (name === "info") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.7" />
        <path
          d="M12 10.5v5M12 7.5h.01"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.9"
        />
      </svg>
    );
  }

  if (name === "lock") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <path
          d="M7 10V8a5 5 0 0 1 10 0v2m-9.5 0h9A1.5 1.5 0 0 1 18 11.5v7A1.5 1.5 0 0 1 16.5 20h-9A1.5 1.5 0 0 1 6 18.5v-7A1.5 1.5 0 0 1 7.5 10Z"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.7"
        />
      </svg>
    );
  }

  if (name === "dots") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="currentColor">
        <circle cx="6" cy="12" r="1.5" />
        <circle cx="12" cy="12" r="1.5" />
        <circle cx="18" cy="12" r="1.5" />
      </svg>
    );
  }

  if (name === "external") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <path
          d="M7 17 17 7m-6 0h6v6"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.7"
        />
      </svg>
    );
  }

  if (name === "checkbox") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <rect x="4" y="4" width="16" height="16" rx="2" fill="currentColor" />
        <path
          d="m8 12 2.5 2.5L16.5 9"
          stroke="white"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2"
        />
      </svg>
    );
  }

  if (name === "x") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <path
          d="m6 6 12 12M18 6 6 18"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.8"
        />
      </svg>
    );
  }

  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
      <path
        d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.7"
      />
    </svg>
  );
}

function RailPost({ post }: { post: PostSummary }) {
  return (
    <article className="app-interactive-motion">
      <Link
        href={`/users/${encodeURIComponent(post.author.username)}`}
        className="app-interactive-motion flex w-fit max-w-full items-center gap-2 hover:text-app-text"
      >
        <UserAvatar className="h-6 w-6" iconClassName="h-5 w-5" src={post.author.avatar} />
        <p className="min-w-0 truncate text-xs font-medium text-app-muted">
          {post.author.username}
        </p>
      </Link>
      <Link href={`/posts/${post.slug}`} className="group mt-2 block">
        <h3 className="line-clamp-2 text-base font-extrabold leading-tight text-app-text group-hover:underline">
          {post.title}
        </h3>
      </Link>
      <p className="mt-2 text-xs text-app-muted">
        {new Date(post.publishedAt ?? post.createdAt).toLocaleDateString()}
      </p>
    </article>
  );
}

function TabButton({
  active,
  children,
  onClick,
}: {
  active: boolean;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`app-interactive-motion border-b py-4 text-sm ${
        active
          ? "border-app-text font-semibold text-app-text"
          : "border-transparent text-app-muted hover:text-app-text"
      }`}
    >
      {children}
    </button>
  );
}

function RailButton({
  active,
  children,
  href,
  icon,
}: {
  active?: boolean;
  children: ReactNode;
  href: AppRoute;
  icon: "following" | "home" | "library" | "profile" | "stats";
}) {
  return (
    <Link
      href={href}
      onNavigate={(event) => {
        event.preventDefault();
        navigateInApp(href);
      }}
      className={`app-interactive-motion relative -ml-7 flex h-12 w-[calc(100%+1.75rem)] items-center gap-4 pl-7 text-left text-base ${
        active ? "font-semibold text-app-text" : "text-app-muted hover:text-app-text"
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute left-2 top-1/2 h-7 w-0.5 -translate-y-1/2 bg-app-text transition-opacity duration-200 ${
          active ? "opacity-100" : "opacity-0"
        }`}
      />
      <span className="grid h-7 w-7 place-items-center">
        <RailIcon name={icon} />
      </span>
      {children}
    </Link>
  );
}

function RailIcon({
  name,
}: {
  name: "following" | "home" | "library" | "profile" | "stats";
}) {
  const shared = "h-6 w-6";

  if (name === "home") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <path
          d="M4 10.5 12 4l8 6.5V20H6v-7h12"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.6"
        />
      </svg>
    );
  }

  if (name === "library") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <path
          d="M6 4h12v16l-6-3-6 3V4Z"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.6"
        />
      </svg>
    );
  }

  if (name === "profile") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <path
          d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.6"
        />
      </svg>
    );
  }

  if (name === "stats") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <path
          d="M5 19v-6m7 6V5m7 14v-9"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.8"
        />
      </svg>
    );
  }

  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
      <path
        d="M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3.5 20a4.5 4.5 0 0 1 9 0m-.5 0a4.5 4.5 0 0 1 8.5 0"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.5"
      />
    </svg>
  );
}
