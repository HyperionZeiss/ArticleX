"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { useAuth } from "@/app/components/auth-provider";
import { FOLLOWING_UPDATED_EVENT, LeftRail } from "@/app/components/home-screen";
import { TOGGLE_NAV_EVENT } from "@/app/lib/app-navigation";
import { useI18n } from "@/app/lib/i18n";
import type { ApiListResponse, CommentItem, PostSummary, Profile } from "@/app/lib/types";

type ContentBlock =
  | { id: string; type: "code"; code: string; language?: string }
  | { id: string; type: "heading"; text: string }
  | { id: string; type: "hr" }
  | { id: string; type: "image"; alt: string; src: string }
  | { id: string; type: "paragraph"; text: string }
  | { id: string; type: "video"; src: string };

interface InteractionState {
  bookmarked: boolean;
  liked: boolean;
}

type SpeechStatus = "idle" | "paused" | "playing";
type VoicePreference = "female" | "male";

export function PostDetailScreen() {
  const params = useParams<{ slug?: string }>();
  const { authRequest, user } = useAuth();
  const { t } = useI18n();
  const slug = params?.slug;
  const responsesRef = useRef<HTMLDivElement | null>(null);
  const speechUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  const [post, setPost] = useState<PostSummary | null>(null);
  const [authorProfile, setAuthorProfile] = useState<Profile | null>(null);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentText, setCommentText] = useState("");
  const [replyingToCommentId, setReplyingToCommentId] = useState<string | null>(null);
  const [replyTextByCommentId, setReplyTextByCommentId] = useState<Record<string, string>>({});
  const [interactionState, setInteractionState] = useState<InteractionState>({
    bookmarked: false,
    liked: false,
  });
  const [isFollowing, setIsFollowing] = useState(false);
  const [activeAction, setActiveAction] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isNavOpen, setIsNavOpen] = useState(false);
  const [activeCommentAction, setActiveCommentAction] = useState<string | null>(null);
  const [speechStatus, setSpeechStatus] = useState<SpeechStatus>("idle");
  const [speechVoices, setSpeechVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voicePreference, setVoicePreference] = useState<VoicePreference>("female");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadPost = useCallback(async () => {
    if (!slug) {
      setError("Post slug is missing.");
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const response = await authRequest<{ post: PostSummary }>(
        `/posts/posts/${encodeURIComponent(slug)}`,
      );
      setPost(response.post);

      const [stateResponse, commentsResponse, profileResponse] = await Promise.all([
        authRequest<InteractionState>(`/interactions/posts/${response.post.id}/me-state`),
        authRequest<ApiListResponse<CommentItem>>(
          `/interactions/posts/${response.post.id}/comments?limit=25&page=1`,
        ),
        authRequest<{ profile: Profile }>(
          `/users/profile/${encodeURIComponent(response.post.author.username)}`,
        ),
      ]);

      if (user) {
        void authRequest(`/interactions/posts/${response.post.id}/view`, {
          method: "POST",
        }).catch(() => null);
      }

      setInteractionState(stateResponse);
      setComments(commentsResponse.items);
      setAuthorProfile(profileResponse.profile);
      setIsFollowing(false);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load post.");
    } finally {
      setIsLoading(false);
    }
  }, [authRequest, slug, user]);

  const loadedPostId = post?.id;

  useEffect(() => {
    if (!loadedPostId || !user) {
      return;
    }

    const postId = loadedPostId;
    let didTrackRead = false;

    const trackRead = () => {
      if (didTrackRead) {
        return;
      }

      didTrackRead = true;
      void authRequest(`/interactions/posts/${postId}/read`, {
        method: "POST",
      }).catch(() => null);
    };

    const readTimer = window.setTimeout(trackRead, 30000);
    const handleScroll = () => {
      const scrollableHeight = document.documentElement.scrollHeight - window.innerHeight;

      if (scrollableHeight <= 0) {
        return;
      }

      if (window.scrollY / scrollableHeight >= 0.7) {
        trackRead();
      }
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    handleScroll();

    return () => {
      window.clearTimeout(readTimer);
      window.removeEventListener("scroll", handleScroll);
    };
  }, [authRequest, loadedPostId, user]);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      void loadPost();
    }, 0);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [loadPost]);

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
    const onToggleNav = () => {
      setIsNavOpen((current) => !current);
    };

    window.addEventListener(TOGGLE_NAV_EVENT, onToggleNav);

    return () => {
      window.removeEventListener(TOGGLE_NAV_EVENT, onToggleNav);
    };
  }, []);

  useEffect(() => {
    return () => {
      if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    if (!("speechSynthesis" in window)) {
      return;
    }

    const loadVoices = () => {
      setSpeechVoices(window.speechSynthesis.getVoices());
    };

    loadVoices();
    window.speechSynthesis.addEventListener("voiceschanged", loadVoices);

    return () => {
      window.speechSynthesis.removeEventListener("voiceschanged", loadVoices);
    };
  }, []);

  const contentBlocks = useMemo(
    () => parsePostContent(post?.content ?? ""),
    [post?.content],
  );

  const publishedDate = post
    ? new Date(post.publishedAt ?? post.createdAt).toLocaleDateString()
    : "";
  const readTime = post ? estimateReadTime(post.content) : "1 min read";
  const layoutStyle = {
    "--nav-column": isNavOpen ? "14rem" : "0rem",
  } as CSSProperties;

  function renderPostLayout(content: ReactNode) {
    return (
      <div
        style={layoutStyle}
        className="app-layout-motion grid min-h-[calc(100vh-4rem)] grid-cols-1 lg:grid-cols-[var(--nav-column)_minmax(0,58rem)] lg:justify-center lg:gap-x-10 lg:px-8 xl:gap-x-12 xl:px-10 2xl:gap-x-16"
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
          activeView="home"
          isOpen={isNavOpen}
          userName={user?.username}
        />

        {content}
      </div>
    );
  }

  async function handleToggleLike() {
    if (!post || activeAction) {
      return;
    }

    const nextLiked = !interactionState.liked;
    setActiveAction("like");
    setInteractionState((state) => ({ ...state, liked: nextLiked }));
    setPost((current) =>
      current
        ? {
            ...current,
            _count: {
              ...current._count,
              likes: Math.max(0, current._count.likes + (nextLiked ? 1 : -1)),
            },
          }
        : current,
    );

    try {
      await authRequest(`/interactions/posts/${post.id}/likes`, {
        method: nextLiked ? "POST" : "DELETE",
      });
    } catch (actionError) {
      setInteractionState((state) => ({ ...state, liked: !nextLiked }));
      setNotice(actionError instanceof Error ? actionError.message : "Unable to update like.");
    } finally {
      setActiveAction(null);
    }
  }

  async function handleToggleBookmark() {
    if (!post || activeAction) {
      return;
    }

    const nextBookmarked = !interactionState.bookmarked;
    setActiveAction("bookmark");
    setInteractionState((state) => ({ ...state, bookmarked: nextBookmarked }));

    try {
      await authRequest(`/interactions/posts/${post.id}/bookmarks`, {
        method: nextBookmarked ? "POST" : "DELETE",
      });
    } catch (actionError) {
      setInteractionState((state) => ({ ...state, bookmarked: !nextBookmarked }));
      setNotice(actionError instanceof Error ? actionError.message : "Unable to update save.");
    } finally {
      setActiveAction(null);
    }
  }

  async function handleFollow() {
    if (!post || user?.id === post.author.id || activeAction) {
      return;
    }

    const nextFollowing = !isFollowing;
    setActiveAction("follow");
    setIsFollowing(nextFollowing);

    try {
      await authRequest(`/users/follow/${post.author.id}`, {
        method: nextFollowing ? "POST" : "DELETE",
      });
      window.dispatchEvent(new Event(FOLLOWING_UPDATED_EVENT));
    } catch (actionError) {
      setIsFollowing(!nextFollowing);
      setNotice(actionError instanceof Error ? actionError.message : "Unable to update follow.");
    } finally {
      setActiveAction(null);
    }
  }

  async function handleShare() {
    if (typeof window === "undefined") {
      return;
    }

    try {
      await window.navigator.clipboard.writeText(window.location.href);
      setNotice("Link copied.");
    } catch {
      setNotice("Unable to copy link.");
    }
  }

  function handleListenToggle() {
    if (!post) {
      return;
    }

    if (!("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
      setNotice("Text-to-speech is not supported in this browser.");
      return;
    }

    if (speechStatus === "playing") {
      window.speechSynthesis.pause();
      setSpeechStatus("paused");
      return;
    }

    if (speechStatus === "paused") {
      window.speechSynthesis.resume();
      setSpeechStatus("playing");
      return;
    }

    const speechText = buildPostSpeechText(post, contentBlocks);

    if (!speechText) {
      setNotice("There is no readable text in this story yet.");
      return;
    }

    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(speechText);
    utterance.rate = 0.95;
    utterance.pitch = 1;
    utterance.voice = selectNarrationVoice(speechVoices, voicePreference);
    utterance.onend = () => {
      speechUtteranceRef.current = null;
      setSpeechStatus("idle");
    };
    utterance.onerror = () => {
      speechUtteranceRef.current = null;
      setSpeechStatus("idle");
      setNotice("Could not play this story aloud.");
    };

    speechUtteranceRef.current = utterance;
    setSpeechStatus("playing");
    window.speechSynthesis.speak(utterance);
  }

  function handleVoicePreferenceChange(nextPreference: VoicePreference) {
    setVoicePreference(nextPreference);

    if ("speechSynthesis" in window && speechStatus !== "idle") {
      window.speechSynthesis.cancel();
      speechUtteranceRef.current = null;
      setSpeechStatus("idle");
      setNotice("Voice changed. Press Listen to start again with the new voice.");
    }
  }

  async function handleSubmitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!post || !commentText.trim() || activeAction) {
      return;
    }

    setActiveAction("comment");

    try {
      const response = await authRequest<{ comment: CommentItem }>(
        `/interactions/posts/${post.id}/comments`,
        {
          method: "POST",
          body: JSON.stringify({ content: commentText.trim() }),
        },
      );
      setComments((items) => [response.comment, ...items]);
      setCommentText("");
      setPost((current) =>
        current
          ? {
              ...current,
              _count: {
                ...current._count,
                comments: current._count.comments + 1,
              },
            }
          : current,
      );
    } catch (commentError) {
      setNotice(commentError instanceof Error ? commentError.message : "Unable to publish response.");
    } finally {
      setActiveAction(null);
    }
  }

  async function handleToggleCommentClap(comment: CommentItem) {
    if (!user) {
      setNotice("Sign in to clap for responses.");
      return;
    }

    const actionKey = `comment-clap:${comment.id}`;
    if (activeCommentAction === actionKey) {
      return;
    }

    const nextClapped = !comment.clapped;
    setActiveCommentAction(actionKey);
    setComments((items) =>
      updateCommentTree(items, comment.id, (item) => ({
        ...item,
        clapped: nextClapped,
        _count: {
          ...item._count,
          claps: Math.max(0, (item._count?.claps ?? 0) + (nextClapped ? 1 : -1)),
        },
      })),
    );

    try {
      const response = await authRequest<{ clapped: boolean; count: number }>(
        `/interactions/comments/${comment.id}/claps`,
        {
          method: nextClapped ? "POST" : "DELETE",
        },
      );
      setComments((items) =>
        updateCommentTree(items, comment.id, (item) => ({
          ...item,
          clapped: response.clapped,
          _count: {
            ...item._count,
            claps: response.count,
          },
        })),
      );
    } catch (commentError) {
      setComments((items) =>
        updateCommentTree(items, comment.id, (item) => ({
          ...item,
          clapped: !nextClapped,
          _count: {
            ...item._count,
            claps: Math.max(0, (item._count?.claps ?? 0) + (nextClapped ? -1 : 1)),
          },
        })),
      );
      setNotice(commentError instanceof Error ? commentError.message : "Unable to update response clap.");
    } finally {
      setActiveCommentAction(null);
    }
  }

  async function handleSubmitReply(event: FormEvent<HTMLFormElement>, parentId: string) {
    event.preventDefault();

    const replyText = replyTextByCommentId[parentId]?.trim() ?? "";
    if (!post || !replyText || activeCommentAction) {
      return;
    }

    const actionKey = `comment-reply:${parentId}`;
    setActiveCommentAction(actionKey);

    try {
      const response = await authRequest<{ comment: CommentItem }>(
        `/interactions/posts/${post.id}/comments`,
        {
          method: "POST",
          body: JSON.stringify({
            content: replyText,
            parentId,
          }),
        },
      );

      setComments((items) => insertReplyIntoCommentTree(items, parentId, response.comment));
      setReplyTextByCommentId((current) => ({
        ...current,
        [parentId]: "",
      }));
      setReplyingToCommentId(null);
      setPost((current) =>
        current
          ? {
              ...current,
              _count: {
                ...current._count,
                comments: current._count.comments + 1,
              },
            }
          : current,
      );
    } catch (commentError) {
      setNotice(commentError instanceof Error ? commentError.message : "Unable to publish reply.");
    } finally {
      setActiveCommentAction(null);
    }
  }

  if (isLoading) {
    return renderPostLayout(
      <section className="w-full max-w-3xl px-6 py-16 sm:px-8">
        <div className="h-5 w-48 animate-pulse bg-app-muted-surface" />
        <div className="mt-8 h-16 w-full animate-pulse bg-app-muted-surface" />
        <div className="mt-10 space-y-4">
          <div className="h-5 w-full animate-pulse bg-app-muted-surface" />
          <div className="h-5 w-11/12 animate-pulse bg-app-muted-surface" />
          <div className="h-5 w-4/5 animate-pulse bg-app-muted-surface" />
        </div>
      </section>,
    );
  }

  if (error || !post) {
    return renderPostLayout(
      <section className="w-full max-w-3xl px-6 py-16 sm:px-8">
        <Link href="/" className="text-sm font-semibold text-app-muted hover:text-app-text">
          Back home
        </Link>
        <div className="mt-8 border border-amber-300 bg-amber-50 px-5 py-4 text-sm text-amber-800">
          {error ?? "Post not found."}
        </div>
      </section>,
    );
  }

  const isOwnPost = user?.id === post.author.id;
  const followerCount = authorProfile?._count.followers ?? 0;
  const followingCount = authorProfile?._count.following ?? 0;
  const authorProfileHref = `/users/${encodeURIComponent(post.author.username)}`;

  return renderPostLayout(
    <article className="w-full max-w-[58rem] px-6 pb-28 pt-16 sm:px-8">
      <header className="mx-auto max-w-[52rem]">
        <h1 className="max-w-[46rem] text-[2.25rem] font-extrabold leading-[1.15] tracking-normal text-app-text sm:text-[2.85rem]">
          {post.title}
        </h1>

        {post.excerpt ? (
          <p className="mt-5 max-w-[46rem] text-lg leading-8 text-app-muted">{post.excerpt}</p>
        ) : null}

        <div className="mt-8 flex flex-wrap items-center gap-3 text-base text-app-muted">
          <Link
            href={authorProfileHref}
            className="app-interactive-motion inline-flex items-center gap-3 hover:text-app-text"
          >
            <Avatar name={post.author.username} size="md" src={post.author.avatar} />
            <span className="font-medium text-app-text">{post.author.username}</span>
          </Link>
          {!isOwnPost ? (
            <button
              type="button"
              disabled={activeAction === "follow"}
              onClick={() => void handleFollow()}
              className="app-interactive-motion rounded-full border border-app-text px-4 py-1.5 text-sm font-medium text-app-text hover:bg-app-text hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isFollowing ? t("following") : t("follow")}
            </button>
          ) : null}
          <span>{readTime}</span>
          <span aria-hidden="true">·</span>
          <span>{publishedDate}</span>
        </div>

        <PostActionBar
          bookmarked={interactionState.bookmarked}
          comments={post._count.comments}
          disabled={Boolean(activeAction)}
          liked={interactionState.liked}
          likes={post._count.likes}
          onBookmark={() => void handleToggleBookmark()}
          onComment={() => responsesRef.current?.scrollIntoView({ behavior: "smooth" })}
          onLike={() => void handleToggleLike()}
          onListen={handleListenToggle}
          onShare={() => void handleShare()}
          onVoicePreferenceChange={handleVoicePreferenceChange}
          speechStatus={speechStatus}
          voicePreference={voicePreference}
        />
      </header>

      {notice ? (
        <div className="mx-auto mt-5 max-w-[52rem] border border-app-border bg-app-muted-surface px-4 py-3 text-sm text-app-muted">
          {notice}
        </div>
      ) : null}

      <div className="mx-auto mt-12 max-w-[52rem] space-y-8">
        {contentBlocks.length > 0 ? (
          contentBlocks.map((block) => <PostContentBlock key={block.id} block={block} />)
        ) : (
          <p className="font-serif text-xl leading-9 text-app-muted">No article body.</p>
        )}
      </div>

      <div className="mx-auto mt-14 max-w-[52rem]">
        <PostActionBar
          bookmarked={interactionState.bookmarked}
          comments={post._count.comments}
          disabled={Boolean(activeAction)}
          liked={interactionState.liked}
          likes={post._count.likes}
          onBookmark={() => void handleToggleBookmark()}
          onComment={() => responsesRef.current?.scrollIntoView({ behavior: "smooth" })}
          onLike={() => void handleToggleLike()}
          onListen={handleListenToggle}
          onShare={() => void handleShare()}
          onVoicePreferenceChange={handleVoicePreferenceChange}
          speechStatus={speechStatus}
          voicePreference={voicePreference}
        />
      </div>

      <section className="mt-16 border-y border-app-border bg-white py-10">
        <div className="mx-auto flex max-w-[52rem] items-start justify-between gap-8">
          <div className="flex min-w-0 items-start gap-5">
            <Link
              href={authorProfileHref}
              aria-label={`View ${post.author.username} profile`}
              className="app-interactive-motion shrink-0 hover:opacity-80"
            >
              <Avatar name={post.author.username} size="lg" src={post.author.avatar} />
            </Link>
            <div>
              <p className="text-sm text-app-muted">{t("writtenBy")}</p>
              <Link href={authorProfileHref} className="app-interactive-motion hover:underline">
                <h2 className="mt-1 text-2xl font-extrabold text-app-text">{post.author.username}</h2>
              </Link>
              <p className="mt-2 text-base text-app-muted">
                {followerCount} {t("followers").toLowerCase()} · {followingCount} {t("following").toLowerCase()}
              </p>
              <p className="mt-5 max-w-2xl text-base leading-7 text-app-text">
                {authorProfile?.bio ?? ""}
              </p>
            </div>
          </div>
          {!isOwnPost ? (
            <button
              type="button"
              disabled={activeAction === "follow"}
              onClick={() => void handleFollow()}
              className="app-interactive-motion shrink-0 rounded-full border border-app-text px-5 py-2 text-base font-medium text-app-text hover:bg-app-text hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isFollowing ? t("following") : t("follow")}
            </button>
          ) : null}
        </div>
      </section>

      <section ref={responsesRef} className="mx-auto mt-20 max-w-[52rem]">
        <h2 className="text-3xl font-extrabold text-app-text">{t("responses")} ({post._count.comments})</h2>

        <form className="mt-8 flex items-start gap-4" onSubmit={(event) => void handleSubmitComment(event)}>
          <Link
            href="/profile"
            aria-label="View your profile"
            className="app-interactive-motion shrink-0 hover:opacity-80"
          >
            <Avatar name={user?.username ?? "You"} size="md" src={user?.avatar ?? null} />
          </Link>
          <div className="flex-1">
            <Link href="/profile" className="app-interactive-motion font-medium text-app-text hover:underline">
              {user?.username ?? "You"}
            </Link>
            <textarea
              value={commentText}
              onChange={(event) => setCommentText(event.target.value)}
              rows={3}
              className="mt-3 min-h-24 w-full resize-y bg-app-muted-surface px-4 py-3 text-base text-app-text outline-none transition focus:bg-white focus:ring-1 focus:ring-app-border"
              placeholder={t("whatAreYourThoughts")}
            />
            <div className="mt-3 flex justify-end">
              <button
                type="submit"
                disabled={!commentText.trim() || activeAction === "comment"}
                className="app-interactive-motion rounded-full bg-app-accent px-5 py-2 text-sm font-semibold text-white hover:bg-app-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
              >
                {t("respond")}
              </button>
            </div>
          </div>
        </form>

        <div className="mt-10 divide-y divide-app-border">
          {comments.map((comment) => (
            <CommentCard
              key={comment.id}
              activeCommentAction={activeCommentAction}
              comment={comment}
              currentUserAvatar={user?.avatar ?? null}
              currentUserName={user?.username ?? "You"}
              depth={0}
              onReplyTextChange={(commentId, value) => {
                setReplyTextByCommentId((current) => ({
                  ...current,
                  [commentId]: value,
                }));
              }}
              onSubmitReply={handleSubmitReply}
              onToggleClap={handleToggleCommentClap}
              onToggleReply={(commentId) => {
                setReplyingToCommentId((current) => (current === commentId ? null : commentId));
              }}
              replyingToCommentId={replyingToCommentId}
              replyTextByCommentId={replyTextByCommentId}
            />
          ))}
          {comments.length === 0 ? (
            <p className="py-10 text-base text-app-muted">No responses yet.</p>
          ) : null}
        </div>
      </section>
    </article>,
  );
}

function PostActionBar({
  bookmarked,
  comments,
  disabled,
  liked,
  likes,
  onBookmark,
  onComment,
  onLike,
  onListen,
  onShare,
  onVoicePreferenceChange,
  speechStatus,
  voicePreference,
}: {
  bookmarked: boolean;
  comments: number;
  disabled: boolean;
  liked: boolean;
  likes: number;
  onBookmark: () => void;
  onComment: () => void;
  onLike: () => void;
  onListen: () => void;
  onShare: () => void;
  onVoicePreferenceChange: (preference: VoicePreference) => void;
  speechStatus: SpeechStatus;
  voicePreference: VoicePreference;
}) {
  const { t } = useI18n();
  const shareMenuRef = useRef<HTMLDivElement | null>(null);
  const [isShareMenuOpen, setIsShareMenuOpen] = useState(false);
  const listenLabel =
    speechStatus === "playing"
      ? t("pauseListening")
      : speechStatus === "paused"
        ? t("resumeListening")
        : t("listen");

  useEffect(() => {
    if (!isShareMenuOpen) {
      return;
    }

    const onPointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        shareMenuRef.current &&
        !shareMenuRef.current.contains(event.target)
      ) {
        setIsShareMenuOpen(false);
      }
    };

    window.addEventListener("pointerdown", onPointerDown);

    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [isShareMenuOpen]);

  function openShareTarget(target: ShareTarget) {
    if (typeof window === "undefined") {
      return;
    }

    const shareUrl = encodeURIComponent(window.location.href);
    const shareTitle = encodeURIComponent(document.title || "ArticleX");
    const targetUrl = getShareUrl(target, shareUrl, shareTitle);

    window.open(targetUrl, "_blank", "noopener,noreferrer");
    setIsShareMenuOpen(false);
  }

  return (
    <div className="mt-10 flex items-center justify-between border-y border-app-border py-3 text-app-muted">
      <div className="flex items-center gap-5">
        <ActionButton active={liked} count={likes} disabled={disabled} label={t("like")} onClick={onLike}>
          <Icon name="clap" />
        </ActionButton>
        <ActionButton count={comments} disabled={disabled} label={t("respond")} onClick={onComment}>
          <Icon name="comment" />
        </ActionButton>
        <IconButton disabled={disabled} label={t("repost")}>
          <Icon name="repost" />
        </IconButton>
      </div>

      <div className="flex items-center gap-5">
        <IconButton active={bookmarked} disabled={disabled} label={t("save")} onClick={onBookmark}>
          <Icon name="bookmark" />
        </IconButton>
        <div className="flex items-center gap-2">
          <IconButton active={speechStatus !== "idle"} disabled={disabled} label={listenLabel} onClick={onListen}>
            <Icon name={speechStatus === "playing" ? "pause" : "play"} />
          </IconButton>
          <select
            aria-label={t("voice")}
            value={voicePreference}
            onChange={(event) => {
              onVoicePreferenceChange(event.target.value as VoicePreference);
            }}
            className="h-8 rounded-full border border-app-border bg-white px-2 text-xs font-medium text-app-muted outline-none transition hover:text-app-text focus:border-app-text"
          >
            <option value="female">{t("female")}</option>
            <option value="male">{t("male")}</option>
          </select>
        </div>
        <div ref={shareMenuRef} className="relative">
          <IconButton
            active={isShareMenuOpen}
            disabled={disabled}
            label={t("share")}
            onClick={() => {
              setIsShareMenuOpen((current) => !current);
            }}
          >
            <Icon name="share" />
          </IconButton>

          {isShareMenuOpen ? (
            <div className="app-panel-motion absolute right-0 top-[calc(100%+0.65rem)] z-30 w-64 border border-app-border bg-white py-2 text-app-muted shadow-[0_8px_22px_rgba(0,0,0,0.13)]">
              <span className="absolute -top-1.5 right-7 h-3 w-3 rotate-45 border-l border-t border-app-border bg-white" />
              <ShareMenuButton
                icon="link"
                label={t("copyLink")}
                onClick={() => {
                  onShare();
                  setIsShareMenuOpen(false);
                }}
              />
              <div className="my-1.5 border-t border-app-border" />
              <ShareMenuButton
                icon="bluesky"
                label={t("shareOnBluesky")}
                onClick={() => openShareTarget("bluesky")}
              />
              <ShareMenuButton
                icon="facebook"
                label={t("shareOnFacebook")}
                onClick={() => openShareTarget("facebook")}
              />
              <ShareMenuButton
                icon="linkedin"
                label={t("shareOnLinkedIn")}
                onClick={() => openShareTarget("linkedin")}
              />
              <ShareMenuButton
                icon="threads"
                label={t("shareOnThreads")}
                onClick={() => openShareTarget("threads")}
              />
              <ShareMenuButton
                icon="x"
                label={t("shareOnX")}
                onClick={() => openShareTarget("x")}
              />
            </div>
          ) : null}
        </div>
        <IconButton disabled={disabled} label={t("more")}>
          <Icon name="dots" />
        </IconButton>
      </div>
    </div>
  );
}

type ShareTarget = "bluesky" | "facebook" | "linkedin" | "threads" | "x";
type ShareMenuIconName = ShareTarget | "link";

function getShareUrl(target: ShareTarget, shareUrl: string, shareTitle: string) {
  if (target === "bluesky") {
    return `https://bsky.app/intent/compose?text=${shareTitle}%20${shareUrl}`;
  }

  if (target === "facebook") {
    return `https://www.facebook.com/sharer/sharer.php?u=${shareUrl}`;
  }

  if (target === "linkedin") {
    return `https://www.linkedin.com/sharing/share-offsite/?url=${shareUrl}`;
  }

  if (target === "threads") {
    return `https://www.threads.net/intent/post?text=${shareTitle}%20${shareUrl}`;
  }

  return `https://twitter.com/intent/tweet?text=${shareTitle}&url=${shareUrl}`;
}

function ShareMenuButton({
  icon,
  label,
  onClick,
}: {
  icon: ShareMenuIconName;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="app-interactive-motion flex w-full items-center gap-3 px-5 py-2 text-left text-sm font-medium text-app-muted hover:bg-app-muted-surface hover:text-app-text"
    >
      <ShareMenuIcon name={icon} />
      <span>{label}</span>
    </button>
  );
}

function ShareMenuIcon({ name }: { name: ShareMenuIconName }) {
  const shared = "h-5 w-5 shrink-0 text-app-muted";

  if (name === "link") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="none">
        <path
          d="m10.5 13.5 3-3m-4.7.7-1.4 1.4a3.3 3.3 0 0 0 4.7 4.7l2-2a3.3 3.3 0 0 0 0-4.7m1.1 2.2 1.4-1.4a3.3 3.3 0 0 0-4.7-4.7l-2 2a3.3 3.3 0 0 0 0 4.7"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.7"
        />
      </svg>
    );
  }

  if (name === "bluesky") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={shared} fill="currentColor">
        <path d="M6.1 5.2c2.3 1.7 4.7 5.1 5.2 7.1.5-2 2.9-5.4 5.2-7.1 1.7-1.2 4.4-2.2 4.4.8 0 .6-.3 5.2-.6 5.9-.8 2.6-3.5 3.3-6 2.9 4.3.7 5.4 3.2 3 5.7-4.5 4.6-6.5-1.2-7-2.7-.1-.3-.1-.4-.2-.4s-.1.1-.2.4c-.5 1.5-2.5 7.3-7 2.7-2.4-2.5-1.3-5 3-5.7-2.5.4-5.2-.3-6-2.9-.3-.7-.6-5.3-.6-5.9 0-3 2.7-2 4.4-.8Z" />
      </svg>
    );
  }

  if (name === "facebook") {
    return (
      <span className={`${shared} grid place-items-center rounded-full bg-app-muted text-sm font-extrabold text-white`}>
        f
      </span>
    );
  }

  if (name === "linkedin") {
    return (
      <span className={`${shared} grid place-items-center rounded-sm bg-app-muted text-xs font-extrabold text-white`}>
        in
      </span>
    );
  }

  if (name === "threads") {
    return (
      <span className={`${shared} grid place-items-center rounded-full border-2 border-app-muted text-lg font-bold leading-none`}>
        @
      </span>
    );
  }

  return (
    <span className={`${shared} grid place-items-center text-2xl font-light leading-none`}>
      X
    </span>
  );
}

function CommentCard({
  activeCommentAction,
  comment,
  currentUserAvatar,
  currentUserName,
  depth,
  onReplyTextChange,
  onSubmitReply,
  onToggleClap,
  onToggleReply,
  replyingToCommentId,
  replyTextByCommentId,
}: {
  activeCommentAction: string | null;
  comment: CommentItem;
  currentUserAvatar: string | null;
  currentUserName: string;
  depth: number;
  onReplyTextChange: (commentId: string, value: string) => void;
  onSubmitReply: (event: FormEvent<HTMLFormElement>, parentId: string) => void;
  onToggleClap: (comment: CommentItem) => void;
  onToggleReply: (commentId: string) => void;
  replyingToCommentId: string | null;
  replyTextByCommentId: Record<string, string>;
}) {
  const authorProfileHref = `/users/${encodeURIComponent(comment.author.username)}`;
  const isReplying = replyingToCommentId === comment.id;
  const replyText = replyTextByCommentId[comment.id] ?? "";
  const clapActionKey = `comment-clap:${comment.id}`;
  const replyActionKey = `comment-reply:${comment.id}`;
  const replies = comment.replies ?? [];

  return (
    <article className="py-7">
      <div className="flex items-start justify-between gap-6">
        <div className="flex items-start gap-4">
          <Link
            href={authorProfileHref}
            aria-label={`View ${comment.author.username} profile`}
            className="app-interactive-motion shrink-0 hover:opacity-80"
          >
            <Avatar name={comment.author.username} size="md" src={comment.author.avatar} />
          </Link>
          <div>
            <Link href={authorProfileHref} className="app-interactive-motion font-medium text-app-text hover:underline">
              {comment.author.username}
            </Link>
            <p className="text-sm text-app-muted">{formatRelativeDate(comment.createdAt)}</p>
          </div>
        </div>
        <button type="button" aria-label="More response actions" className="text-app-muted">
          <Icon name="dots" />
        </button>
      </div>
      <p className="mt-5 whitespace-pre-wrap text-base leading-7 text-app-text">{comment.content}</p>
      <div className="mt-5 flex items-center gap-5 text-app-muted">
        <ActionButton
          active={Boolean(comment.clapped)}
          count={comment._count?.claps ?? 0}
          disabled={activeCommentAction === clapActionKey}
          label={comment.clapped ? "Remove clap" : "Clap for response"}
          onClick={() => {
            onToggleClap(comment);
          }}
        >
          <Icon name="clap" />
        </ActionButton>
        {depth === 0 ? (
          <button
            type="button"
            onClick={() => {
              onToggleReply(comment.id);
            }}
            className="text-sm font-medium text-app-text underline-offset-4 hover:underline"
          >
            {isReplying ? "Cancel" : "Reply"}
          </button>
        ) : null}
      </div>

      {isReplying && depth === 0 ? (
        <form className="mt-5 flex items-start gap-3" onSubmit={(event) => onSubmitReply(event, comment.id)}>
          <Avatar name={currentUserName} size="md" src={currentUserAvatar} />
          <div className="flex-1">
            <textarea
              value={replyText}
              onChange={(event) => {
                onReplyTextChange(comment.id, event.target.value);
              }}
              rows={2}
              className="min-h-20 w-full resize-y bg-app-muted-surface px-4 py-3 text-sm text-app-text outline-none transition focus:bg-white focus:ring-1 focus:ring-app-border"
              placeholder={`Reply to ${comment.author.username}`}
            />
            <div className="mt-3 flex justify-end">
              <button
                type="submit"
                disabled={!replyText.trim() || activeCommentAction === replyActionKey}
                className="app-interactive-motion rounded-full bg-app-accent px-4 py-1.5 text-sm font-semibold text-white hover:bg-app-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
              >
                Reply
              </button>
            </div>
          </div>
        </form>
      ) : null}

      {replies.length > 0 ? (
        <div className="mt-6 space-y-6 border-l border-app-border pl-5">
          {replies.map((reply) => (
            <CommentCard
              key={reply.id}
              activeCommentAction={activeCommentAction}
              comment={reply}
              currentUserAvatar={currentUserAvatar}
              currentUserName={currentUserName}
              depth={depth + 1}
              onReplyTextChange={onReplyTextChange}
              onSubmitReply={onSubmitReply}
              onToggleClap={onToggleClap}
              onToggleReply={onToggleReply}
              replyingToCommentId={replyingToCommentId}
              replyTextByCommentId={replyTextByCommentId}
            />
          ))}
        </div>
      ) : null}
    </article>
  );
}

function updateCommentTree(
  comments: CommentItem[],
  commentId: string,
  updater: (comment: CommentItem) => CommentItem,
): CommentItem[] {
  return comments.map((comment) => {
    if (comment.id === commentId) {
      return updater(comment);
    }

    return {
      ...comment,
      replies: comment.replies
        ? updateCommentTree(comment.replies, commentId, updater)
        : comment.replies,
    };
  });
}

function insertReplyIntoCommentTree(
  comments: CommentItem[],
  parentId: string,
  reply: CommentItem,
): CommentItem[] {
  return comments.map((comment) => {
    if (comment.id === parentId) {
      return {
        ...comment,
        replies: [...(comment.replies ?? []), reply],
        _count: {
          ...comment._count,
          replies: (comment._count?.replies ?? 0) + 1,
        },
      };
    }

    return {
      ...comment,
      replies: comment.replies
        ? insertReplyIntoCommentTree(comment.replies, parentId, reply)
        : comment.replies,
    };
  });
}

function Avatar({
  name,
  size,
  src,
}: {
  name: string;
  size: "md" | "lg";
  src: string | null;
}) {
  const sizeClass = size === "lg" ? "size-16 text-xl" : "size-10 text-sm";

  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt="" className={`${sizeClass} shrink-0 rounded-full object-cover`} />
    );
  }

  return (
    <span
      className={`${sizeClass} grid shrink-0 place-items-center rounded-full bg-app-muted-surface font-semibold text-app-text`}
    >
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

function PostContentBlock({ block }: { block: ContentBlock }) {
  if (block.type === "image") {
    return (
      <figure>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={block.src} alt={block.alt} className="max-h-[42rem] w-full object-cover" />
      </figure>
    );
  }

  if (block.type === "video") {
    return <video src={block.src} controls className="max-h-[42rem] w-full bg-black" />;
  }

  if (block.type === "code") {
    return (
      <pre className="overflow-x-auto bg-app-text p-5 text-sm leading-7 text-white">
        <code>{block.code}</code>
      </pre>
    );
  }

  if (block.type === "heading") {
    return <h2 className="pt-4 text-2xl font-extrabold leading-tight">{block.text}</h2>;
  }

  if (block.type === "hr") {
    return <hr className="border-app-border" />;
  }

  return (
    <p className="whitespace-pre-wrap font-serif text-[1.32rem] leading-[1.75] text-app-text">
      {block.text}
    </p>
  );
}

function ActionButton({
  active,
  children,
  count,
  disabled,
  label,
  onClick,
}: {
  active?: boolean;
  children: React.ReactNode;
  count: number;
  disabled?: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`app-interactive-motion inline-flex h-9 items-center gap-2 hover:text-app-text disabled:cursor-not-allowed disabled:opacity-45 ${
        active ? "font-semibold text-app-text" : ""
      }`}
    >
      {children}
      <span className="text-sm">{formatCompactCount(count)}</span>
    </button>
  );
}

function IconButton({
  active,
  children,
  disabled,
  label,
  onClick,
}: {
  active?: boolean;
  children: React.ReactNode;
  disabled?: boolean;
  label: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`app-interactive-motion grid h-9 w-9 place-items-center hover:text-app-text disabled:cursor-not-allowed disabled:opacity-45 ${
        active ? "text-app-text" : ""
      }`}
    >
      {children}
    </button>
  );
}

function parsePostContent(content: string): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  const chunks = content
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);

  for (const [index, chunk] of chunks.entries()) {
    const imageMatch = chunk.match(/^!\[(.*?)]\((https?:\/\/.*?)\)$/);
    const videoMatch = chunk.match(/^<video\s+controls\s+src="(https?:\/\/.*?)"><\/video>$/);
    const codeMatch = chunk.match(/^```([a-zA-Z0-9_-]*)\n([\s\S]*?)```$/);

    if (imageMatch) {
      blocks.push({
        id: `image-${index}`,
        type: "image",
        alt: imageMatch[1] || "Post image",
        src: imageMatch[2],
      });
      continue;
    }

    if (videoMatch) {
      blocks.push({
        id: `video-${index}`,
        type: "video",
        src: videoMatch[1],
      });
      continue;
    }

    if (codeMatch) {
      blocks.push({
        id: `code-${index}`,
        type: "code",
        language: codeMatch[1] || undefined,
        code: codeMatch[2],
      });
      continue;
    }

    if (chunk === "---") {
      blocks.push({ id: `hr-${index}`, type: "hr" });
      continue;
    }

    if (chunk.startsWith("## ")) {
      blocks.push({ id: `heading-${index}`, type: "heading", text: chunk.slice(3) });
      continue;
    }

    blocks.push({ id: `paragraph-${index}`, type: "paragraph", text: chunk });
  }

  return blocks;
}

function buildPostSpeechText(post: PostSummary, blocks: ContentBlock[]) {
  const readableBlocks = blocks
    .filter((block): block is Extract<ContentBlock, { type: "heading" | "paragraph" }> =>
      block.type === "heading" || block.type === "paragraph",
    )
    .map((block) => block.text.trim())
    .filter(Boolean);

  return [post.title, post.excerpt, ...readableBlocks]
    .filter(Boolean)
    .join(". ")
    .replace(/\s+/g, " ")
    .trim();
}

function selectNarrationVoice(voices: SpeechSynthesisVoice[], preference: VoicePreference) {
  const preferredLanguageVoices = voices.filter((voice) => voice.lang.toLowerCase().startsWith("en"));
  const candidateVoices = preferredLanguageVoices.length > 0 ? preferredLanguageVoices : voices;
  const femaleNames = ["female", "woman", "zira", "susan", "samantha", "aria", "jenny", "joanna"];
  const maleNames = ["male", "man", "david", "mark", "guy", "daniel", "george", "matthew"];
  const keywords = preference === "female" ? femaleNames : maleNames;

  return (
    candidateVoices.find((voice) =>
      keywords.some((keyword) => voice.name.toLowerCase().includes(keyword)),
    ) ??
    candidateVoices[0] ??
    null
  );
}

function estimateReadTime(content?: string) {
  const words = (content ?? "").replace(/<[^>]*>/g, " ").trim().split(/\s+/).filter(Boolean);
  return `${Math.max(1, Math.ceil(words.length / 220))} min read`;
}

function formatCompactCount(value: number) {
  if (value < 1000) {
    return `${value}`;
  }

  return `${(value / 1000).toFixed(value >= 10000 ? 0 : 1).replace(/\.0$/, "")}K`;
}

function formatRelativeDate(value: string) {
  const date = new Date(value);
  const diffMs = Date.now() - date.getTime();
  const diffDays = Math.floor(diffMs / (24 * 60 * 60 * 1000));

  if (diffDays <= 0) {
    return "Today";
  }

  if (diffDays === 1) {
    return "1 day ago";
  }

  return `${diffDays} days ago`;
}

function Icon({
  className = "h-5 w-5",
  name,
}: {
  className?: string;
  name: "bookmark" | "clap" | "comment" | "dots" | "pause" | "play" | "repost" | "share";
}) {
  if (name === "clap") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none">
        <path
          d="M8.7 11.2 6.9 7.7a1.5 1.5 0 0 1 2.7-1.4l2 3.9m.5 1.1-1.9-6a1.45 1.45 0 0 1 2.8-.9l2.1 6.7m-.2.1-.4-4.2a1.45 1.45 0 0 1 2.9-.3l.6 6.7"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.55"
        />
        <path
          d="M8.5 11.2c-1.6-.8-3.1.9-2.1 2.3l2.9 4.1a5.2 5.2 0 0 0 9.5-3.5l-.3-2.1"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.55"
        />
      </svg>
    );
  }

  if (name === "comment") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none">
        <path
          d="M5.5 6.5h13v9h-5.2L9 18.6v-3.1H5.5v-9Z"
          stroke="currentColor"
          strokeLinejoin="round"
          strokeWidth="1.6"
        />
      </svg>
    );
  }

  if (name === "repost") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none">
        <path d="M7 7h9.5l-2-2M17 17H7.5l2 2" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" />
        <path d="M17 7v4M7 17v-4" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" />
      </svg>
    );
  }

  if (name === "bookmark") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none">
        <path
          d="M7 4.75h10v15l-5-3.1-5 3.1v-15Z"
          fill="currentColor"
          fillOpacity="0.08"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.6"
        />
      </svg>
    );
  }

  if (name === "play") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none">
        <circle cx="12" cy="12" r="8.25" stroke="currentColor" strokeWidth="1.6" />
        <path d="m10.3 8.8 5.1 3.2-5.1 3.2V8.8Z" fill="currentColor" />
      </svg>
    );
  }

  if (name === "pause") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none">
        <circle cx="12" cy="12" r="8.25" stroke="currentColor" strokeWidth="1.6" />
        <path d="M9.2 8.5h2v7h-2v-7Zm3.6 0h2v7h-2v-7Z" fill="currentColor" />
      </svg>
    );
  }

  if (name === "share") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none">
        <path d="M12 15V4m0 0 3.5 3.5M12 4 8.5 7.5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" />
        <path d="M6.5 11.5v7h11v-7" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" />
      </svg>
    );
  }

  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="currentColor">
      <circle cx="6" cy="12" r="1.5" />
      <circle cx="12" cy="12" r="1.5" />
      <circle cx="18" cy="12" r="1.5" />
    </svg>
  );
}
