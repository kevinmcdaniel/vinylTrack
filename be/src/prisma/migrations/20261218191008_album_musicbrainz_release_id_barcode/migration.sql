-- AlterTable
ALTER TABLE "album" ADD COLUMN     "barcode" TEXT,
ADD COLUMN     "musicbrainzReleaseId" TEXT;

-- CreateIndex
CREATE INDEX "album_musicbrainzReleaseId_idx" ON "album"("musicbrainzReleaseId");
