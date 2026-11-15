-- AlterTable
ALTER TABLE "Building" ADD COLUMN     "marketValueCents" INTEGER,
ADD COLUMN     "noiOverrideCents" INTEGER,
ADD COLUMN     "valueAsOf" DATE;

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "vacantSince" DATE;

-- CreateTable
CREATE TABLE "Mortgage" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "buildingId" TEXT NOT NULL,
    "lender" TEXT NOT NULL,
    "balanceCents" INTEGER NOT NULL,
    "balanceAsOf" DATE NOT NULL,
    "rateBps" INTEGER NOT NULL,
    "amortizationMonths" INTEGER NOT NULL,
    "paymentCents" INTEGER,
    "paymentsPerYear" INTEGER NOT NULL DEFAULT 12,
    "maturityDate" DATE NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Mortgage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortfolioSettings" (
    "userId" TEXT NOT NULL,
    "fiveYearRateBps" INTEGER,
    "talGuidelineBps" INTEGER,
    "maxLtvBps" INTEGER NOT NULL DEFAULT 7500,
    "minDcrX100" INTEGER NOT NULL DEFAULT 110,
    "qualifyingAmortYears" INTEGER NOT NULL DEFAULT 25,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PortfolioSettings_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "RentIncrease" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "leaseEnd" DATE NOT NULL,
    "currentRentCents" INTEGER NOT NULL,
    "proposedRentCents" INTEGER NOT NULL,
    "noticeSentAt" DATE,
    "response" TEXT NOT NULL DEFAULT 'PENDING',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RentIncrease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TalFile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tenantId" TEXT,
    "buildingId" TEXT,
    "tenantName" TEXT NOT NULL,
    "unit" TEXT,
    "fileNo" TEXT,
    "reason" TEXT NOT NULL DEFAULT 'NON_PAYMENT',
    "amountClaimedCents" INTEGER,
    "filedAt" DATE,
    "hearingAt" TIMESTAMP(3),
    "decision" TEXT,
    "settlementAmountCents" INTEGER,
    "settlementDueAt" DATE,
    "settlementPaidAt" DATE,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TalFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CapexItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "buildingId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT,
    "plannedFor" DATE,
    "estimateCents" INTEGER NOT NULL,
    "actualCents" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "completedAt" DATE,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CapexItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReserveEntry" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "buildingId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReserveEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Rebate" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "buildingId" TEXT NOT NULL,
    "unit" TEXT,
    "program" TEXT NOT NULL DEFAULT 'LogisVert',
    "equipment" TEXT NOT NULL,
    "installedAt" DATE,
    "costCents" INTEGER,
    "claimCents" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'TO_SUBMIT',
    "submittedAt" DATE,
    "receivedAt" DATE,
    "receivedCents" INTEGER,
    "reference" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Rebate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FixedDate" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "buildingId" TEXT,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amountCents" INTEGER,
    "repeatsYearly" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FixedDate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Mortgage_userId_idx" ON "Mortgage"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "RentIncrease_tenantId_leaseEnd_key" ON "RentIncrease"("tenantId", "leaseEnd");

-- CreateIndex
CREATE INDEX "TalFile_userId_idx" ON "TalFile"("userId");

-- CreateIndex
CREATE INDEX "CapexItem_userId_idx" ON "CapexItem"("userId");

-- CreateIndex
CREATE INDEX "ReserveEntry_userId_idx" ON "ReserveEntry"("userId");

-- CreateIndex
CREATE INDEX "Rebate_userId_idx" ON "Rebate"("userId");

-- CreateIndex
CREATE INDEX "FixedDate_userId_idx" ON "FixedDate"("userId");

-- AddForeignKey
ALTER TABLE "Mortgage" ADD CONSTRAINT "Mortgage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Mortgage" ADD CONSTRAINT "Mortgage_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortfolioSettings" ADD CONSTRAINT "PortfolioSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RentIncrease" ADD CONSTRAINT "RentIncrease_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RentIncrease" ADD CONSTRAINT "RentIncrease_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TalFile" ADD CONSTRAINT "TalFile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TalFile" ADD CONSTRAINT "TalFile_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TalFile" ADD CONSTRAINT "TalFile_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CapexItem" ADD CONSTRAINT "CapexItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CapexItem" ADD CONSTRAINT "CapexItem_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReserveEntry" ADD CONSTRAINT "ReserveEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReserveEntry" ADD CONSTRAINT "ReserveEntry_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Rebate" ADD CONSTRAINT "Rebate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Rebate" ADD CONSTRAINT "Rebate_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FixedDate" ADD CONSTRAINT "FixedDate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FixedDate" ADD CONSTRAINT "FixedDate_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE SET NULL ON UPDATE CASCADE;

