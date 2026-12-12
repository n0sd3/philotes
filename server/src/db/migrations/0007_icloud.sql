CREATE TABLE "icloud_accounts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"provider" text NOT NULL,
	"apple_id" text NOT NULL,
	"secret" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"last_error_code" text,
	"calendar_home_url" text NOT NULL,
	"contacts_home_url" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "icloud_accounts_apple_id_key" UNIQUE("apple_id"),
	CONSTRAINT "icloud_accounts_provider_check" CHECK ("icloud_accounts"."provider" in ('icloud', 'dev')),
	CONSTRAINT "icloud_accounts_status_check" CHECK ("icloud_accounts"."status" in ('active', 'auth_error'))
);
--> statement-breakpoint
CREATE TABLE "icloud_calendars" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"account_id" uuid NOT NULL,
	"url" text NOT NULL,
	"name" text NOT NULL,
	"color" text,
	"read_only" boolean NOT NULL,
	"shown" boolean DEFAULT true NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "icloud_calendars_account_url_key" UNIQUE("account_id","url"),
	CONSTRAINT "icloud_calendars_default_writable_check" CHECK (not ("icloud_calendars"."is_default" and "icloud_calendars"."read_only"))
);
--> statement-breakpoint
CREATE TABLE "icloud_contact_links" (
	"account_id" uuid NOT NULL,
	"card_path" text NOT NULL,
	"person_id" uuid,
	"state" text NOT NULL,
	"etag" text,
	"fingerprints" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "icloud_contact_links_account_id_card_path_pk" PRIMARY KEY("account_id","card_path"),
	CONSTRAINT "icloud_contact_links_state_check" CHECK ("icloud_contact_links"."state" in ('linked', 'ignored'))
);
--> statement-breakpoint
ALTER TABLE "icloud_calendars" ADD CONSTRAINT "icloud_calendars_account_id_icloud_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."icloud_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icloud_contact_links" ADD CONSTRAINT "icloud_contact_links_account_id_icloud_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."icloud_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "icloud_contact_links" ADD CONSTRAINT "icloud_contact_links_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "icloud_calendars_default_key" ON "icloud_calendars" USING btree ("is_default") WHERE "icloud_calendars"."is_default";--> statement-breakpoint
CREATE INDEX "icloud_contact_links_person_id_idx" ON "icloud_contact_links" USING btree ("person_id");