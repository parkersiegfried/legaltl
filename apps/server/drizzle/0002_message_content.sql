CREATE TABLE `message_content` (
	`id` integer PRIMARY KEY NOT NULL,
	`content_json` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "message_content_single_row" CHECK("message_content"."id" = 1)
);
