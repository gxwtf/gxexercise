-- AlterTable
ALTER TABLE "Question" ADD COLUMN "reviewStatus" VARCHAR(20) NOT NULL DEFAULT 'approved';
ALTER TABLE "QuestionGroup" ADD COLUMN "reviewStatus" VARCHAR(20) NOT NULL DEFAULT 'approved';
ALTER TABLE "TestPaper" ADD COLUMN "reviewStatus" VARCHAR(20) NOT NULL DEFAULT 'approved';
ALTER TABLE "TestPaper" ADD COLUMN "reviewBatch" VARCHAR(64);
ALTER TABLE "TestPaper" ADD COLUMN "reviewedBy" VARCHAR(100);
ALTER TABLE "TestPaper" ADD COLUMN "reviewedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Question_reviewStatus_idx" ON "Question"("reviewStatus");
CREATE INDEX "QuestionGroup_reviewStatus_idx" ON "QuestionGroup"("reviewStatus");
CREATE INDEX "TestPaper_reviewStatus_idx" ON "TestPaper"("reviewStatus");
CREATE INDEX "TestPaper_reviewBatch_idx" ON "TestPaper"("reviewBatch");

-- CreateTable
CREATE TABLE "PaperReviewState" (
    "paperId" VARCHAR(64) NOT NULL,
    "undoStack" JSONB NOT NULL DEFAULT '[]',
    "redoStack" JSONB NOT NULL DEFAULT '[]',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaperReviewState_pkey" PRIMARY KEY ("paperId")
);
