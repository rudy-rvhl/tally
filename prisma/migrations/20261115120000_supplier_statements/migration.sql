-- CreateTable
CREATE TABLE "SupplierStatementFile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "supplier" TEXT NOT NULL,
    "customer" TEXT,
    "statementDate" TIMESTAMP(3),
    "amountDueCents" INTEGER,
    "data" JSONB NOT NULL,
    "otherName" TEXT,
    "fileName" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "file" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierStatementFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SupplierStatementFile_userId_supplier_idx" ON "SupplierStatementFile"("userId", "supplier");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierStatementFile_userId_sha256_key" ON "SupplierStatementFile"("userId", "sha256");

-- AddForeignKey
ALTER TABLE "SupplierStatementFile" ADD CONSTRAINT "SupplierStatementFile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

