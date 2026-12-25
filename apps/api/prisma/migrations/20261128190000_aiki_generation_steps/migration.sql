ALTER TYPE "DocumentGenerationPhase" ADD VALUE 'SNAPSHOTTING';
ALTER TYPE "DocumentGenerationPhase" ADD VALUE 'RESOLVING_OBLIGATIONS';
ALTER TYPE "DocumentGenerationPhase" ADD VALUE 'VALIDATING';
ALTER TYPE "DocumentGenerationPhase" ADD VALUE 'ASSEMBLING';
ALTER TYPE "DocumentGenerationPhase" ADD VALUE 'FINALIZING';

CREATE TYPE "DocumentGenerationSectionState" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED');

ALTER TABLE "DocumentGenerationRun" ADD COLUMN "workflowVersion" TEXT NOT NULL DEFAULT '1.0.0';

ALTER TABLE "DocumentGenerationSection"
    ADD COLUMN "context" JSONB,
    ADD COLUMN "contextId" TEXT,
    ADD COLUMN "state" "DocumentGenerationSectionState" NOT NULL DEFAULT 'PENDING',
    ADD COLUMN "failureCode" TEXT,
    ADD COLUMN "leaseToken" TEXT,
    ADD COLUMN "leaseUntil" TIMESTAMP(3);

UPDATE "DocumentGenerationSection" SET "state" = 'COMPLETED' WHERE "section" IS NOT NULL;
