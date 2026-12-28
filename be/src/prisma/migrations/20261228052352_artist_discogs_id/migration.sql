-- AlterTable
ALTER TABLE "artist" ADD COLUMN     "discogsId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "artist_discogsId_key" ON "artist"("discogsId");
