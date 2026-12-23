CREATE TABLE "RequestComment" (
	"id" text PRIMARY KEY NOT NULL,
	"requestId" text NOT NULL,
	"authorId" text NOT NULL,
	"authorName" text NOT NULL,
	"source" text NOT NULL,
	"body" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "RequestComment" ADD CONSTRAINT "RequestComment_requestId_Request_id_fk" FOREIGN KEY ("requestId") REFERENCES "public"."Request"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "RequestComment_requestId_createdAt_index" ON "RequestComment" USING btree ("requestId","createdAt");