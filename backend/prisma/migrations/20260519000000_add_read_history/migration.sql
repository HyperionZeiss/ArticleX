CREATE TABLE "ReadHistory" (
    "id" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,

    CONSTRAINT "ReadHistory_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ReadHistory_userId_postId_key" ON "ReadHistory"("userId", "postId");

CREATE INDEX "ReadHistory_userId_readAt_idx" ON "ReadHistory"("userId", "readAt");

ALTER TABLE "ReadHistory" ADD CONSTRAINT "ReadHistory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ReadHistory" ADD CONSTRAINT "ReadHistory_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE;
