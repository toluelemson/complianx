CREATE TYPE "DocumentClaimDecision" AS ENUM ('SUPPORTED', 'PARTIALLY_SUPPORTED', 'UNSUPPORTED');
CREATE TYPE "ArtifactExtractionStatus" AS ENUM ('EXTRACTED', 'PARTIAL', 'EMPTY', 'UNSUPPORTED', 'FAILED');

CREATE TABLE "DocumentContent" (
  "documentId" TEXT NOT NULL PRIMARY KEY,
  "sections" JSONB NOT NULL,
  "evidence" JSONB NOT NULL,
  CONSTRAINT "DocumentContent_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TRIGGER "DocumentContent_preserve_content" BEFORE UPDATE ON "DocumentContent"
  FOR EACH ROW EXECUTE FUNCTION preserve_document_source_snapshot();

CREATE TABLE "DocumentClaimReview" (
  "documentId" TEXT NOT NULL,
  "claimId" TEXT NOT NULL,
  "decision" "DocumentClaimDecision" NOT NULL,
  "note" TEXT NOT NULL,
  "reviewerId" TEXT NOT NULL,
  "reviewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("documentId", "claimId"),
  CONSTRAINT "DocumentClaimReview_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "ArtifactExtraction" (
  "artifactId" TEXT NOT NULL,
  "parserVersion" TEXT NOT NULL,
  "checksum" TEXT NOT NULL,
  "status" "ArtifactExtractionStatus" NOT NULL,
  "passages" JSONB NOT NULL,
  "reason" TEXT,
  "extractedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("artifactId", "parserVersion"),
  CONSTRAINT "ArtifactExtraction_artifactId_fkey" FOREIGN KEY ("artifactId") REFERENCES "SectionArtifact"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
