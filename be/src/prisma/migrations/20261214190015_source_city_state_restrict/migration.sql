-- DropForeignKey
ALTER TABLE "copy" DROP CONSTRAINT "copy_sourceId_fkey";

-- AlterTable
ALTER TABLE "source" ADD COLUMN     "city" TEXT,
ADD COLUMN     "state" TEXT;

-- AddForeignKey
ALTER TABLE "copy" ADD CONSTRAINT "copy_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "source"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
