"use client";

import Link from "next/link";
import type { PostSummary } from "@/app/lib/types";
import type { ReactNode } from "react";

interface InteractionState {
  liked: boolean;
  bookmarked: boolean;
}

interface PostCardProps {
  post: PostSummary;
  isAuthenticated: boolean;
  interactionState?: InteractionState;
  onToggleLike: (postId: string, liked: boolean) => Promise<void>;
  onToggleBookmark: (postId: string, bookmarked: boolean) => Promise<void>;
  onTopicSelect?: (topic: string) => void;
  activeAction: string | null;
}

export function PostCard({
  post,
  isAuthenticated,
  interactionState,
  onToggleLike,
  onToggleBookmark,
  onTopicSelect,
  activeAction,
}: PostCardProps) {
  const tags = post.tags ?? [];
  const likeActionKey = `like:${post.id}`;
  const bookmarkActionKey = `bookmark:${post.id}`;
  const publishedDate = new Date(post.publishedAt ?? post.createdAt).toLocaleDateString();
  const authorName = post.author.username;
  const authorProfileHref = `/users/${encodeURIComponent(authorName)}`;
  const sourceLabel = post.category?.name
    ? `In ${post.category.name} by ${authorName}`
    : `By ${authorName}`;
  const thumbnail = extractFirstImage(post.content);
  const preview = post.excerpt ?? extractPostPreview(post.content);

  return (
    <article className="border-b border-app-border py-8">
      <div className="flex items-start justify-between gap-6">
        <div className="min-w-0 flex-1">
          <Link
            href={authorProfileHref}
            className="app-interactive-motion flex w-fit max-w-full items-center gap-2 text-sm text-app-muted hover:text-app-text"
          >
            <Avatar name={authorName} src={post.author.avatar} />
            <span className="truncate text-app-text">{sourceLabel}</span>
          </Link>

          <Link
            href={`/posts/${post.slug}`}
            className="group block"
            aria-label={`Read ${post.title}`}
          >
            <h2 className="mt-4 text-2xl font-extrabold leading-tight text-app-text group-hover:underline">
              {post.title}
            </h2>

            <p className="mt-2 line-clamp-2 max-w-2xl text-base leading-relaxed text-app-muted">
              {preview}
            </p>
          </Link>

          <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3 text-sm text-app-muted">
            <Icon name="star" className="h-4 w-4 text-[#ffc017]" />
            <span>{publishedDate}</span>
            <ActionButton
              label={interactionState?.liked ? "Unlike" : "Like"}
              disabled={!isAuthenticated || activeAction === likeActionKey}
              active={Boolean(interactionState?.liked)}
              count={post._count.likes}
              onClick={() => {
                void onToggleLike(post.id, Boolean(interactionState?.liked));
              }}
            >
              <Icon name="heart" />
            </ActionButton>
            <span className="inline-flex items-center gap-1.5">
              <Icon name="comment" />
              {formatCompactCount(post._count.comments)}
            </span>

            <div className="ml-auto flex items-center gap-3">
              <IconButton
                label={interactionState?.bookmarked ? "Remove bookmark" : "Bookmark"}
                disabled={!isAuthenticated || activeAction === bookmarkActionKey}
                active={Boolean(interactionState?.bookmarked)}
                onClick={() => {
                  void onToggleBookmark(post.id, Boolean(interactionState?.bookmarked));
                }}
              >
                <Icon name="bookmark" />
              </IconButton>
              <button
                type="button"
                aria-label="More actions"
                className="app-interactive-motion grid h-8 w-8 place-items-center text-app-muted hover:text-app-text"
              >
                <Icon name="dots" />
              </button>
            </div>
          </div>

          {tags.length > 0 ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {tags.slice(0, 4).map((tag) => (
                <button
                  key={`${post.id}-${tag.id}`}
                  type="button"
                  onClick={() => {
                    onTopicSelect?.(tag.name);
                  }}
                  className="app-interactive-motion rounded-full bg-app-muted-surface px-3 py-1 text-xs text-app-muted hover:bg-black/[0.08] hover:text-app-text"
                >
                  {tag.name}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {thumbnail ? (
          <Link
            href={`/posts/${post.slug}`}
            aria-label={`Read ${post.title}`}
            className="app-interactive-motion mt-10 hidden h-32 w-48 shrink-0 overflow-hidden rounded-sm bg-app-muted-surface sm:block"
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
    </article>
  );
}

export function extractFirstImage(content?: string) {
  if (!content) {
    return null;
  }

  const match = content.match(/!\[([^\]]*)]\((https?:\/\/[^)\s]+)\)/);

  if (!match) {
    return null;
  }

  return {
    alt: match[1] || "Post image",
    src: match[2],
  };
}

function extractPostPreview(content?: string) {
  if (!content) {
    return "No excerpt provided.";
  }

  const cleanText = content
    .replace(/!\[[^\]]*]\([^)]+\)/g, " ")
    .replace(/<video[^>]*><\/video>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return cleanText.slice(0, 180) || "Media story";
}

function Avatar({ name, src }: { name: string; src: string | null }) {
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt="" className="h-6 w-6 rounded-full object-cover" />
    );
  }

  return (
    <span className="grid h-6 w-6 place-items-center rounded-full bg-app-muted-surface text-xs font-semibold text-app-text">
      {name.charAt(0).toUpperCase()}
    </span>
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
  children: ReactNode;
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
      className={`app-interactive-motion inline-flex h-8 items-center gap-1.5 text-app-muted hover:text-app-text disabled:cursor-not-allowed disabled:opacity-45 ${
        active ? "font-semibold text-app-text" : ""
      }`}
    >
      {children}
      <span>{formatCompactCount(count)}</span>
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
  children: ReactNode;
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
      className={`app-interactive-motion grid h-8 w-8 place-items-center text-app-muted hover:text-app-text disabled:cursor-not-allowed disabled:opacity-45 ${
        active ? "text-app-text" : ""
      }`}
    >
      {children}
    </button>
  );
}

function formatCompactCount(value: number) {
  if (value < 1000) {
    return `${value}`;
  }

  return `${(value / 1000).toFixed(value >= 10000 ? 0 : 1).replace(/\.0$/, "")}K`;
}

function Icon({
  className = "h-5 w-5",
  name,
}: {
  className?: string;
  name: "bookmark" | "comment" | "dots" | "heart" | "star";
}) {
  if (name === "star") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="currentColor">
        <path d="m12 2 2.6 6.8L22 12l-7.4 3.2L12 22l-2.6-6.8L2 12l7.4-3.2L12 2Z" />
      </svg>
    );
  }

  if (name === "comment") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="currentColor">
        <path d="M6.25 5A3.25 3.25 0 0 0 3 8.25v4.5A3.25 3.25 0 0 0 6.25 16H10l4.4 3.3a1 1 0 0 0 1.6-.8V16h1.75A3.25 3.25 0 0 0 21 12.75v-4.5A3.25 3.25 0 0 0 17.75 5H6.25Z" />
      </svg>
    );
  }

  if (name === "dots") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="currentColor">
        <circle cx="6" cy="12" r="1.5" />
        <circle cx="12" cy="12" r="1.5" />
        <circle cx="18" cy="12" r="1.5" />
      </svg>
    );
  }

  if (name === "bookmark") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none">
        <path
          d="M7 4.75h10v15l-5-3.1-5 3.1v-15Z"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.6"
        />
      </svg>
    );
  }

  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none">
      <path
        d="M12 20.5s-7.5-4.7-9.1-10A4.6 4.6 0 0 1 11.1 6l.9 1 .9-1a4.6 4.6 0 0 1 8.2 4.5c-1.6 5.3-9.1 10-9.1 10Z"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.6"
      />
    </svg>
  );
}
