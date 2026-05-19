-- AlterTable
ALTER TABLE "User" ADD COLUMN "deactivatedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "AccountDeletionChallenge" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT NOT NULL,

    CONSTRAINT "AccountDeletionChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AccountDeletionChallenge_userId_idx" ON "AccountDeletionChallenge"("userId");

-- CreateIndex
CREATE INDEX "AccountDeletionChallenge_expiresAt_idx" ON "AccountDeletionChallenge"("expiresAt");

-- AddForeignKey
ALTER TABLE "AccountDeletionChallenge" ADD CONSTRAINT "AccountDeletionChallenge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
