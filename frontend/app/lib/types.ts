export interface PaginationMeta {
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
}

export interface ApiListResponse<T> {
  items: T[];
  pagination: PaginationMeta;
}

export interface PublicUser {
  id: string;
  username: string;
  avatar: string | null;
  bio?: string | null;
}

export interface AuthUser extends PublicUser {
  email: string;
  role: "USER" | "ADMIN";
  createdAt: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
}

export interface Tag {
  id: string;
  name: string;
}

export interface PostCounts {
  likes: number;
  comments: number;
  bookmarks: number;
}

export interface PostSummary {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  content?: string;
  status: "DRAFT" | "PUBLISHED";
  createdAt: string;
  updatedAt?: string;
  publishedAt: string | null;
  author: PublicUser;
  category: Category | null;
  tags?: Tag[];
  postTags?: Array<{ tag: Tag }>;
  _count: PostCounts;
}

export interface CommentItem {
  id: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  parentId?: string | null;
  author: PublicUser;
  clapped?: boolean;
  replies?: CommentItem[];
  _count?: {
    claps?: number;
    replies?: number;
  };
}

export interface BookmarkItem {
  id: string;
  createdAt: string;
  post: PostSummary;
}

export interface ReadHistoryItem {
  id: string;
  readAt: string;
  post: PostSummary;
}

export interface ResponseItem {
  id: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  post: Pick<PostSummary, "id" | "title" | "slug" | "publishedAt" | "author">;
}

export interface NotificationItem {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
  actor?: PublicUser | null;
}

export interface Profile {
  id: string;
  username: string;
  bio: string | null;
  avatar: string | null;
  createdAt: string;
  _count: {
    followers: number;
    following: number;
    posts: number;
  };
}
