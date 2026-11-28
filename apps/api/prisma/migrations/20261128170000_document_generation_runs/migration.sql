CREATE TYPE "DocumentGenerationState" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED');
CREATE TYPE "DocumentGenerationPhase" AS ENUM ('QUEUED', 'PREPARING', 'GENERATING', 'RENDERING', 'PUBLISHING');

CREATE TABLE "DocumentGenerationRun" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "companyId" TEXT,
    "operationId" TEXT NOT NULL,
    "documentTypes" TEXT[] NOT NULL,
    "regeneratedFromId" TEXT,
    "sectionId" TEXT,
    "totalSections" INTEGER NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "workerRunId" TEXT,
    "state" "DocumentGenerationState" NOT NULL DEFAULT 'QUEUED',
    "phase" "DocumentGenerationPhase" NOT NULL DEFAULT 'QUEUED',
    "failureCode" TEXT,
    "sourceSnapshotId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentGenerationRun_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DocumentGenerationRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DocumentGenerationRun_sourceSnapshotId_fkey" FOREIGN KEY ("sourceSnapshotId") REFERENCES "DocumentSourceSnapshot"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DocumentGenerationRun_counts_check" CHECK ("attempt" > 0 AND "totalSections" > 0)
);

CREATE UNIQUE INDEX "DocumentGenerationRun_projectId_operationId_key" ON "DocumentGenerationRun"("projectId", "operationId");
CREATE INDEX "DocumentGenerationRun_projectId_updatedAt_idx" ON "DocumentGenerationRun"("projectId", "updatedAt");
CREATE INDEX "DocumentGenerationRun_sourceSnapshotId_idx" ON "DocumentGenerationRun"("sourceSnapshotId");

CREATE TABLE "DocumentGenerationSection" (
    "generationId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "section" JSONB,
    "modelCalls" INTEGER NOT NULL DEFAULT 0,
    "unpricedCalls" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "estimatedCostUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,

    CONSTRAINT "DocumentGenerationSection_pkey" PRIMARY KEY ("generationId", "type", "sectionId"),
    CONSTRAINT "DocumentGenerationSection_generationId_fkey" FOREIGN KEY ("generationId") REFERENCES "DocumentGenerationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
