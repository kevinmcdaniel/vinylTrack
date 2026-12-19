-- AlterTable
ALTER TABLE "artist" ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'unknown',
ADD COLUMN     "musicbrainzId" TEXT;

-- CreateTable
CREATE TABLE "credit" (
    "id" TEXT NOT NULL,
    "albumId" TEXT NOT NULL,
    "trackId" TEXT,
    "artistId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "detail" TEXT,
    "creditedAs" TEXT,
    "source" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL,

    CONSTRAINT "credit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "credit_albumId_sortOrder_idx" ON "credit"("albumId", "sortOrder");

-- CreateIndex
CREATE INDEX "credit_artistId_idx" ON "credit"("artistId");

-- CreateIndex
CREATE INDEX "credit_trackId_idx" ON "credit"("trackId");

-- CreateIndex
CREATE UNIQUE INDEX "artist_musicbrainzId_key" ON "artist"("musicbrainzId");

-- AddForeignKey
ALTER TABLE "credit" ADD CONSTRAINT "credit_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "album"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit" ADD CONSTRAINT "credit_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "track"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit" ADD CONSTRAINT "credit_artistId_fkey" FOREIGN KEY ("artistId") REFERENCES "artist"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

