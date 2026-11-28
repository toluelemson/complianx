ALTER TABLE "DocumentGenerationRun"
    ADD COLUMN "validationId" TEXT,
    ADD COLUMN "validation" JSONB;

CREATE TABLE "DocumentGenerationRender" (
    "id" TEXT NOT NULL,
    "generationId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "documentId" TEXT NOT NULL,
    "result" JSONB,
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "stale" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "DocumentGenerationRender_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DocumentGenerationRender_revision_check" CHECK ("revision" BETWEEN 1 AND 4),
    CONSTRAINT "DocumentGenerationRender_generationId_fkey" FOREIGN KEY ("generationId") REFERENCES "DocumentGenerationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "DocumentGenerationRender_generationId_type_revision_key"
    ON "DocumentGenerationRender"("generationId", "type", "revision");
