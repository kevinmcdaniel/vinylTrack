-- AlterTable
ALTER TABLE "album" ADD COLUMN     "discogsReleaseId" TEXT;

-- AlterTable
ALTER TABLE "copy" ADD COLUMN     "matrixRunout" TEXT;

-- CreateIndex
CREATE INDEX "album_discogsReleaseId_idx" ON "album"("discogsReleaseId");
