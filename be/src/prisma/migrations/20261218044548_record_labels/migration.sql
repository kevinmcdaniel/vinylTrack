-- AlterTable
ALTER TABLE "album" ADD COLUMN     "catalogNumber" TEXT,
ADD COLUMN     "catalogNumberKey" TEXT,
ADD COLUMN     "labelId" TEXT;

-- CreateTable
CREATE TABLE "label" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "label_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "label_abbreviation" (
    "id" TEXT NOT NULL,
    "labelId" TEXT NOT NULL,
    "abbreviation" TEXT NOT NULL,

    CONSTRAINT "label_abbreviation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "label_abbreviation_labelId_abbreviation_key" ON "label_abbreviation"("labelId", "abbreviation");

-- CreateIndex
CREATE INDEX "album_labelId_idx" ON "album"("labelId");

-- CreateIndex
CREATE INDEX "album_catalogNumberKey_idx" ON "album"("catalogNumberKey");

-- AddForeignKey
ALTER TABLE "album" ADD CONSTRAINT "album_labelId_fkey" FOREIGN KEY ("labelId") REFERENCES "label"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "label_abbreviation" ADD CONSTRAINT "label_abbreviation_labelId_fkey" FOREIGN KEY ("labelId") REFERENCES "label"("id") ON DELETE CASCADE ON UPDATE CASCADE;
