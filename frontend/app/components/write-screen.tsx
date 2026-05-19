"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent } from "react";
import { useAuth } from "@/app/components/auth-provider";
import { useI18n } from "@/app/lib/i18n";
import type { PostSummary } from "@/app/lib/types";
import { DottedSurface } from "@/components/dotted-surface";

interface CreatePostFormState {
  title: string;
  excerpt: string;
  tags: string;
  category: string;
  status: "DRAFT" | "PUBLISHED";
}

interface UploadedMedia {
  url: string;
  publicId: string;
  resourceType: "image" | "video";
  originalFilename?: string;
}

interface TextBlock {
  id: string;
  type: "text";
  text: string;
}

interface MediaBlock {
  id: string;
  type: "media";
  alt: string;
  url: string;
  resourceType: "image" | "video";
}

type EditorBlock = TextBlock | MediaBlock;
type EditorTool = "image" | "unsplash" | "video" | "embed" | "code" | "part";

const INITIAL_FORM: CreatePostFormState = {
  title: "",
  excerpt: "",
  tags: "",
  category: "",
  status: "DRAFT",
};

const TOOL_LABELS: Record<EditorTool, string> = {
  image: "Add an image",
  unsplash: "Add an image from Unsplash",
  video: "Add a video",
  embed: "Add an embed",
  code: "Add a new code block",
  part: "Add a new part",
};

const TOOL_BLOCKS: Record<Exclude<EditorTool, "image" | "unsplash" | "video">, string> = {
  embed: '<iframe src="https://example.com/embed" title="Embedded content"></iframe>',
  code: "```tsx\nfunction Example() {\n  return <article>New code block</article>;\n}\n```",
  part: "---\n\n## New part\n\nStart the next section here.",
};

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

function createId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function parseTopicTags(tags: string) {
  return tags
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

export function WriteScreen() {
  const { authRequest, user } = useAuth();
  const { language, setLanguage, t } = useI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const editSlug = searchParams.get("edit");

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const insertionRef = useRef<{ blockId: string; selectionStart: number; selectionEnd: number } | null>(
    null,
  );
  const [form, setForm] = useState<CreatePostFormState>(INITIAL_FORM);
  const [blocks, setBlocks] = useState<EditorBlock[]>([
    { id: createId("text"), type: "text", text: "" },
  ]);
  const [activeTextBlockId, setActiveTextBlockId] = useState<string | null>(blocks[0]?.id ?? null);
  const [openToolbarBlockId, setOpenToolbarBlockId] = useState<string | null>(null);
  const [uploadAccept, setUploadAccept] = useState("image/*");
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [isLoadingStory, setIsLoadingStory] = useState(Boolean(editSlug));
  const [isPublishing, setIsPublishing] = useState(false);
  const [isUploadingMedia, setIsUploadingMedia] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [topicDraft, setTopicDraft] = useState("");
  const avatar = user?.avatar;
  const userName = user?.username ?? "Writer";
  const content = buildPostContent(blocks);
  const selectedTopics = parseTopicTags(form.tags);
  const normalizedSelectedTopics = selectedTopics.map((topic) => topic.toLowerCase());
  const cleanTopicDraft = topicDraft.trim().replace(/\s+/g, " ");
  const topicSuggestions = cleanTopicDraft
    ? RECOMMENDED_TOPICS.filter(
        (topic) =>
          topic.toLowerCase().includes(cleanTopicDraft.toLowerCase()) &&
          !normalizedSelectedTopics.includes(topic.toLowerCase()),
      ).slice(0, 5)
    : [];
  const canAddCustomTopic =
    cleanTopicDraft.length > 0 &&
    !normalizedSelectedTopics.includes(cleanTopicDraft.toLowerCase()) &&
    !RECOMMENDED_TOPICS.some((topic) => topic.toLowerCase() === cleanTopicDraft.toLowerCase());
  const canPublish = form.title.trim().length >= 6 && content.trim().length >= 20;

  useEffect(() => {
    const timeoutId = window.setTimeout(async () => {
      if (!editSlug) {
        setEditingPostId(null);
        setIsLoadingStory(false);
        return;
      }

      setIsLoadingStory(true);
      setNotice(null);

      try {
        const response = await authRequest<{ post: PostSummary }>(
          `/posts/posts/${encodeURIComponent(editSlug)}`,
        );
        const nextBlocks = parseEditorContent(response.post.content);
        const firstTextBlock = nextBlocks.find((block): block is TextBlock => block.type === "text");

        setEditingPostId(response.post.id);
        setForm({
          title: response.post.title,
          excerpt: response.post.excerpt ?? "",
          tags: (response.post.tags ?? response.post.postTags?.map((item) => item.tag) ?? [])
            .map((tag) => tag.name)
            .join(", "),
          category: response.post.category?.name ?? "",
          status: response.post.status,
        });
        setBlocks(nextBlocks);
        setActiveTextBlockId(firstTextBlock?.id ?? null);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "Could not load story.");
      } finally {
        setIsLoadingStory(false);
      }
    }, 0);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [authRequest, editSlug]);

  function captureInsertion(textarea: HTMLTextAreaElement, blockId: string) {
    insertionRef.current = {
      blockId,
      selectionStart: textarea.selectionStart ?? 0,
      selectionEnd: textarea.selectionEnd ?? textarea.selectionStart ?? 0,
    };
  }

  function updateTextBlock(blockId: string, text: string) {
    setBlocks((current) =>
      current.map((block) => (block.id === blockId && block.type === "text" ? { ...block, text } : block)),
    );
  }

  function insertTextIntoActiveBlock(text: string, message: string) {
    const insertion = insertionRef.current;
    const targetBlockId = insertion?.blockId ?? activeTextBlockId;

    if (!targetBlockId) {
      return;
    }

    setBlocks((current) =>
      current.map((block) => {
        if (block.id !== targetBlockId || block.type !== "text") {
          return block;
        }

        const selectionStart = insertion?.selectionStart ?? block.text.length;
        const selectionEnd = insertion?.selectionEnd ?? selectionStart;
        const nextText = `${block.text.slice(0, selectionStart).trimEnd()}\n\n${text}\n\n${block.text
          .slice(selectionEnd)
          .trimStart()}`.trim();

        return { ...block, text: nextText };
      }),
    );
    setNotice(message);
    setOpenToolbarBlockId(null);
  }

  function insertMediaBlock(media: Omit<MediaBlock, "type">) {
    const insertion = insertionRef.current;
    const targetBlockId = insertion?.blockId ?? activeTextBlockId;
    const mediaBlock: MediaBlock = { ...media, type: "media" };
    const trailingTextId = createId("text");

    setBlocks((current) => {
      const targetIndex = current.findIndex((block) => block.id === targetBlockId);

      if (targetIndex === -1 || current[targetIndex]?.type !== "text") {
        return [...current, mediaBlock, { id: trailingTextId, type: "text", text: "" }];
      }

      const target = current[targetIndex] as TextBlock;
      const selectionStart = insertion?.selectionStart ?? target.text.length;
      const selectionEnd = insertion?.selectionEnd ?? selectionStart;
      const before = target.text.slice(0, selectionStart).trimEnd();
      const after = target.text.slice(selectionEnd).trimStart();
      const nextBlocks: EditorBlock[] = [];

      if (before) {
        nextBlocks.push({ ...target, text: before });
      } else {
        nextBlocks.push({ ...target, text: "" });
      }

      nextBlocks.push(mediaBlock);
      nextBlocks.push({ id: trailingTextId, type: "text", text: after });

      return [
        ...current.slice(0, targetIndex),
        ...nextBlocks,
        ...current.slice(targetIndex + 1),
      ];
    });

    setActiveTextBlockId(trailingTextId);
    setOpenToolbarBlockId(null);
  }

  async function handleMediaSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    const mediaKind = file.type.startsWith("video/") ? "video" : "image";
    const formData = new FormData();
    formData.append("file", file);

    setIsUploadingMedia(true);
    setNotice("Uploading media...");

    try {
      const response = await authRequest<{ media: UploadedMedia }>("/posts/media", {
        method: "POST",
        body: formData,
      });

      insertMediaBlock({
        id: response.media.publicId,
        alt: response.media.originalFilename ?? file.name,
        url: response.media.url,
        resourceType: response.media.resourceType,
      });
      setNotice(`${mediaKind === "video" ? "Video" : "Image"} uploaded.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not upload media.");
    } finally {
      setIsUploadingMedia(false);
      event.target.value = "";
    }
  }

  async function submitPost(nextStatus: CreatePostFormState["status"]) {
    if (!user) {
      setNotice("Sign in before publishing.");
      return;
    }

    const title = form.title.trim();

    if (title.length < 6) {
      setNotice("Title must be at least 6 characters.");
      return;
    }

    if (content.trim().length < 20) {
      setNotice("Article body must be at least 20 characters.");
      return;
    }

    setIsPublishing(true);
    setNotice(null);

    try {
      const response = await authRequest<{ post: PostSummary }>(
        editingPostId ? `/posts/posts/${editingPostId}` : "/posts/posts",
        {
          method: editingPostId ? "PATCH" : "POST",
          body: JSON.stringify({
            title,
            excerpt: form.excerpt.trim() || undefined,
            content,
            status: nextStatus,
            tags: parseTopicTags(form.tags),
            category: form.category.trim()
              ? {
                  name: form.category.trim(),
                }
              : undefined,
          }),
        },
      );

      if (editingPostId) {
        setNotice(nextStatus === "PUBLISHED" ? "Story updated." : "Draft updated.");
        router.push(`/posts/${response.post.slug}`);
      } else {
        const firstTextId = createId("text");
        setForm(INITIAL_FORM);
        setBlocks([{ id: firstTextId, type: "text", text: "" }]);
        setActiveTextBlockId(firstTextId);
        setNotice(nextStatus === "PUBLISHED" ? "Post published." : "Draft saved.");
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not save post.");
    } finally {
      setIsPublishing(false);
    }
  }

  function addTopic(topic: string) {
    const cleanTopic = topic.trim().replace(/\s+/g, " ");

    if (!cleanTopic) {
      return;
    }

    if (normalizedSelectedTopics.includes(cleanTopic.toLowerCase())) {
      setTopicDraft("");
      return;
    }

    if (selectedTopics.length >= 5) {
      setNotice("Choose up to five topics.");
      return;
    }

    setNotice(null);
    setForm({
      ...form,
      tags: [...selectedTopics, cleanTopic].join(", "),
    });
    setTopicDraft("");
  }

  function removeTopic(topic: string) {
    setForm({
      ...form,
      tags: selectedTopics.filter((item) => item !== topic).join(", "),
    });
  }

  function handleTopicKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      addTopic(topicSuggestions[0] ?? cleanTopicDraft);
      return;
    }

    if (event.key === "Backspace" && !topicDraft && selectedTopics.length > 0) {
      removeTopic(selectedTopics[selectedTopics.length - 1]);
    }
  }

  return (
    <section className="relative isolate min-h-screen overflow-hidden bg-white text-app-text">
      <DottedSurface className="z-0 opacity-35" />

      <header className="sticky top-0 z-40 border-b border-white/70 bg-white/75 shadow-[0_1px_18px_rgba(15,23,42,0.04)] backdrop-blur-xl">
        <div className="mx-auto flex h-20 w-full max-w-[76rem] items-center gap-4 px-5 sm:px-8">
          <Link href="/" aria-label="Go to ArticleX home" className="app-interactive-motion flex h-12 items-center">
            <Image src="/Articlex.svg" alt="ArticleX" width={152} height={35} priority className="h-9 w-auto object-contain" />
          </Link>

          <div className="flex items-center gap-4 text-base text-app-muted">
            <span className="font-medium text-app-text">{editingPostId ? t("editing") : t("draft")}</span>
          </div>

          <div className="ml-auto flex items-center gap-4">
            <div className="hidden rounded-full border border-app-border bg-white/70 p-0.5 text-xs font-bold text-app-muted sm:flex">
              {(["en", "mn"] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setLanguage(item)}
                  className={`app-interactive-motion rounded-full px-3 py-1.5 ${
                    language === item ? "bg-app-text text-white" : "hover:text-app-text"
                  }`}
                >
                  {item.toUpperCase()}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void submitPost("PUBLISHED")}
              disabled={isPublishing || !canPublish}
              className="app-interactive-motion h-9 rounded-full bg-[#118a17] px-5 text-sm font-bold text-white hover:bg-[#0f7c15] disabled:cursor-not-allowed disabled:bg-[#c9e8cc] disabled:text-white"
            >
              {isPublishing ? t("saving") : t("publish")}
            </button>

            <button type="button" aria-label="More writer options" className="app-interactive-motion grid size-10 place-items-center rounded-full text-app-muted hover:bg-app-surface hover:text-app-text">
              <EditorIcon name="dots" />
            </button>
            <button type="button" aria-label="Notifications" className="app-interactive-motion grid size-10 place-items-center rounded-full text-app-muted hover:bg-app-surface hover:text-app-text">
              <EditorIcon name="bell" />
            </button>

            <div className="grid size-11 place-items-center overflow-hidden rounded-full bg-app-surface text-app-muted">
              {avatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={avatar} alt={userName} className="size-full object-cover" />
              ) : (
                <EditorIcon name="avatar" className="size-9" />
              )}
            </div>
          </div>
        </div>
      </header>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submitPost("DRAFT");
        }}
        className="relative z-10 mx-auto w-full max-w-[47rem] px-6 pb-24 pt-14 sm:px-8"
      >
        {isLoadingStory ? (
          <div className="mb-8 space-y-5">
            <div className="h-14 w-2/3 animate-pulse bg-app-muted-surface" />
            <div className="h-40 w-full animate-pulse bg-app-muted-surface" />
          </div>
        ) : null}

        <input
          required
          disabled={isLoadingStory}
          minLength={6}
          maxLength={180}
          value={form.title}
          onChange={(event) => {
            setForm({ ...form, title: event.target.value });
          }}
          placeholder={t("title")}
          className="w-full bg-transparent font-serif text-[3.5rem] leading-none text-app-text outline-none placeholder:text-[#b6b6b6] sm:text-[4rem]"
        />

        <div className="mt-8 space-y-8">
          {blocks.map((block) =>
            block.type === "media" ? (
              <MediaPreview
                key={block.id}
                media={block}
                onRemove={() => {
                  setBlocks((current) => current.filter((item) => item.id !== block.id));
                }}
              />
            ) : (
              <TextEditorBlock
                key={block.id}
                block={block}
                isToolbarOpen={openToolbarBlockId === block.id}
                isUploadingMedia={isUploadingMedia}
                isLoadingStory={isLoadingStory}
                onCaptureInsertion={captureInsertion}
                onInsertMedia={(tool, textarea) => {
                  captureInsertion(textarea, block.id);

                  if (tool === "image") {
                    setUploadAccept("image/*");
                    window.setTimeout(() => fileInputRef.current?.click(), 0);
                    return;
                  }

                  if (tool === "video") {
                    setUploadAccept("video/*");
                    window.setTimeout(() => fileInputRef.current?.click(), 0);
                    return;
                  }

                  if (tool === "unsplash") {
                    insertMediaBlock({
                      id: createId("unsplash"),
                      alt: "Unsplash image",
                      url: "https://images.unsplash.com/photo-1499750310107-5fef28a66643?auto=format&fit=crop&w=1400&q=80",
                      resourceType: "image",
                    });
                    setNotice("Unsplash image added.");
                    return;
                  }

                  insertTextIntoActiveBlock(
                    TOOL_BLOCKS[tool],
                    `${TOOL_LABELS[tool]} block added.`,
                  );
                }}
                onTextChange={updateTextBlock}
                onToggleToolbar={() => {
                  setActiveTextBlockId(block.id);
                  setOpenToolbarBlockId((current) => (current === block.id ? null : block.id));
                }}
                onFocus={(textarea) => {
                  setActiveTextBlockId(block.id);
                  captureInsertion(textarea, block.id);
                }}
              />
            ),
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept={uploadAccept}
          onChange={(event) => {
            void handleMediaSelected(event);
          }}
          className="hidden"
        />

        <section className="mt-10 border-t border-app-border pt-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-app-text">{t("chooseTopics")}</h2>
              <p className="mt-1 text-sm text-app-muted">
                {t("selectFiveTopics")}
              </p>
            </div>
            <span className="text-sm font-medium text-app-muted">{selectedTopics.length}/5</span>
          </div>

          {selectedTopics.length > 0 ? (
            <div className="mt-5 flex flex-wrap gap-3">
              {selectedTopics.map((topic) => (
                <button
                  key={topic}
                  type="button"
                  onClick={() => {
                    removeTopic(topic);
                  }}
                  className="app-interactive-motion rounded-full bg-app-text px-4 py-2 text-sm font-semibold text-white hover:bg-black"
                >
                  {topic}
                  <span className="ml-2 text-white/70">x</span>
                </button>
              ))}
            </div>
          ) : null}

          <div className="relative mt-5">
            <input
              value={topicDraft}
              maxLength={32}
              disabled={selectedTopics.length >= 5}
              onChange={(event) => {
                setTopicDraft(event.target.value);
              }}
              onKeyDown={handleTopicKeyDown}
              placeholder={t("addTopic")}
              className="w-full rounded-full border border-app-border bg-white/70 px-5 py-3 text-sm font-medium text-app-text outline-none placeholder:text-app-muted/45 focus:border-app-text disabled:cursor-not-allowed disabled:opacity-45"
            />

            {cleanTopicDraft && selectedTopics.length < 5 ? (
              <div className="absolute left-0 right-0 top-[calc(100%+0.4rem)] z-20 overflow-hidden rounded-xl border border-app-border bg-white py-1.5 shadow-lg">
                {topicSuggestions.map((topic) => (
                  <button
                    key={topic}
                    type="button"
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    onClick={() => {
                      addTopic(topic);
                    }}
                    className="app-interactive-motion block w-full px-4 py-2 text-left text-sm font-semibold text-app-text hover:bg-app-muted-surface"
                  >
                    {topic}
                  </button>
                ))}

                {canAddCustomTopic ? (
                  <button
                    type="button"
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    onClick={() => {
                      addTopic(cleanTopicDraft);
                    }}
                    className="app-interactive-motion block w-full px-4 py-2 text-left text-sm font-semibold text-app-text hover:bg-app-muted-surface"
                  >
                    Add &quot;{cleanTopicDraft}&quot;
                  </button>
                ) : null}

                {!topicSuggestions.length && !canAddCustomTopic ? (
                  <p className="px-4 py-2 text-sm text-app-muted">{t("topicAlreadySelected")}</p>
                ) : null}
              </div>
            ) : null}
          </div>
        </section>

        {notice ? <p className="mt-5 text-sm text-app-muted">{notice}</p> : null}
      </form>
    </section>
  );
}

function TextEditorBlock({
  block,
  isToolbarOpen,
  isLoadingStory,
  isUploadingMedia,
  onCaptureInsertion,
  onFocus,
  onInsertMedia,
  onTextChange,
  onToggleToolbar,
}: {
  block: TextBlock;
  isToolbarOpen: boolean;
  isLoadingStory: boolean;
  isUploadingMedia: boolean;
  onCaptureInsertion: (textarea: HTMLTextAreaElement, blockId: string) => void;
  onFocus: (textarea: HTMLTextAreaElement) => void;
  onInsertMedia: (tool: EditorTool, textarea: HTMLTextAreaElement) => void;
  onTextChange: (blockId: string, text: string) => void;
  onToggleToolbar: () => void;
}) {
  const { t } = useI18n();
  const localTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const textarea = localTextareaRef.current;

    if (!textarea) {
      return;
    }

    textarea.style.height = "auto";
    textarea.style.height = `${Math.max(textarea.scrollHeight, 220)}px`;
  }, [block.text]);

  return (
    <div className="relative min-h-[14rem]">
      <div className="absolute -left-[4.35rem] top-1 z-10 flex items-center gap-3">
        <button
          type="button"
          onClick={onToggleToolbar}
          disabled={isLoadingStory}
          aria-label={isToolbarOpen ? "Close insert toolbar" : "Open insert toolbar"}
          className="app-interactive-motion grid size-11 shrink-0 place-items-center rounded-full border border-app-muted text-app-muted hover:border-app-text hover:text-app-text"
        >
          <EditorIcon name={isToolbarOpen ? "close" : "plus"} />
        </button>

        {isToolbarOpen ? (
          <div className="flex items-center gap-2 rounded-full bg-white pr-2">
            {(Object.keys(TOOL_LABELS) as EditorTool[]).map((tool) => (
              <button
                key={tool}
                type="button"
                onClick={() => {
                  const textarea = localTextareaRef.current;
                  if (textarea) {
                    onInsertMedia(tool, textarea);
                  }
                }}
                disabled={isUploadingMedia || isLoadingStory}
                title={TOOL_LABELS[tool]}
                aria-label={TOOL_LABELS[tool]}
                className="app-interactive-motion grid size-10 place-items-center rounded-full border border-[#118a17] text-[#118a17] hover:bg-[#118a17] hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                <EditorIcon name={tool} className="size-4" />
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <textarea
        ref={localTextareaRef}
        required
        disabled={isLoadingStory}
        value={block.text}
        onChange={(event) => {
          onTextChange(block.id, event.target.value);
          onCaptureInsertion(event.currentTarget, block.id);
          event.currentTarget.style.height = "auto";
          event.currentTarget.style.height = `${Math.max(event.currentTarget.scrollHeight, 220)}px`;
        }}
        onClick={(event) => onCaptureInsertion(event.currentTarget, block.id)}
        onFocus={(event) => onFocus(event.currentTarget)}
        onKeyUp={(event) => onCaptureInsertion(event.currentTarget, block.id)}
        onSelect={(event) => onCaptureInsertion(event.currentTarget, block.id)}
        placeholder={t("tellYourStory")}
        rows={1}
        className="min-h-[14rem] w-full resize-none overflow-hidden bg-transparent font-serif text-3xl leading-[3rem] text-app-text outline-none placeholder:text-[#b6b6b6]"
      />
    </div>
  );
}

function MediaPreview({ media, onRemove }: { media: MediaBlock; onRemove: () => void }) {
  return (
    <figure className="group relative overflow-hidden rounded-sm bg-app-surface">
      {media.resourceType === "video" ? (
        <video src={media.url} controls className="max-h-[32rem] w-full bg-black object-contain" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={media.url} alt={media.alt} className="max-h-[32rem] w-full object-cover" />
      )}

      <button
        type="button"
        onClick={onRemove}
        aria-label="Remove media"
        className="app-interactive-motion absolute right-3 top-3 grid size-9 place-items-center rounded-full bg-white/90 text-app-text opacity-0 shadow-sm hover:bg-white group-hover:opacity-100"
      >
        <EditorIcon name="close" className="size-4" />
      </button>
    </figure>
  );
}

function buildPostContent(blocks: EditorBlock[]) {
  return blocks
    .map((block) => {
      if (block.type === "text") {
        return block.text.trim();
      }

      if (block.resourceType === "video") {
        return `<video controls src="${block.url}"></video>`;
      }

      return `![${block.alt}](${block.url})`;
    })
    .filter(Boolean)
    .join("\n\n");
}

function parseEditorContent(content?: string) {
  if (!content?.trim()) {
    return [{ id: createId("text"), type: "text", text: "" }] satisfies EditorBlock[];
  }

  const blocks: EditorBlock[] = [];
  const chunks = content.split(/\n{2,}/);

  chunks.forEach((chunk) => {
    const trimmed = chunk.trim();

    if (!trimmed) {
      return;
    }

    const imageMatch = trimmed.match(/^!\[([^\]]*)]\(([^)]+)\)$/);
    if (imageMatch) {
      blocks.push({
        id: imageMatch[2],
        type: "media",
        alt: imageMatch[1] || "Story image",
        url: imageMatch[2],
        resourceType: "image",
      });
      return;
    }

    const videoMatch = trimmed.match(/^<video\s+controls\s+src="([^"]+)"><\/video>$/i);
    if (videoMatch) {
      blocks.push({
        id: videoMatch[1],
        type: "media",
        alt: "Story video",
        url: videoMatch[1],
        resourceType: "video",
      });
      return;
    }

    const previous = blocks[blocks.length - 1];
    if (previous?.type === "text") {
      previous.text = `${previous.text}\n\n${trimmed}`;
      return;
    }

    blocks.push({ id: createId("text"), type: "text", text: trimmed });
  });

  if (!blocks.some((block) => block.type === "text")) {
    blocks.push({ id: createId("text"), type: "text", text: "" });
  }

  return blocks;
}

function EditorIcon({
  name,
  className = "size-5",
}: {
  name: EditorTool | "avatar" | "bell" | "close" | "dots" | "plus";
  className?: string;
}) {
  if (name === "avatar") {
    return (
      <svg viewBox="0 0 40 40" aria-hidden="true" className={className}>
        <path
          fill="currentColor"
          d="M20 21.5c4.4 0 7.4-3.5 7.4-8.1 0-4.7-3-8.2-7.4-8.2s-7.4 3.5-7.4 8.2c0 4.6 3 8.1 7.4 8.1Zm-13.8 15c2.8-6.9 7.4-10.3 13.8-10.3s11 3.4 13.8 10.3H6.2Z"
        />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {name === "close" ? (
        <>
          <path d="M6 6l12 12" />
          <path d="M18 6 6 18" />
        </>
      ) : null}
      {name === "plus" ? (
        <>
          <path d="M12 5v14" />
          <path d="M5 12h14" />
        </>
      ) : null}
      {name === "image" ? (
        <>
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <circle cx="8" cy="10" r="1.6" />
          <path d="m21 15-4.5-4.5L9 18" />
          <path d="m13 14-2-2-5 6" />
        </>
      ) : null}
      {name === "unsplash" ? (
        <>
          <path d="M9 4h6v6H9z" />
          <path d="M5 11h5v4h4v-4h5v9H5z" />
        </>
      ) : null}
      {name === "video" ? (
        <>
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="m10 9 5 3-5 3V9Z" />
        </>
      ) : null}
      {name === "embed" ? (
        <>
          <path d="m8 8-4 4 4 4" />
          <path d="m16 8 4 4-4 4" />
        </>
      ) : null}
      {name === "code" ? (
        <>
          <path d="M7 8c-1.8.8-2.7 2.1-2.7 4s.9 3.2 2.7 4" />
          <path d="M17 8c1.8.8 2.7 2.1 2.7 4s-.9 3.2-2.7 4" />
          <path d="M10 18 14 6" />
        </>
      ) : null}
      {name === "part" ? (
        <>
          <path d="M4 7h16" />
          <path d="M4 12h10" />
          <path d="M4 17h16" />
        </>
      ) : null}
      {name === "dots" ? (
        <>
          <circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
          <circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" />
        </>
      ) : null}
      {name === "bell" ? (
        <>
          <path d="M18 9a6 6 0 0 0-12 0c0 7-2 8-2 8h16s-2-1-2-8" />
          <path d="M10 21h4" />
        </>
      ) : null}
    </svg>
  );
}
