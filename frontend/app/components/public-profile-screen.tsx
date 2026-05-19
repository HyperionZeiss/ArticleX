"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { useAuth } from "@/app/components/auth-provider";
import { LeftRail, ProfileRail, ProfileView } from "@/app/components/home-screen";
import { apiRequest } from "@/app/lib/api-client";
import { TOGGLE_NAV_EVENT } from "@/app/lib/app-navigation";
import type { ApiListResponse, PostSummary, Profile } from "@/app/lib/types";

export function PublicProfileScreen() {
  const params = useParams<{ username: string }>();
  const { user } = useAuth();
  const [isNavOpen, setIsNavOpen] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [posts, setPosts] = useState<PostSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const username = useMemo(() => {
    const rawUsername = Array.isArray(params.username) ? params.username[0] : params.username;
    return decodeURIComponent(rawUsername ?? "");
  }, [params.username]);

  const loadProfile = useCallback(async () => {
    if (!username) {
      return;
    }

    setError(null);
    setIsLoading(true);

    try {
      const profileResponse = await apiRequest<{ profile: Profile }>(
        `/users/profile/${encodeURIComponent(username)}`,
      );
      const postsResponse = await apiRequest<ApiListResponse<PostSummary>>(
        `/posts/posts?authorId=${encodeURIComponent(profileResponse.profile.id)}&status=PUBLISHED&limit=30&page=1`,
      );

      setProfile(profileResponse.profile);
      setPosts(postsResponse.items.map(normalizePost));
    } catch (profileError) {
      setProfile(null);
      setPosts([]);
      setError(profileError instanceof Error ? profileError.message : "Unable to load profile.");
    } finally {
      setIsLoading(false);
    }
  }, [username]);

  useEffect(() => {
    const handleToggleNav = () => {
      setIsNavOpen((current) => !current);
    };

    window.addEventListener(TOGGLE_NAV_EVENT, handleToggleNav);
    return () => {
      window.removeEventListener(TOGGLE_NAV_EVENT, handleToggleNav);
    };
  }, []);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      void loadProfile();
    }, 0);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [loadProfile]);

  const layoutStyle = {
    "--nav-column": isNavOpen ? "14rem" : "0rem",
  } as CSSProperties;

  return (
    <div
      style={layoutStyle}
      className="app-layout-motion grid min-h-[calc(100vh-4rem)] grid-cols-1 lg:grid-cols-[var(--nav-column)_minmax(0,52rem)_18rem] lg:justify-center lg:gap-x-8 lg:px-8 xl:gap-x-10 xl:px-10 2xl:gap-x-12"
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
        activeMode="trending"
        activeView="profile"
        isOpen={isNavOpen}
        userName={user?.username}
      />

      {error ? (
        <section className="min-w-0 border-r border-app-border px-5 py-16 sm:px-8 lg:px-12">
          <h1 className="text-4xl font-extrabold text-app-text">Profile not found</h1>
          <p className="mt-4 text-app-muted">{error}</p>
        </section>
      ) : (
        <ProfileView
          deletingPostId={null}
          emptyMessage={`${profile?.username ?? username} has not published any stories yet.`}
          isLoadingPosts={isLoading}
          isOwnProfile={false}
          openStoryMenuPostId={null}
          posts={posts}
          postsError={null}
          userAvatar={profile?.avatar ?? null}
          userBio={profile?.bio ?? null}
          userName={profile?.username ?? username}
        />
      )}

      <ProfileRail
        showEditProfile={false}
        userAvatar={profile?.avatar ?? null}
        userBio={profile?.bio ?? null}
        userName={profile?.username ?? username}
      />
    </div>
  );
}

function normalizePost(post: PostSummary): PostSummary {
  if (post.tags) {
    return post;
  }

  return {
    ...post,
    tags: post.postTags?.map((item) => item.tag) ?? [],
  };
}
