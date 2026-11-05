/**
 * The round trip of decision 159, for one template: read its Word file, seed it as the
 * seed does (scripts/seed-templates.ts: the mapper, every "<hyperlink to be added>"
 * resolved, bodies in the schema's normal form), export the core document as the draft
 * route exports it (its live sections, each body with its notes back where they stood,
 * decision 177), read the export, and compare the two models (fidelity.ts).
 *
 * Node only: the Word reader runs on jsdom. The round trip test runs it for each template
 * (round-trip.node.test.ts).
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
	citationNumbers,
	citedBody,
	type DerivedView,
	sectionLabels,
	timeframeRows,
} from '#/content/derived.ts'
import { withNotes } from '#/content/notes.ts'
import { normalBody } from '#/content/schema.ts'
import { LEGACY_PATHWAYS } from '#/legacy/catalogue.ts'
import { hyperlinkTargets } from '#/template/extract/hyperlinks.ts'
import { readOptionsFor } from '#/template/extract/leftovers.ts'
import { type MappedTemplate, mapTemplate } from '#/template/extract/map-to-content.ts'
import type { ExtractedDocument } from '#/template/extract/model.ts'
import { readDocx } from '#/template/extract/read-docx.ts'
import { mediaUrl, TEMPLATE_ISSUE, templateByKey } from '#/template/templates.ts'
import { draftDocx } from './docx.ts'
import { compareModels, type Difference } from './fidelity.ts'
import { openTemplate } from './template-base.ts'

const sourceDir = join(import.meta.dirname, '..', '..', 'template', TEMPLATE_ISSUE, 'source')

/** Ids as the seed makes them in kind, readable here. */
const id = (kind: string, key: string) => `${kind}:${key}`

export interface RoundTrip {
	source: ExtractedDocument
	exported: ExtractedDocument
	mapped: MappedTemplate
	file: Uint8Array
	differences: Difference[]
}

const read = (key: string) => {
	const template = templateByKey(key)
	const bytes = new Uint8Array(readFileSync(join(sourceDir, template.sourceFile)))
	return { template, bytes, model: readDocx(bytes, template.sourceFile, readOptionsFor(key)).model }
}

export async function roundTrip(key: string): Promise<RoundTrip> {
	const principles = read('principles')
	const hyperlinks = hyperlinkTargets(
		mapTemplate({ model: principles.model, template: principles.template, orgId: 'core', id }),
		LEGACY_PATHWAYS,
	)
	const { template, bytes, model } = key === 'principles' ? principles : read(key)
	const mapped = mapTemplate({ model, template, orgId: 'core', id, hyperlinks })
	const rows = mapped.sections.map((s) => ({ ...s, bodyJson: normalBody(s.bodyJson) }))

	// What the draft route exports: the live sections (not the contents page, a view of the
	// outline), a template's notes back where they stood.
	const parentOf = new Map(rows.map((s) => [s.id, s.parentId]))
	const depthOf = (sectionId: string) => {
		let depth = 0
		for (let p = parentOf.get(sectionId); p; p = parentOf.get(p)) depth++
		return depth
	}
	const live = rows.filter((s) => !s.apparatus)
	const bodies = live.map((s) => (s.notes.length > 0 ? withNotes(s.bodyJson, s.notes) : s.bodyJson))
	const referenceNumbers = citationNumbers(
		live.map((s, i) => citedBody(s.titleCitations, bodies[i] ?? null)),
	)
	const derived: DerivedView = {
		referenceNumbers,
		timeframes: timeframeRows(
			live.map((s, i) => ({
				stepNumber: s.stepNumber,
				address: s.address,
				printedNumber: s.printedNumber,
				title: s.title,
				body: bodies[i] ?? null,
			})),
		),
		map: null,
		sections: sectionLabels(live),
	}
	const references = mapped.references
		.filter((r) => r.id in referenceNumbers)
		.map((r) => ({
			number: referenceNumbers[r.id] as number,
			citation: r.citation,
			url: r.url,
			content: r.citationJson ?? null,
			source: r.source ?? null,
		}))
		.sort((a, b) => a.number - b.number)

	const file = await draftDocx({
		title: mapped.document.title,
		editionNo: 1,
		exportedAt: Date.UTC(2026, 10, 5),
		exportedBy: 'the round trip',
		origin: 'https://cms.example',
		sections: live.map((s, i) => ({
			depth: depthOf(s.id),
			level: s.headingLevel,
			printedNumber: s.printedNumber,
			title: s.title ?? s.address,
			titleCitations: s.titleCitations,
			body: bodies[i] ?? null,
			address: s.address,
			source: s.source,
			icon: s.icon,
		})),
		derived,
		references,
		loadImage: async () => null,
		template: await openTemplate(bytes),
		templateFigures: mediaUrl(key, ''),
	})
	const exported = readDocx(file, `${key}.export.docx`, readOptionsFor(key)).model
	return { source: model, exported, mapped, file, differences: compareModels(model, exported) }
}
