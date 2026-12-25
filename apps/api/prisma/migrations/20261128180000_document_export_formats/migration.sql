ALTER TABLE "DocumentContent" ADD COLUMN "markdown" TEXT;
ALTER TABLE "DocumentGenerationRun" ADD COLUMN "replacementText" TEXT;

CREATE TABLE "DocumentFile" (
    "documentId" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "checksum" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    CONSTRAINT "DocumentFile_pkey" PRIMARY KEY ("documentId", "format"),
    CONSTRAINT "DocumentFile_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "DocumentFile_size_check" CHECK ("byteSize" > 0),
    CONSTRAINT "DocumentFile_sha256_check" CHECK ("checksum" ~ '^[a-f0-9]{64}$')
);
CREATE UNIQUE INDEX "DocumentFile_storageKey_key" ON "DocumentFile"("storageKey");
CREATE TRIGGER "DocumentFile_preserve_content" BEFORE UPDATE ON "DocumentFile"
  FOR EACH ROW EXECUTE FUNCTION preserve_document_source_snapshot();
