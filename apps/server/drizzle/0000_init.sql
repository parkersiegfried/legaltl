CREATE TABLE `audit_explanations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` integer NOT NULL,
	`request_id` text NOT NULL,
	`source` text NOT NULL,
	`intent` text NOT NULL,
	`query_text` text NOT NULL,
	`excerpt` text,
	`tags_json` text NOT NULL,
	`classifier_model` text NOT NULL,
	`generator_model` text NOT NULL,
	`prompt_versions_json` text NOT NULL,
	`output_md` text NOT NULL,
	`promoted_page_id` integer,
	FOREIGN KEY (`promoted_page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "audit_source_check" CHECK("audit_explanations"."source" IN ('chat', 'highlight')),
	CONSTRAINT "audit_intent_check" CHECK("audit_explanations"."intent" IN ('general', 'clause'))
);
--> statement-breakpoint
CREATE INDEX `audit_created_at_idx` ON `audit_explanations` (`created_at`);--> statement-breakpoint
CREATE INDEX `audit_intent_idx` ON `audit_explanations` (`intent`);--> statement-breakpoint
CREATE TABLE `dimensions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`label` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `dimensions_key_unique` ON `dimensions` (`key`);--> statement-breakpoint
CREATE TABLE `page_tags` (
	`page_id` integer NOT NULL,
	`tag_id` integer NOT NULL,
	PRIMARY KEY(`page_id`, `tag_id`),
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `page_tags_tag_idx` ON `page_tags` (`tag_id`);--> statement-breakpoint
CREATE TABLE `pages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`scope` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`body_md` text DEFAULT '' NOT NULL,
	`source_audit_id` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`source_audit_id`) REFERENCES `audit_explanations`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "pages_scope_check" CHECK("pages"."scope" IN ('general', 'clause')),
	CONSTRAINT "pages_status_check" CHECK("pages"."status" IN ('draft', 'published'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pages_slug_unique` ON `pages` (`slug`);--> statement-breakpoint
CREATE TABLE `section_tags` (
	`page_id` integer NOT NULL,
	`section_anchor` text NOT NULL,
	`tag_id` integer NOT NULL,
	PRIMARY KEY(`page_id`, `section_anchor`, `tag_id`),
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `section_tags_tag_idx` ON `section_tags` (`tag_id`);--> statement-breakpoint
CREATE TABLE `tags` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`dimension_id` integer NOT NULL,
	`key` text NOT NULL,
	`label` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`dimension_id`) REFERENCES `dimensions`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tags_dimension_key_unique` ON `tags` (`dimension_id`,`key`);