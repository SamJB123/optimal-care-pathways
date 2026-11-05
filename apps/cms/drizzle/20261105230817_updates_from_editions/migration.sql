CREATE TABLE `block_reviews` (
	`id` text PRIMARY KEY,
	`document_id` text NOT NULL,
	`section_id` text NOT NULL,
	`block_id` text NOT NULL,
	`need` text NOT NULL,
	`note` text,
	`source` text NOT NULL,
	`content_hash` text,
	`raised_by` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`cleared_by` text,
	`cleared_at` integer,
	CONSTRAINT `fk_block_reviews_document_id_documents_id_fk` FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `migration_passages` (
	`id` text PRIMARY KEY,
	`document_id` text NOT NULL,
	`legacy_section_id` text NOT NULL,
	`order_index` integer NOT NULL,
	`page` integer,
	`heading` text,
	`text` text NOT NULL,
	`state` text NOT NULL,
	`section_id` text,
	`block_id` text,
	`core_block_id` text,
	`rule_id` text,
	`reason` text,
	`decided_by` text,
	`decided_at` integer,
	CONSTRAINT `fk_migration_passages_document_id_documents_id_fk` FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `migration_rules` (
	`id` text PRIMARY KEY,
	`heading` text NOT NULL,
	`opens` text,
	`sentences` text,
	`why` text NOT NULL,
	`decided_by` text NOT NULL,
	`decided_on` text,
	`recorded_in` text,
	`created_by` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`retired_at` integer
);
--> statement-breakpoint
CREATE TABLE `slot_decisions` (
	`id` text PRIMARY KEY,
	`document_id` text NOT NULL,
	`section_id` text NOT NULL,
	`block_id` text NOT NULL,
	`kind` text NOT NULL,
	`reason` text,
	`decided_by` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT `fk_slot_decisions_document_id_documents_id_fk` FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `team_capacities` (
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`capacity` text NOT NULL,
	`granted_by` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	CONSTRAINT `team_capacities_pk` PRIMARY KEY(`org_id`, `user_id`, `capacity`)
);
--> statement-breakpoint
ALTER TABLE `legacy_documents` ADD `model_key` text;--> statement-breakpoint
CREATE INDEX `block_reviews_document` ON `block_reviews` (`document_id`);--> statement-breakpoint
CREATE INDEX `migration_passages_document` ON `migration_passages` (`document_id`,`order_index`);--> statement-breakpoint
CREATE UNIQUE INDEX `slot_decisions_block` ON `slot_decisions` (`section_id`,`block_id`);