/**
 * The round trip of decision 159 (T-6): read a Word file, seed it as the seed does, export
 * the document as the draft route exports it (draft-export.ts), read the export, and compare
 * the two models (fidelity.ts).
 *
 *   - A TEMPLATE (`roundTrip`): its Word file seeded as scripts/seed-templates.ts seeds it
 *     (the mapper, its guide as its QRG part, every "<hyperlink to be added>" resolved,
 *     bodies in the schema's normal form), exported as its core document, its notes back
 *     where they stood (decision 177).
 *   - A QUICK REFERENCE GUIDE (`guideRoundTrip`): its Word file seeded as the core
 *     document's QRG part, the part exported as the guide's own Word file (Q-1).
 *   - A MIGRATED PATHWAY with a Word redraft (`pathwayRoundTrip`): its printed edition
 *     migrated and its redraft imported over it as scripts/seed-legacy.ts does
 *     (ingest/redrafts.ts), each section core's body with the pathway's layers over it as the
 *     lifecycle resolves it, published as a pathway publishes (its own words: guidance and
 *     instructions stripped, the subject filled), exported onto its own Word file.
 *
 * Node only: the files are read from disk. The round trip test runs it for each template and
 * each pathway whose redraft is on this machine (round-trip.node.test.ts).
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { numberedReferences } from '#/api/published.ts'
import { layeredBody } from '#/content/layers.ts'
import { publishBody } from '#/content/publish.ts'
import { type JsonNode, normalBody } from '#/content/schema.ts'
import { redraftReadOptions } from '#/ingest/corrections.ts'
import type { DocxImport } from '#/ingest/import-docx.ts'
import { draftFromGuide, draftFromRedraft, redraftPath, seededCores } from '#/ingest/redrafts.ts'
import { LEGACY_PATHWAYS } from '#/legacy/catalogue.ts'
import { type LegacyImport, mapLegacy } from '#/legacy/map-legacy.ts'
import { seedForm } from '#/legacy/seed-form.ts'
import { outlineOrder } from '#/lib/outline.ts'
import { hyperlinkTargets } from '#/template/extract/hyperlinks.ts'
import { readOptionsFor } from '#/template/extract/leftovers.ts'
import {
	type MappedTemplate,
	mapCoreDocument,
	mapTemplate,
} from '#/template/extract/map-to-content.ts'
import type { ExtractedDocument } from '#/template/extract/model.ts'
import { readDocx } from '#/template/extract/read-docx.ts'
import {
	inQrgPart,
	mediaUrl,
	TEMPLATE_ISSUE,
	TEMPLATES,
	type TemplateInfo,
	templateByKey,
} from '#/template/templates.ts'
import { deterministicId } from '../../scripts/ids.ts'
import { draftDocx } from './docx.ts'
import { draftExport, type ExportableSection, type ExportFile } from './draft-export.ts'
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

/** The export, as the draft routes write it (server/draft-docx.ts), of one of a document's
 *  files: the document onto its template (for a pathway drafted in Word, onto its own Word
 *  file, the template behind it), or its guide onto the guide's own Word file. */
async function exported(input: {
	title: string
	kind: 'core' | 'pathway'
	sections: readonly ExportableSection[]
	references: Parameters<typeof numberedReferences>[1]
	template: TemplateInfo
	file: ExportFile
	/** The pathway's own Word file, where it was drafted in Word. */
	own?: Uint8Array
}): Promise<Uint8Array> {
	const { sections, derived } = draftExport(input.sections, input.kind, input.file)
	// The templates' citation style as seeded: numbered (the column's default).
	derived.citationStyle = 'numbered'
	const guide = input.file === 'guide' ? input.template.guide : undefined
	if (input.file === 'guide' && !guide) throw new Error(`${input.template.key} has no guide`)
	const template = await openTemplate(
		templateBytes(guide ? guide.sourceFile : input.template.sourceFile),
	)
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
		templateFigures: mediaUrl(guide ? guide.key : input.template.key, ''),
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

/** A core document as the template seed seeds it (seed-templates.ts): its template's Word
 *  file mapped, its quick reference guide's as its QRG part (Q-1), every "<hyperlink to be
 *  added>" resolved. */
function seededCore(key: string) {
	const principles = read('principles')
	const hyperlinks = hyperlinkTargets(
		mapTemplate({ model: principles.model, template: principles.template, orgId: 'core', id }),
		LEGACY_PATHWAYS,
	)
	const { template, model, media } = key === 'principles' ? principles : read(key)
	const guide = template.guide
		? readDocx(
				templateBytes(template.guide.sourceFile),
				template.guide.sourceFile,
				readOptionsFor(template.guide.key),
			)
		: null
	const mapped = mapCoreDocument({
		model,
		guide: guide?.model ?? null,
		template,
		orgId: 'core',
		id,
		hyperlinks,
	})
	// A template publishes as written (publishBody's 'template'): its body in normal form.
	const sections = outlineOrder(mapped.sections).map((s) => ({
		row: s,
		publishable: normalBody(s.bodyJson),
		notes: s.notes,
	}))
	return { template, model, media, guide, mapped, sections }
}

/** A template's round trip, by its key: its Word file against the core document's export. */
export async function roundTrip(key: string): Promise<RoundTrip> {
	const { template, model, media, mapped, sections } = seededCore(key)
	const file = await exported({
		title: mapped.document.title,
		kind: 'core',
		sections,
		references: mapped.references.map(asRow),
		template,
		file: 'document',
	})
	const back = readDocx(file, `${key}.export.docx`, readOptionsFor(key))
	return {
		source: model,
		exported: back.model,
		file,
		differences: compareModels(model, back.model, { source: media, exported: back.media }),
	}
}

/** A quick reference guide's round trip, by its template's key: the guide's Word file against
 *  the export of the core document's QRG part, written as the guide's own file (Q-1). */
export async function guideRoundTrip(key: string): Promise<RoundTrip> {
	const { template, guide, mapped, sections } = seededCore(key)
	if (!template.guide || !guide) throw new Error(`${key} has no quick reference guide`)
	const file = await exported({
		title: mapped.document.title,
		kind: 'core',
		sections,
		references: mapped.references.map(asRow),
		template,
		file: 'guide',
	})
	const back = readDocx(
		file,
		`${template.guide.key}.export.docx`,
		readOptionsFor(template.guide.key),
	)
	return {
		source: guide.model,
		exported: back.model,
		file,
		differences: compareModels(guide.model, back.model, {
			source: guide.media,
			exported: back.media,
		}),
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
	const file = await exported({
		title: drafted.document.title,
		kind: 'pathway',
		sections: exportable(drafted, core),
		// Core's references and the pathway's: a core block cites core's.
		references: [...core.references, ...drafted.references].map(asRow),
		template,
		file: 'document',
		own: new Uint8Array(readFileSync(path)),
	})
	const back = readDocx(
		file,
		`${pathwaySlug}.export.docx`,
		redraftReadOptions(template.key, pathwaySlug),
	)
	return {
		source: model,
		exported: back.model,
		file,
		differences: compareModels(model, back.model, { source: media, exported: back.media }),
	}
}

/** A pathway's draft as the draft routes export it: each section as the lifecycle resolves it
 *  while the core has never published (a shared section is core's draft body, as the template
 *  seed wrote it, with the pathway's layers over it), published as a pathway publishes. */
function exportable(drafted: LegacyImport, core: MappedTemplate): ExportableSection[] {
	const coreBodies = new Map(core.sections.map((s) => [s.id, normalBody(s.bodyJson)]))
	const subject = drafted.document.subject
	return outlineOrder(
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
}

/** A section of a draft as a reader reads it: its title and its words. */
export interface SectionReading {
	title: string | null
	words: string
}

/** A body's words as a reader reads them: a block's text runs on, whatever marks split it;
 *  blocks are apart. */
const wordsOf = (body: JsonNode | null): string => {
	const read = (n: JsonNode): string =>
		n.type === 'text'
			? (n.text ?? '')
			: n.type === 'citation'
				? '[citation]'
				: ` ${(n.content ?? []).map(read).join('')} `
	return body ? read(body).replace(/\s+/g, ' ').trim() : ''
}

/** The QRG part of a draft as a reader reads it, section by section in outline order. */
const guideReading = (drafted: LegacyImport, core: MappedTemplate): SectionReading[] =>
	exportable(drafted, core)
		.filter((s) => inQrgPart(s.row.address) && !s.row.hidden)
		.map((s) => ({ title: s.row.title, words: wordsOf(s.publishable) }))

/**
 * A guide drafted in Word imports like a full pathway (Q-3, I-1): a pathway's draft, its QRG
 * part exported as the guide's own Word file (as draft-guide.docx is), read back and imported
 * over the same draft. The guide reads as it did, section by section and word for word, and
 * the document's sections are untouched.
 */
export async function guideImportRoundTrip(pathwaySlug: string): Promise<{
	/** The guide's Word file as the export wrote it. */
	file: Uint8Array
	/** The QRG part's sections as they publish, before and after. */
	beforeBodies: (JsonNode | null)[]
	afterBodies: (JsonNode | null)[]
	before: SectionReading[]
	after: SectionReading[]
	/** The document's sections, before and after: the guide's import never touches them. */
	documentBefore: string
	documentAfter: string
	report: DocxImport['report']
}> {
	const pathway = LEGACY_PATHWAYS.find((p) => p.pathwaySlug === pathwaySlug)
	if (!pathway) throw new Error(`${pathwaySlug} is not catalogued`)
	const { hyperlinks, cores } = seededCores(deterministicId)
	const core = cores.get(pathway.audience)
	if (!core) throw new Error(`no core for ${pathway.audience}`)
	const template = TEMPLATES.find((t) => t.kind === pathway.audience)
	if (!template) throw new Error(`no template for ${pathway.audience}`)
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
	const path = redraftPath(pathwaySlug)
	const drafted = path
		? draftFromRedraft({ pathway, path, core, migrated, id: deterministicId, hyperlinks }).drafted
		: migrated
	const file = await exported({
		title: drafted.document.title,
		kind: 'pathway',
		sections: exportable(drafted, core),
		references: [...core.references, ...drafted.references].map(asRow),
		template,
		file: 'guide',
	})
	const reimported = draftFromGuide({
		pathway,
		path: `${pathwaySlug}.guide.export.docx`,
		bytes: file,
		core,
		drafted,
		id: deterministicId,
		hyperlinks,
	})
	const documentOf = (d: LegacyImport) =>
		JSON.stringify(d.sections.filter((s) => !inQrgPart(s.address)))
	const bodiesOf = (d: LegacyImport) =>
		exportable(d, core)
			.filter((s) => inQrgPart(s.row.address) && !s.row.hidden)
			.map((s) => s.publishable)
	return {
		file,
		beforeBodies: bodiesOf(drafted),
		afterBodies: bodiesOf(reimported.drafted),
		before: guideReading(drafted, core),
		after: guideReading(reimported.drafted, core),
		documentBefore: documentOf(drafted),
		documentAfter: documentOf(reimported.drafted),
		report: reimported.imported.report,
	}
}
