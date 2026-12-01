-- DropForeignKey
ALTER TABLE "Mortgage" DROP CONSTRAINT "Mortgage_buildingId_fkey";

-- AlterTable
ALTER TABLE "Mortgage" ADD COLUMN     "accountId" TEXT,
ADD COLUMN     "amortizationDerived" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lastInterestCents" INTEGER,
ADD COLUMN     "lastPaymentDate" DATE,
ADD COLUMN     "lastPrincipalCents" INTEGER,
ADD COLUMN     "loanName" TEXT,
ADD COLUMN     "sourceKey" TEXT,
ALTER COLUMN "buildingId" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Mortgage_userId_sourceKey_key" ON "Mortgage"("userId", "sourceKey");

-- AddForeignKey
ALTER TABLE "Mortgage" ADD CONSTRAINT "Mortgage_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE SET NULL ON UPDATE CASCADE;

