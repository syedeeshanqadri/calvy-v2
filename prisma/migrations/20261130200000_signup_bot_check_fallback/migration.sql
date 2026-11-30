-- AlterTable
ALTER TABLE "User" ADD COLUMN     "botCheck" TEXT;

-- CreateTable
CREATE TABLE "EmailVerifyCode" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailVerifyCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EmailVerifyCode_userId_key" ON "EmailVerifyCode"("userId");

-- AddForeignKey
ALTER TABLE "EmailVerifyCode" ADD CONSTRAINT "EmailVerifyCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
