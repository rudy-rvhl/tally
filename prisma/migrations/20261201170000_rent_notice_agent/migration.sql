-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "address" TEXT,
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "signatory" TEXT;

-- AlterTable
ALTER TABLE "PortfolioSettings" ADD COLUMN     "talGuidelineYear" INTEGER;

-- AlterTable
ALTER TABLE "RentIncrease" DROP COLUMN "createdAt",
ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "edited" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "guidelineBps" INTEGER,
ADD COLUMN     "otherChanges" TEXT,
ADD COLUMN     "preparedBy" TEXT NOT NULL DEFAULT 'YOU',
ADD COLUMN     "proofRef" TEXT,
ADD COLUMN     "renewalEnd" DATE,
ADD COLUMN     "renewalStart" DATE,
ADD COLUMN     "responseAt" DATE,
ADD COLUMN     "sentVia" TEXT,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'DRAFT',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;


-- Notices recorded before the agent: their status from what was recorded.
UPDATE "RentIncrease" SET "status" = CASE WHEN "response" IN ('ACCEPTED', 'REFUSED') THEN 'ANSWERED' WHEN "noticeSentAt" IS NOT NULL THEN 'SENT' ELSE 'DRAFT' END;
UPDATE "PortfolioSettings" SET "talGuidelineYear" = EXTRACT(YEAR FROM "updatedAt")::int WHERE "talGuidelineBps" IS NOT NULL;
