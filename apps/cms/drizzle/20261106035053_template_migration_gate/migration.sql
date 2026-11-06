CREATE TABLE `template_migration_gate` (
	`id` text PRIMARY KEY,
	`to_template_id` text NOT NULL,
	`opened_at` integer NOT NULL
);
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- T-4: the numbered spine stays fixed (20260923154238_section_search), but a new template
-- revision renumbers and retitles it. A template migration opens the gate, applies the
-- reviewed section map and shuts the gate, in one batch: no other write ever finds it open.
-- ---------------------------------------------------------------------------
DROP TRIGGER `sections_canonical_fixed`;
--> statement-breakpoint

CREATE TRIGGER `sections_canonical_fixed`
BEFORE UPDATE OF `title`, `address`, `order_index`, `parent_id`, `printed_number` ON `sections`
FOR EACH ROW WHEN OLD.`canonical` = 1 AND NOT EXISTS (SELECT 1 FROM `template_migration_gate`)
BEGIN
	SELECT RAISE(ABORT, 'This section is numbered by the template: its heading and its place are fixed. It can be hidden, not renamed or moved.')
	WHERE NEW.`title` IS NOT OLD.`title`
		OR NEW.`address` IS NOT OLD.`address`
		OR NEW.`order_index` IS NOT OLD.`order_index`
		OR NEW.`parent_id` IS NOT OLD.`parent_id`
		OR NEW.`printed_number` IS NOT OLD.`printed_number`;
END;
