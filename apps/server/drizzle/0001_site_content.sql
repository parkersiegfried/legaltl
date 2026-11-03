CREATE TABLE `site_content` (
	`id` integer PRIMARY KEY NOT NULL,
	`content_json` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "site_content_single_row" CHECK("site_content"."id" = 1)
);
