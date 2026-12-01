-- AlterTable
ALTER TABLE "PortfolioSettings" ADD COLUMN     "websiteIntake" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "websiteLastError" TEXT,
ADD COLUMN     "websiteLastPullAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "WorkOrder" ADD COLUMN     "accessTimes" TEXT,
ADD COLUMN     "externalRef" TEXT,
ADD COLUMN     "permissionToEnter" BOOLEAN,
ADD COLUMN     "reporterEmail" TEXT,
ADD COLUMN     "reporterName" TEXT,
ADD COLUMN     "reporterPhone" TEXT,
ADD COLUMN     "source" TEXT;

-- CreateTable
CREATE TABLE "WorkOrderFile" (
    "id" TEXT NOT NULL,
    "workOrderId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkOrderFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkOrder_userId_externalRef_key" ON "WorkOrder"("userId", "externalRef");

-- AddForeignKey
ALTER TABLE "WorkOrderFile" ADD CONSTRAINT "WorkOrderFile_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

