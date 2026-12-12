CREATE TABLE "mail_accounts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"provider" text NOT NULL,
	"address" text NOT NULL,
	"imap_user" text NOT NULL,
	"secret" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"last_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_accounts_address_key" UNIQUE("address"),
	CONSTRAINT "mail_accounts_provider_check" CHECK ("mail_accounts"."provider" in ('icloud', 'gmail', 'dev')),
	CONSTRAINT "mail_accounts_status_check" CHECK ("mail_accounts"."status" in ('active', 'auth_error'))
);
--> statement-breakpoint
CREATE TABLE "mail_sends" (
	"account_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"state" text NOT NULL,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_sends_account_id_client_id_pk" PRIMARY KEY("account_id","client_id"),
	CONSTRAINT "mail_sends_state_check" CHECK ("mail_sends"."state" in ('pending', 'sent', 'uncertain'))
);
--> statement-breakpoint
ALTER TABLE "mail_sends" ADD CONSTRAINT "mail_sends_account_id_mail_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."mail_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mail_sends_created_at_idx" ON "mail_sends" USING btree ("created_at");