ALTER TABLE "Comment" ADD COLUMN "parentId" TEXT;

CREATE TABLE "CommentClap" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT NOT NULL,
    "commentId" TEXT NOT NULL,

    CONSTRAINT "CommentClap_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CommentClap_userId_commentId_key" ON "CommentClap"("userId", "commentId");

CREATE INDEX "CommentClap_commentId_idx" ON "CommentClap"("commentId");

CREATE INDEX "Comment_postId_parentId_createdAt_idx" ON "Comment"("postId", "parentId", "createdAt");

CREATE INDEX "Comment_parentId_idx" ON "Comment"("parentId");

ALTER TABLE "Comment" ADD CONSTRAINT "Comment_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Comment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CommentClap" ADD CONSTRAINT "CommentClap_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CommentClap" ADD CONSTRAINT "CommentClap_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "Comment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
