CREATE TABLE "DocumentGenerationDraft" (
  "operationKey" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "sourceSnapshotId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "templateVersion" TEXT NOT NULL,
  "regulatoryContentVersion" TEXT,
  "sections" JSONB NOT NULL,
  "evidence" JSONB NOT NULL,
  "markdown" TEXT NOT NULL,
  "modelId" TEXT NOT NULL,
  "promptVersion" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DocumentGenerationDraft_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DocumentGenerationDraft_sourceSnapshotId_fkey"
    FOREIGN KEY ("sourceSnapshotId") REFERENCES "DocumentSourceSnapshot"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "DocumentGenerationDraft_projectId_idx" ON "DocumentGenerationDraft"("projectId");
CREATE INDEX "DocumentGenerationDraft_sourceSnapshotId_idx" ON "DocumentGenerationDraft"("sourceSnapshotId");
CREATE TRIGGER "DocumentGenerationDraft_preserve_content" BEFORE UPDATE ON "DocumentGenerationDraft"
  FOR EACH ROW EXECUTE FUNCTION preserve_document_source_snapshot();
