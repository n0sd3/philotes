ALTER TABLE "people" DROP CONSTRAINT "people_merged_into_id_people_id_fk";
--> statement-breakpoint
ALTER TABLE "reminders" ADD COLUMN "anchor_day" integer;--> statement-breakpoint
UPDATE "reminders" SET "anchor_day" = extract(day from "due_on")::int;--> statement-breakpoint
ALTER TABLE "people" ADD CONSTRAINT "people_merged_into_id_people_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_anchor_day_check" CHECK ("reminders"."anchor_day" between 1 and 31);