-- Custom SQL migration file, put your code below! --
-- F-3: every version records the template revision it follows. Held by the database, as
-- the template's structural rules are (20260923154238_section_search), so no door that opens
-- a version (a publish's next draft, a new pathway, the seeds, the editions' import) can
-- leave it out. A version opened without one follows its document's template as the
-- document stands; a published version keeps the one it was published under, since nothing
-- here updates a version after its insert. (The seeds' INSERT OR REPLACE is a delete and an
-- insert, so a reseeded version follows its document again.)

-- The versions opened before this rule follow their documents' templates.
UPDATE `versions` SET `template_id` = (
	SELECT `documents`.`template_id` FROM `documents` WHERE `documents`.`id` = `versions`.`document_id`
) WHERE `template_id` IS NULL;
--> statement-breakpoint

CREATE TRIGGER `versions_follow_template`
AFTER INSERT ON `versions`
FOR EACH ROW WHEN NEW.`template_id` IS NULL
BEGIN
	UPDATE `versions` SET `template_id` = (
		SELECT `documents`.`template_id` FROM `documents` WHERE `documents`.`id` = NEW.`document_id`
	) WHERE `id` = NEW.`id`;
END;
