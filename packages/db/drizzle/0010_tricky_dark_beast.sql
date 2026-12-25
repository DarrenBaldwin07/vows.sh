ALTER TABLE "RequestComment" ADD COLUMN "updatedAt" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
-- Existing comments have not been edited.
UPDATE "RequestComment" SET "updatedAt" = "createdAt";
