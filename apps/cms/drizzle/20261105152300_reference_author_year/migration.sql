ALTER TABLE `references` ADD `author` text;--> statement-breakpoint
ALTER TABLE `references` ADD `year` integer;--> statement-breakpoint
ALTER TABLE `references` ADD `suffix` text;--> statement-breakpoint
ALTER TABLE `templates` ADD `citation_style` text DEFAULT 'numbered' NOT NULL;