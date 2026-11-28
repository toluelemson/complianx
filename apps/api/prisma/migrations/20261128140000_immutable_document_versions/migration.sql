ALTER TYPE "DocumentApprovalState" ADD VALUE 'IN_REVIEW';
ALTER TYPE "DocumentApprovalState" ADD VALUE 'REJECTED';
ALTER TYPE "DocumentLifecycleStatus" ADD VALUE 'ARCHIVED';

ALTER TABLE "Document"
  ADD COLUMN "operationId" TEXT,
  ADD COLUMN "templateVersion" TEXT,
  ADD COLUMN "sourceSnapshotId" TEXT,
  ADD COLUMN "contentChecksum" TEXT,
  ADD COLUMN "fileChecksum" TEXT,
  ADD COLUMN "modelId" TEXT,
  ADD COLUMN "promptVersion" TEXT,
  ADD COLUMN "regeneratedFromId" TEXT,
  ADD COLUMN "approvedById" TEXT,
  ADD COLUMN "approvedAt" TIMESTAMP(3);

CREATE TABLE "DocumentSourceSnapshot" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "checksum" TEXT NOT NULL,
  "content" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DocumentSourceSnapshot_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DocumentSourceSnapshot_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "DocumentSourceSnapshot_projectId_checksum_key"
  ON "DocumentSourceSnapshot"("projectId", "checksum");
CREATE INDEX "Document_sourceSnapshotId_idx" ON "Document"("sourceSnapshotId");
ALTER TABLE "Document" ADD CONSTRAINT "Document_sourceSnapshotId_fkey"
  FOREIGN KEY ("sourceSnapshotId") REFERENCES "DocumentSourceSnapshot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Preserve all recorded file references and version numbers that were unique.
WITH ranked AS (
  SELECT "id", "projectId", "type", "createdAt",
    MAX("version") OVER (PARTITION BY "projectId", "type") AS maximum_version,
    ROW_NUMBER() OVER (
      PARTITION BY "projectId", "type", "version" ORDER BY "createdAt", "id"
    ) AS duplicate_number
  FROM "Document"
), replacements AS (
  SELECT "id", maximum_version + ROW_NUMBER() OVER (
    PARTITION BY "projectId", "type" ORDER BY "createdAt", "id"
  ) AS new_version
  FROM ranked WHERE duplicate_number > 1
)
UPDATE "Document" AS document SET "version" = replacements.new_version::INTEGER
FROM replacements WHERE document."id" = replacements."id";

WITH current_versions AS (
  SELECT "id", ROW_NUMBER() OVER (
    PARTITION BY "projectId", "type" ORDER BY "createdAt" DESC, "version" DESC, "id" DESC
  ) AS position
  FROM "Document" WHERE "lifecycleStatus" = 'CURRENT'
)
UPDATE "Document" AS document SET "lifecycleStatus" = 'SUPERSEDED'
FROM current_versions WHERE document."id" = current_versions."id" AND current_versions.position > 1;

CREATE UNIQUE INDEX "Document_projectId_type_version_key"
  ON "Document"("projectId", "type", "version");
CREATE UNIQUE INDEX "Document_one_current_version"
  ON "Document"("projectId", "type") WHERE "lifecycleStatus" = 'CURRENT';

CREATE FUNCTION preserve_document_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF to_jsonb(NEW) - ARRAY['approvalState', 'lifecycleStatus', 'approvedById', 'approvedAt']
    IS DISTINCT FROM
    to_jsonb(OLD) - ARRAY['approvalState', 'lifecycleStatus', 'approvedById', 'approvedAt'] THEN
    RAISE EXCEPTION 'Document version content is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Document_preserve_version" BEFORE UPDATE ON "Document"
  FOR EACH ROW EXECUTE FUNCTION preserve_document_version();

CREATE FUNCTION preserve_document_source_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Document source snapshot is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "DocumentSourceSnapshot_preserve_content" BEFORE UPDATE ON "DocumentSourceSnapshot"
  FOR EACH ROW EXECUTE FUNCTION preserve_document_source_snapshot();
