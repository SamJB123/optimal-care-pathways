/**
 * A quick reference guide drafted in Word imports like a full pathway (Q-3, I-1, decision
 * 187): its own Word file, written on the guide template, read into the pathway's QRG part as
 * the document's file is read into the rest, by the guide's own Word ids.
 *
 *   - The guide template's file itself, imported as a pathway's guide, changes nothing the
 *     template did not: every section of the QRG part is core's as it stands.
 *   - A pathway's guide exported as draft-guide.docx is, read back and imported over the same
 *     draft, the guide it was: section by section, word for word, the document untouched.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { deterministicId } from '../../scripts/ids.ts'
import { draftFromGuide, redraftPath, seededCores } from '../ingest/redrafts.ts'
import { LEGACY_PATHWAYS } from '../legacy/catalogue.ts'
import { mapLegacy } from '../legacy/map-legacy.ts'
import { guideTemplate, inQrgPart, TEMPLATE_ISSUE, TEMPLATES } from '../template/templates.ts'
import { guideImportRoundTrip } from './round-trip.ts'

const appDir = join(import.meta.dirname, '..', '..')

describe('a guide drafted in Word (Q-3)', () => {
	it('is its template unchanged when the file is the guide template itself', () => {
		const pathway = LEGACY_PATHWAYS.find((p) => p.pathwaySlug === 'breast-cancer')
		if (!pathway) throw new Error('breast cancer is not catalogued')
		const { hyperlinks, cores } = seededCores(deterministicId)
		const core = cores.get('cancer')
		const template = TEMPLATES.find((t) => t.kind === 'cancer')
		const guide = template ? guideTemplate(template) : null
		if (!core || !guide) throw new Error('the cancer template and its guide are needed')
		const migrated = mapLegacy({
			model: JSON.parse(
				readFileSync(join(appDir, 'legacy', 'extracted', `${pathway.slug}.model.json`), 'utf8'),
			),
			pathway,
			core,
			id: deterministicId,
			orgId: 'pending:breast-cancer',
			actorId: 'test',
		})
		const { drafted, imported } = draftFromGuide({
			pathway,
			path: join(appDir, 'template', TEMPLATE_ISSUE, 'source', guide.sourceFile),
			core,
			drafted: migrated,
			id: deterministicId,
			hyperlinks,
		})
		const partRows = migrated.sections.filter((s) => inQrgPart(s.address) && s.coreSectionId)
		expect(imported.report.sections).toMatchObject({
			layered: 0,
			asCore: partRows.length,
			hidden: 0,
			added: 0,
			invalid: [],
		})
		for (const s of drafted.sections.filter((s) => inQrgPart(s.address)))
			expect(s.layersJson ?? null, s.address).toBeNull()
		// The document's sections are the migration's, untouched.
		expect(JSON.stringify(drafted.sections.filter((s) => !inQrgPart(s.address)))).toBe(
			JSON.stringify(migrated.sections.filter((s) => !inQrgPart(s.address))),
		)
	}, 300_000)

	for (const slug of ['breast-cancer', 'colorectal-cancer', 'older-people-with-cancer']) {
		const drafted = slug === 'breast-cancer' || redraftPath(slug) !== null
		it.skipIf(!drafted)(
			`${slug}: its exported guide, imported back, is the guide it was`,
			async () => {
				const r = await guideImportRoundTrip(slug)
				expect(r.report.sections.invalid).toEqual([])
				expect(r.report.sections.hidden).toBe(0)
				expect(r.after).toEqual(r.before)
				expect(r.documentAfter).toBe(r.documentBefore)
			},
			300_000,
		)
	}
})
