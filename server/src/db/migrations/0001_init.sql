CREATE TABLE "account" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"display_name" text NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"locale" text DEFAULT 'pt-BR' NOT NULL,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"theme" text DEFAULT 'system' NOT NULL,
	"singleton" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_singleton_unique" UNIQUE("singleton"),
	CONSTRAINT "account_singleton_check" CHECK ("account"."singleton"),
	CONSTRAINT "account_theme_check" CHECK ("account"."theme" in ('system', 'light', 'dark'))
);
--> statement-breakpoint
CREATE TABLE "groups" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"color" text,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "important_dates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"person_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"label" text,
	"month" integer NOT NULL,
	"day" integer NOT NULL,
	"year" integer,
	"recurring" boolean DEFAULT true NOT NULL,
	"remind_days_before" integer,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "important_dates_kind_check" CHECK ("important_dates"."kind" in ('birthday', 'anniversary', 'memorial', 'custom')),
	CONSTRAINT "important_dates_month_day_check" CHECK ("important_dates"."month" between 1 and 12 and "important_dates"."day" between 1 and case when "important_dates"."month" = 2 then 29 when "important_dates"."month" in (4, 6, 9, 11) then 30 else 31 end),
	CONSTRAINT "important_dates_remind_days_before_check" CHECK ("important_dates"."remind_days_before" >= 0)
);
--> statement-breakpoint
CREATE TABLE "journal_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"happened_on" date NOT NULL,
	"kind" text DEFAULT 'note' NOT NULL,
	"title" text,
	"body" text,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_entries_kind_check" CHECK ("journal_entries"."kind" in ('note', 'call', 'meeting', 'message', 'other'))
);
--> statement-breakpoint
CREATE TABLE "journal_entry_people" (
	"entry_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	CONSTRAINT "journal_entry_people_entry_id_person_id_pk" PRIMARY KEY("entry_id","person_id")
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"person_id" uuid,
	"due_on" date NOT NULL,
	"occurrence_key" text NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_occurrence_key_unique" UNIQUE("occurrence_key"),
	CONSTRAINT "notifications_kind_check" CHECK ("notifications"."kind" in ('date', 'reminder', 'keep_in_touch'))
);
--> statement-breakpoint
CREATE TABLE "people" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"first_name" text,
	"last_name" text,
	"nickname" text,
	"display_name" text NOT NULL,
	"pronouns" text,
	"how_we_met" text,
	"notes" text,
	"favorite" boolean DEFAULT false NOT NULL,
	"keep_in_touch_days" integer,
	"last_contact_at" timestamp with time zone,
	"search_text" text DEFAULT '' NOT NULL,
	"deleted_at" timestamp with time zone,
	"merged_into_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_keep_in_touch_days_check" CHECK ("people"."keep_in_touch_days" > 0)
);
--> statement-breakpoint
CREATE TABLE "person_contact_points" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"person_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"label" text,
	"value" text NOT NULL,
	"details" jsonb,
	"is_primary" boolean DEFAULT false NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "person_contact_points_kind_check" CHECK ("person_contact_points"."kind" in ('phone', 'email', 'address', 'url', 'social'))
);
--> statement-breakpoint
CREATE TABLE "person_fields" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"person_id" uuid NOT NULL,
	"label" text NOT NULL,
	"value" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "person_groups" (
	"person_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	CONSTRAINT "person_groups_person_id_group_id_pk" PRIMARY KEY("person_id","group_id")
);
--> statement-breakpoint
CREATE TABLE "relationship_types" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"key" text,
	"name" text,
	"inverse_type_id" uuid,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "relationship_types_key_unique" UNIQUE("key"),
	CONSTRAINT "relationship_types_key_or_name_check" CHECK ("relationship_types"."key" is not null or "relationship_types"."name" is not null)
);
--> statement-breakpoint
CREATE TABLE "relationships" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"from_person_id" uuid NOT NULL,
	"to_person_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "relationships_from_to_type_key" UNIQUE("from_person_id","to_person_id","type_id"),
	CONSTRAINT "relationships_not_self_check" CHECK ("relationships"."from_person_id" <> "relationships"."to_person_id")
);
--> statement-breakpoint
CREATE TABLE "reminders" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"person_id" uuid,
	"title" text NOT NULL,
	"notes" text,
	"due_on" date NOT NULL,
	"recurrence" text DEFAULT 'none' NOT NULL,
	"done_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reminders_recurrence_check" CHECK ("reminders"."recurrence" in ('none', 'weekly', 'monthly', 'yearly'))
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "important_dates" ADD CONSTRAINT "important_dates_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry_people" ADD CONSTRAINT "journal_entry_people_entry_id_journal_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry_people" ADD CONSTRAINT "journal_entry_people_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people" ADD CONSTRAINT "people_merged_into_id_people_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_contact_points" ADD CONSTRAINT "person_contact_points_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_fields" ADD CONSTRAINT "person_fields_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_groups" ADD CONSTRAINT "person_groups_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_groups" ADD CONSTRAINT "person_groups_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationship_types" ADD CONSTRAINT "relationship_types_inverse_type_id_relationship_types_id_fk" FOREIGN KEY ("inverse_type_id") REFERENCES "public"."relationship_types"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationships" ADD CONSTRAINT "relationships_from_person_id_people_id_fk" FOREIGN KEY ("from_person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationships" ADD CONSTRAINT "relationships_to_person_id_people_id_fk" FOREIGN KEY ("to_person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationships" ADD CONSTRAINT "relationships_type_id_relationship_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."relationship_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_email_key" ON "account" USING btree (lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX "groups_name_key" ON "groups" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "important_dates_person_id_idx" ON "important_dates" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "important_dates_month_day_idx" ON "important_dates" USING btree ("month","day");--> statement-breakpoint
CREATE UNIQUE INDEX "important_dates_one_birthday_key" ON "important_dates" USING btree ("person_id") WHERE "important_dates"."kind" = 'birthday';--> statement-breakpoint
CREATE INDEX "journal_entries_happened_on_idx" ON "journal_entries" USING btree ("happened_on");--> statement-breakpoint
CREATE INDEX "journal_entry_people_person_id_idx" ON "journal_entry_people" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "notifications_due_on_idx" ON "notifications" USING btree ("due_on");--> statement-breakpoint
CREATE INDEX "people_search_text_idx" ON "people" USING gin ("search_text" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "people_deleted_at_idx" ON "people" USING btree ("deleted_at");--> statement-breakpoint
CREATE INDEX "person_contact_points_person_id_idx" ON "person_contact_points" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "person_fields_person_id_idx" ON "person_fields" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "person_groups_group_id_idx" ON "person_groups" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "relationships_to_person_id_idx" ON "relationships" USING btree ("to_person_id");--> statement-breakpoint
CREATE INDEX "reminders_due_on_idx" ON "reminders" USING btree ("due_on");--> statement-breakpoint
CREATE INDEX "reminders_person_id_idx" ON "reminders" USING btree ("person_id");