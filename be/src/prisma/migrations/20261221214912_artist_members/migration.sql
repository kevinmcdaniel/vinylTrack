-- CreateTable
CREATE TABLE "artist_member" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "memberId" TEXT,
    "memberName" TEXT NOT NULL,
    "memberMusicbrainzId" TEXT,
    "beginYear" INTEGER,
    "endYear" INTEGER,
    "detail" TEXT,
    "source" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL,

    CONSTRAINT "artist_member_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "artist_member_groupId_sortOrder_idx" ON "artist_member"("groupId", "sortOrder");

-- CreateIndex
CREATE INDEX "artist_member_memberId_idx" ON "artist_member"("memberId");

-- CreateIndex
CREATE INDEX "artist_member_memberMusicbrainzId_idx" ON "artist_member"("memberMusicbrainzId");

-- AddForeignKey
ALTER TABLE "artist_member" ADD CONSTRAINT "artist_member_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "artist"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "artist_member" ADD CONSTRAINT "artist_member_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "artist"("id") ON DELETE SET NULL ON UPDATE CASCADE;

