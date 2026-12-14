-- AlterTable
ALTER TABLE "posts"
    ADD COLUMN "time_series_poses" JSONB,
    ADD COLUMN "grading_status" VARCHAR(16) NOT NULL DEFAULT 'NONE',
    ADD COLUMN "grading_result_file" VARCHAR,
    ADD COLUMN "grading_error" VARCHAR,
    ADD COLUMN "graded_at" TIMESTAMPTZ;

-- Bài nộp của HV đã có điểm từ chế độ server được đánh dấu DONE
UPDATE "posts" p
SET "grading_status" = 'DONE'
WHERE p."exercise_id" IS NOT NULL
  AND EXISTS (
      SELECT 1 FROM "comments" c
      WHERE c."post_id" = p."id" AND c."score" IS NOT NULL
  );

-- CreateIndex
CREATE INDEX "posts_owner_id_grading_status_idx" ON "posts"("owner_id", "grading_status");
