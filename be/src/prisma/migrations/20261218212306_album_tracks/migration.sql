-- CreateTable
CREATE TABLE "track" (
    "id" TEXT NOT NULL,
    "albumId" TEXT NOT NULL,
    "disc" INTEGER NOT NULL DEFAULT 1,
    "side" TEXT,
    "position" TEXT,
    "sortOrder" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "lengthMs" INTEGER,
    "notes" TEXT,

    CONSTRAINT "track_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "track_albumId_disc_sortOrder_idx" ON "track"("albumId", "disc", "sortOrder");

-- AddForeignKey
ALTER TABLE "track" ADD CONSTRAINT "track_albumId_fkey" FOREIGN KEY ("albumId") REFERENCES "album"("id") ON DELETE CASCADE ON UPDATE CASCADE;
