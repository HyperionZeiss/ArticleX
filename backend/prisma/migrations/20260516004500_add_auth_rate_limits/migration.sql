-- AlterTable
ALTER TABLE "LoginOtpChallenge" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "LoginRateLimit" (
    "id" TEXT NOT NULL,
    "identifierHash" TEXT NOT NULL,
    "failureCount" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "lastFailedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT,

    CONSTRAINT "LoginRateLimit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LoginRateLimit_identifierHash_key" ON "LoginRateLimit"("identifierHash");

-- CreateIndex
CREATE INDEX "LoginRateLimit_userId_idx" ON "LoginRateLimit"("userId");

-- CreateIndex
CREATE INDEX "LoginRateLimit_lockedUntil_idx" ON "LoginRateLimit"("lockedUntil");

-- AddForeignKey
ALTER TABLE "LoginRateLimit" ADD CONSTRAINT "LoginRateLimit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
