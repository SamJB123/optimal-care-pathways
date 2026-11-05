/**
 * A core section's source in its template's Word file, read where the CMS runs (T-10): the
 * template's .docx is built into the worker (decision 180), the Word reader reads it there
 * (xml-dom.ts), once per isolate per template, and a section's source is found by its
 * heading's Word id (template/extract/word-source.ts).
 */

import { templateFile } from '#/export/template-files.ts'
import { readOptionsFor } from '#/template/extract/leftovers.ts'
import type { ExtractedDocument, Section } from '#/template/extract/model.ts'
import { readDocx } from '#/template/extract/read-docx.ts'
import { sectionsByParaId, type WordSection, wordSourceOf } from '#/template/extract/word-source.ts'
import { TEMPLATE_ISSUE, type TemplateInfo } from '#/template/templates.ts'

const read = new Map<string, { model: ExtractedDocument; index: Map<string, Section> }>()

/** The section of `template` whose heading is the Word paragraph `paraId`, as Word sets it. */
export function templateWordSource(template: TemplateInfo, paraId: string): WordSection | null {
	// The worker carries the current issue's Word files (template-files.ts): an earlier
	// revision's source is not here to read, and another issue's file must never stand in.
	if (template.issue !== TEMPLATE_ISSUE)
		throw new Error(
			`${template.templateId}'s Word file is not built into this deployment (it carries issue ${TEMPLATE_ISSUE}).`,
		)
	let entry = read.get(template.templateId)
	if (!entry) {
		const { model } = readDocx(
			templateFile(template.key),
			template.sourceFile,
			readOptionsFor(template.key),
		)
		entry = { model, index: sectionsByParaId(model) }
		read.set(template.templateId, entry)
	}
	return wordSourceOf(entry.model, paraId, entry.index)
}
