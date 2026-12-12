CREATE TABLE "matrix_dead_letters" (
	"connection_id" uuid NOT NULL,
	"event_id" text NOT NULL,
	"room_id" text NOT NULL,
	"attempts" integer NOT NULL,
	"first_failed_at" timestamp with time zone NOT NULL,
	"last_failed_at" timestamp with time zone NOT NULL,
	"quarantined" boolean DEFAULT false NOT NULL,
	"last_error" text,
	CONSTRAINT "matrix_dead_letters_connection_id_event_id_pk" PRIMARY KEY("connection_id","event_id")
);
--> statement-breakpoint
ALTER TABLE "matrix_dead_letters" ADD CONSTRAINT "matrix_dead_letters_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE cascade ON UPDATE no action;