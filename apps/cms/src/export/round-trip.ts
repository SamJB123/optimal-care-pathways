/**
 * The round trip of decision 159 (T-6): read a Word file, seed it as the seed does, export
 * the document as the draft route exports it (draft-export.ts), read the export, and compare
 * the two models (fidelity.ts).
 *
 *   - A TEMPLATE (`roundTrip`): its Word file seeded as scripts/seed-templates.ts seeds it
 *     (the mapper, every "<hyperlink to be added>" resolved, bodies in the schema's normal
 *     form), exported as its core document, its notes back where they stood (decision 177).
 *   - A MIGRATED PATHWAY with a Word redraft (`pathwayRoundTrip`): its printed edition
 *     migrated and its redraft imported over it as scripts/seed-legacy.ts does
 *     (ingest/redrafts.ts), each section core's body with the pathway's layers over it as the
 *     lifecycle resolves it, published as a pathway publishes (its own words: guidance and
 *     instructions stripped, the subject filled), exported onto its template.
 *
 * Node only: the files are read from disk. The round trip test runs it for each template and
 * each pathway whose redraft is on this machine (round-trip.node.test.ts).
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { numberedReferences } from '#/api/published.ts'
import { layeredBody } from '#/content/layers.ts'
import { publishBody } from '#/content/publish.ts'
import { normalBody } from '#/content/schema.ts'
import { redraftReadOptions } from '#/ingest/corrections.ts'
import { draftFromRedraft, redraftPath, seededCores } from '#/ingest/redrafts.ts'
import { LEGACY_PATHWAYS } from '#/legacy/catalogue.ts'
import { mapLegacy } from '#/legacy/map-legacy.ts'
import { seedForm } from '#/legacy/seed-form.ts'
import { outlineOrder } from '#/lib/outline.ts'
import { hyperlinkTargets } from '#/template/extract/hyperlinks.ts'
import { readOptionsFor } from '#/template/extract/leftovers.ts'
import { mapTemplate } from '#/template/extract/map-to-content.ts'
import type { Block, ExtractedDocument, Section, TextRun } from '#/template/extract/model.ts'
import { readDocx } from '#/template/extract/read-docx.ts'
import {
	mediaUrl,
	QRG_PART,
	TEMPLATE_ISSUE,
	type TemplateInfo,
	templateByKey,
} from '#/template/templates.ts'
import { deterministicId } from '../../scripts/ids.ts'
import { draftDocx } from './docx.ts'
import { draftExport, type ExportableSection } from './draft-export.ts'
import { compareModels, type Difference } from './fidelity.ts'
import { openTemplate, withFallback } from './template-base.ts'

const appDir = join(import.meta.dirname, '..', '..')
const sourceDir = join(appDir, 'template', TEMPLATE_ISSUE, 'source')

/** Ids as the seed makes them in kind, readable here. */
const id = (kind: string, key: string) => `${kind}:${key}`

export interface RoundTrip {
	source: ExtractedDocument
	exported: ExtractedDocument
	file: Uint8Array
	differences: Difference[]
}

const read = (key: string) => {
	const template = templateByKey(key)
	const bytes = new Uint8Array(readFileSync(join(sourceDir, template.sourceFile)))
	const { model, media } = readDocx(bytes, template.sourceFile, readOptionsFor(key))
	return { template, bytes, model, media }
}

/**
 * The export less its QRG part: what of a pathway's draft its Word redraft holds. The part
 * is the document's last (`mapCoreDocument`), headed by the CMS's own heading for it; its
 * words are the core guide's with the published edition's guide placed into it (Q-1, Q-3),
 * which no Word file of the pathway's holds. The endnotes cited only from it go with it.
 */
function withoutQrgPart(model: ExtractedDocument): ExtractedDocument {
	const at = model.sections.findIndex(
		(s) => !s.paraId && s.level === 1 && s.headingText.trim() === QRG_PART.title,
	)
	if (at < 0 || model.sections.findLastIndex((s) => s.headingText.trim() === QRG_PART.title) !== at)
		throw new Error('the export does not hold its QRG part once, under the part’s own heading')
	const sections = model.sections.slice(0, at)
	const cited = new Set<number>()
	const footnotes = new Set<number>()
	const runs = (list: readonly TextRun[]) => {
		for (const r of list) {
			if (r.endnote !== null) cited.add(r.endnote)
			if (r.footnote !== null) footnotes.add(r.footnote)
		}
	}
	const blocks = (list: readonly Block[]) => {
		for (const b of list) {
			if (b.kind === 'paragraph') runs(b.runs)
			else if (b.kind === 'list') for (const item of b.items) blocks(item.blocks)
			else if (b.kind === 'table')
				for (const row of b.rows) for (const cell of row.cells) blocks(cell.blocks)
		}
	}
	const visit = (list: readonly Section[]) => {
		for (const s of list) {
			runs(s.heading)
			blocks(s.blocks)
			visit(s.children)
		}
	}
	blocks(model.front)
	visit(sections)
	// Footnotes are numbered by their place: what is left cites the first ones, the part the
	// rest.
	const kept = footnotes.size
	if ([...footnotes].some((n) => n >= kept))
		throw new Error('the footnotes the export cites before its QRG part are not its first')
	return {
		...model,
		sections,
		endnotes: model.endnotes.filter((e) => cited.has(e.number)),
		footnotes: model.footnotes.slice(0, kept),
	}
}

/** A picture's bytes where the route reads them: the site's own static files (the ASSETS
 *  binding serves public/). */
const loadImage = async (src: string): Promise<Uint8Array | null> => {
	if (!src.startsWith('/')) return null
	try {
		return new Uint8Array(readFileSync(join(appDir, 'public', decodeURIComponent(src))))
	} catch {
		return null
	}
}

/** A template's Word file (or its guide's), by its file name. */
const templateBytes = (sourceFile: string) =>
	new Uint8Array(readFileSync(join(sourceDir, sourceFile)))

/** The export, as the draft route writes it, of a document's sections onto its template
 *  (for a pathway drafted in Word, onto its own Word file, the template behind it). */
async function exported(input: {
	title: string
	kind: 'core' | 'pathway'
	sections: readonly ExportableSection[]
	references: Parameters<typeof numberedReferences>[1]
	template: TemplateInfo
	/** The pathway's own Word file, where it was drafted in Word. */
	own?: Uint8Array
}): Promise<Uint8Array> {
	const { sections, derived } = draftExport(input.sections, input.kind)
	// The templates' citation style as seeded: numbered (the column's default).
	derived.citationStyle = 'numbered'
	const template = await openTemplate(templateBytes(input.template.sourceFile))
	return draftDocx({
		title: input.title,
		editionNo: 1,
		exportedAt: Date.UTC(2026, 10, 5),
		exportedBy: 'the round trip',
		origin: 'https://cms.example',
		sections,
		derived,
		references: numberedReferences(derived.referenceNumbers, input.references),
		loadImage,
		template: input.own ? withFallback(await openTemplate(input.own), template) : template,
		guide: input.template.guide
			? await openTemplate(templateBytes(input.template.guide.sourceFile))
			: null,
		templateFigures: mediaUrl(input.template.key, ''),
	})
}

/** A reference row as the database holds it, from what a seed writes. */
const asRow = (r: {
	id?: string
	citation: string
	url?: string | null
	citationJson?: unknown
	source?: string | null
	author?: string | null
	year?: number | null
	suffix?: string | null
}) => ({
	id: r.id ?? '',
	citation: r.citation,
	url: r.url ?? null,
	citationJson: (r.citationJson ?? null) as Parameters<
		typeof numberedReferences
	>[1][number]['citationJson'],
	source: r.source ?? null,
	author: r.author ?? null,
	year: r.year ?? null,
	suffix: r.suffix ?? null,
})

/** A template's round trip, by its key. */
export async function roundTrip(key: string): Promise<RoundTrip> {
	const principles = read('principles')
	const hyperlinks = hyperlinkTargets(
		mapTemplate({ model: principles.model, template: principles.template, orgId: 'core', id }),
		LEGACY_PATHWAYS,
	)
	const { template, model, media } = key === 'principles' ? principles : read(key)
	const mapped = mapTemplate({ model, template, orgId: 'core', id, hyperlinks })
	// A template publishes as written (publishBody's 'template'): its body in normal form.
	const sections = outlineOrder(mapped.sections).map((s) => ({
		row: s,
		publishable: normalBody(s.bodyJson),
		notes: s.notes,
	}))
	const file = await exported({
		title: mapped.document.title,
		kind: 'core',
		sections,
		references: mapped.references.map(asRow),
		template,
	})
	const back = readDocx(file, `${key}.export.docx`, readOptionsFor(key))
	return {
		source: model,
		exported: back.model,
		file,
		differences: compareModels(model, back.model, { source: media, exported: back.media }),
	}
}

/** A migrated pathway's round trip, by its pathway slug: null where its redraft is not on
 *  this machine (the files are confidential, never committed). */
export async function pathwayRoundTrip(pathwaySlug: string): Promise<RoundTrip | null> {
	const path = redraftPath(pathwaySlug)
	if (!path) return null
	const pathway = LEGACY_PATHWAYS.find((p) => p.pathwaySlug === pathwaySlug)
	if (!pathway) throw new Error(`${pathwaySlug} is not catalogued`)
	const { hyperlinks, cores } = seededCores(deterministicId)
	const core = cores.get(pathway.audience)
	if (!core) throw new Error(`no core for ${pathway.audience}`)
	const migrated = mapLegacy({
		model: JSON.parse(
			readFileSync(join(appDir, 'legacy', 'extracted', `${pathway.slug}.model.json`), 'utf8'),
		),
		pathway,
		core,
		id: deterministicId,
		orgId: `pending:${pathwaySlug}`,
		actorId: 'the round trip',
	})
	const { drafted, model, media, template } = draftFromRedraft({
		pathway,
		path,
		core,
		migrated,
		id: deterministicId,
		hyperlinks,
	})
	// As the lifecycle resolves it while the core has never published: a shared section is
	// core's draft body (as the template seed wrote it) with the pathway's layers over it.
	const coreBodies = new Map(core.sections.map((s) => [s.id, normalBody(s.bodyJson)]))
	const subject = drafted.document.subject
	const sections = outlineOrder(
		drafted.sections.map((s) => {
			const row = seedForm(s)
			return {
				...row,
				id: row.id ?? '',
				parentId: row.parentId ?? null,
				orderIndex: row.orderIndex ?? 0,
			}
		}),
	).map(
		(row): ExportableSection => ({
			row: {
				id: row.id,
				parentId: row.parentId,
				key: row.key ?? null,
				address: row.address,
				title: row.title ?? null,
				printedNumber: row.printedNumber ?? null,
				headingLevel: row.headingLevel ?? null,
				stepNumber: row.stepNumber ?? null,
				titleCitations: row.titleCitations ?? null,
				source: row.source ?? null,
				icon: row.icon ?? null,
				hidden: row.hidden ?? false,
				apparatus: row.apparatus ?? false,
				ownership: row.ownership ?? null,
				coreSectionId: row.coreSectionId ?? null,
				layersJson: row.layersJson ?? null,
			},
			publishable: publishBody(
				row.ownership === 'shared' && row.coreSectionId
					? layeredBody(coreBodies.get(row.coreSectionId) ?? null, row.layersJson)
					: (row.bodyJson ?? null),
				subject,
				'pathway',
			),
			notes: [],
		}),
	)
	const file = await exported({
		title: drafted.document.title,
		kind: 'pathway',
		sections,
		// Core's references and the pathway's: a core block cites core's.
		references: [...core.references, ...drafted.references].map(asRow),
		template,
		own: new Uint8Array(readFileSync(path)),
	})
	const back = readDocx(
		file,
		`${pathwaySlug}.export.docx`,
		redraftReadOptions(template.key, pathwaySlug),
	)
	const exportedModel = withoutQrgPart(back.model)
	return {
		source: model,
		exported: exportedModel,
		file,
		differences: compareModels(model, exportedModel, { source: media, exported: back.media }),
	}
}
