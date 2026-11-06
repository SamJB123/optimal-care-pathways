/**
 * Refreshes the core documents' sections from the templates in place, for a deployment whose
 * cores are already seeded and adopted:
 *
 *   pnpm exec tsx scripts/refresh-cores.ts
 *   → .wrangler/seed/refresh-cores.sql
 *
 * The templates mapped exactly as seed-templates.ts maps them; each core section's body and
 * notes rewritten by UPDATE (its row, id, place, comments and the document's organisation and
 * versions untouched; its time stamped, so an open editor's room re-reads it); a section the
 * seed now adds (the Glossary, V-5) inserted where it is missing; its search words refreshed.
 * Unlike a re-seed, nothing is replaced: no row is deleted and re-inserted, so nothing that
 * hangs off one goes with it, and the central organisation keeps the cores. The core drafts'
 * words become the templates' (decision 159). Writes one file, never a database.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { publishableHash } from '../src/content/publish.ts'
import { normalBody, parseBody } from '../src/content/schema.ts'
import { LEGACY_PATHWAYS } from '../src/legacy/catalogue.ts'
import { draftingText } from '../src/server/search-index.ts'
import { hyperlinkTargets } from '../src/template/extract/hyperlinks.ts'
import { mapCoreDocument, mapTemplate } from '../src/template/extract/map-to-content.ts'
import type { ExtractedDocument } from '../src/template/extract/model.ts'
import { TEMPLATE_ISSUE, TEMPLATES, templateByKey } from '../src/template/templates.ts'
import { deterministicId } from './ids.ts'

const dataDir = join(import.meta.dirname, '..', 'template', TEMPLATE_ISSUE, 'extracted')
const read = (key: string): ExtractedDocument =>
	JSON.parse(readFileSync(join(dataDir, `${key}.model.json`), 'utf8'))
const q = (value: string | number | boolean | null): string =>
	value === null
		? 'NULL'
		: typeof value === 'number'
			? String(value)
			: typeof value === 'boolean'
				? value
					? '1'
					: '0'
				: `'${value.replace(/'/g, "''")}'`

const orgId = 'pending:central'
const at = Date.now()
const principles = templateByKey('principles')
const hyperlinks = hyperlinkTargets(
	mapTemplate({ model: read(principles.key), template: principles, orgId, id: deterministicId }),
	LEGACY_PATHWAYS,
)
const statements: string[] = []
for (const template of TEMPLATES) {
	const result = mapCoreDocument({
		model: read(template.key),
		guide: template.guide ? read(template.guide.key) : null,
		template,
		orgId,
		id: deterministicId,
		hyperlinks,
	})
	for (const s of result.sections) {
		const body = normalBody(s.bodyJson)
		parseBody(body) // throws on a body the content schema rejects
		const columns = {
			body_json: JSON.stringify(body),
			notes_json: s.notes.length > 0 ? JSON.stringify(s.notes) : null,
			draft_hash: await publishableHash(body, result.document.subject, 'template'),
			updated_at: at,
		}
		statements.push(
			// A section the seed adds (the Glossary) where the deployment lacks it.
			`INSERT OR IGNORE INTO sections (id, document_id, parent_id, address, key, source, canonical, printed_number, title, heading_level, order_index, step_number, ownership, pathway_ownership, apparatus, instructions, point_of_care, icon, title_citations, body_json, notes_json, draft_hash, updated_at) VALUES (${[
				s.id,
				s.documentId,
				s.parentId,
				s.address,
				s.key,
				s.source,
				s.canonical,
				s.printedNumber,
				s.title,
				s.headingLevel,
				s.orderIndex,
				s.stepNumber,
				s.ownership,
				s.pathwayOwnership,
				s.apparatus,
				s.instructions,
				s.pointOfCare ?? false,
				s.icon,
				s.titleCitations.length > 0 ? JSON.stringify(s.titleCitations) : null,
				columns.body_json,
				columns.notes_json,
				columns.draft_hash,
				at,
			]
				.map(q)
				.join(', ')});`,
			`UPDATE sections SET ${Object.entries(columns)
				.map(([k, v]) => `${k} = ${q(v)}`)
				.join(', ')} WHERE id = ${q(s.id)};`,
			`DELETE FROM section_search WHERE section_id = ${q(s.id)};`,
			`INSERT INTO section_search (section_id, document_id, title, body) VALUES (${q(s.id)}, ${q(s.documentId)}, ${q([s.printedNumber, s.title].filter(Boolean).join(' '))}, ${q(draftingText(body, s.notes).slice(0, 60_000))});`,
		)
	}
	console.log(`${template.key}: ${result.sections.length} sections`)
}
const outDir = join(import.meta.dirname, '..', '.wrangler', 'seed')
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'refresh-cores.sql'), `${statements.join('\n')}\n`)
console.log(`${statements.length} statements → ${join(outDir, 'refresh-cores.sql')}`)
