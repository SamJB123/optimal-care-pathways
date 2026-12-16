/**
 * THE operation table for published content (decisions 122, 125): each read declared
 * once, served over REST (chanfana), MCP (SDK v2 tools) and capnweb. Public: published
 * versions only, no drafts, no identity.
 *
 * Identifiers: a document by slug (Cancer Council's partner slug when set); a section by
 * its canonical address within the document ("3.1", "2/supportive-care"); an item, for
 * search and fetch, as `slug#address`.
 */

import { NotFound, operationsFor } from '@aicolab/app-kit/api'
import { desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { citationNumbers, citedBody, type DerivedView, sectionLabels } from '#/content/derived.ts'
import { bodyToMarkdown } from '#/content/markdown.ts'
import { parseNotes } from '#/content/notes.ts'
import { renderBodyHtml } from '#/content/render-html.tsx'
import type { JsonNode } from '#/content/schema.ts'
import { schema } from '#/db/index.ts'
import { documentName } from '#/lib/labels.ts'
import { glossaryEntriesOf, holdsGlossary } from '#/template/glossary.ts'
import { PRINCIPLE_PANELS } from '#/template/principle-panels.ts'
import { composeReading } from './compose.ts'
import { labelledBody, readingMap, subtreeAddresses } from './compose-display.ts'
import { referenceAliases } from './compose-match.ts'
import { readingOf } from './compose-read.ts'
import { principleAddresses } from './principle-addresses.ts'
import { populationPanels } from './principle-panels.ts'
import { PRINTED_VERSION_NO } from './printed.ts'
import {
	type ApiContext,
	alignedGuide,
	documentSectionsOf,
	documentUrl,
	type FrozenSection,
	guideOf,
	guideStepOf,
	guideUrl,
	listPublished,
	type NumberedReference,
	PARTS,
	type PublishedVersion,
	printedRecordOf,
	referencesFor,
	revisionChanges,
	searchPublished,
	sectionNamed,
	sectionsInPart,
	sectionsOfVersion,
	sectionText,
	sectionUrl,
	versionOf,
} from './published.ts'
import { derivedFor } from './reader-sections.ts'

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

const slug = z
	.string()
	.min(1)
	.max(120)
	.describe('The document slug (the partner slug when one is set)')
const address = z
	.string()
	.min(1)
	.max(200)
	.describe(
		'The section: its address within the document, e.g. "3.1" or "2/supportive-care"; its stable key, which outlives renumbering; or an address it had in an earlier edition, which resolves to the section now',
	)
const version = z.coerce
	.number()
	.int()
	.positive()
	.optional()
	.describe('A version number; the current published version when omitted')

const documentSummary = z.object({
	slug: z.string(),
	title: z.string(),
	kind: z.enum(['core', 'pathway']),
	audience: z.enum(['cancer', 'population', 'principles']),
	subject: z.string(),
	version: z.number().int(),
	label: z.string().nullable(),
	releaseNotes: z.string().nullable(),
	publishedAt: z.string().nullable().describe('ISO 8601'),
	structure: z
		.enum(['template', 'printed'])
		.describe(
			'template = an edition published in the current template. printed = the pathway’s printed edition, read from its PDF and served until the pathway publishes in the template: its sections are addressed by the print’s own headings ("step-3/staging"), carry no stable key and are all the pathway’s own, so their addresses change when the pathway publishes in the template',
		),
	url: z.string(),
})

const outlineEntry = z.object({
	address: z.string(),
	key: z
		.string()
		.nullable()
		.describe(
			'The section’s stable key, which outlives its number and title: the same in the core document and every pathway. Cross-references in the content name their section by it.',
		),
	parentAddress: z.string().nullable(),
	title: z.string().nullable(),
	titleCitations: z
		.array(z.string())
		.describe('Reference ids the heading itself cites, numbered before the body’s citations'),
	printedNumber: z.string().nullable(),
	ownership: z
		.enum(['shared', 'owned'])
		.describe('shared = the core document’s content, rendered by reference'),
	pointOfCare: z.boolean(),
	lastChangedVersion: z
		.number()
		.int()
		.describe('The version in which this section’s content last changed'),
	url: z.string(),
})

/** A body is ProseMirror JSON in the content schema (src/content/schema.ts): a `doc` node
 *  whose `content` holds the template's block nodes. The content schema is the contract;
 *  on the wire the API describes the node shape loosely (a typed node with any further
 *  fields) so both OpenAPI and MCP's JSON Schema can state it, and readers validate
 *  against the real schema (`parseBody`). */
const body = z
	.looseObject({ type: z.string().describe('The node type, "doc" at the top') })
	.nullable()
	.describe('The section body as ProseMirror JSON in the content schema')

/** A frozen body as the API carries it: the same JSON, typed as the wire shape. */
const wireBody = (node: JsonNode | null): z.output<typeof body> => (node ? { ...node } : null)

/** References as the API carries them: each one's Word-set words typed as the wire shape. */
const wireReferences = (refs: NumberedReference[]) =>
	refs.map((r) => ({ ...r, content: r.content ? r.content.map((n) => ({ ...n })) : null }))

/** One form per call, the same on every door: Markdown unless asked otherwise. */
const FORMATS = ['markdown', 'html', 'json'] as const
const format = z
	.enum(FORMATS)
	.default('markdown')
	.describe(
		'The form each section body is returned in: markdown (the default, for reading), html (rendered as the site renders it), or json (the content-schema document node, for tools that walk the structure)',
	)
type Format = (typeof FORMATS)[number]
const formatOut = z.enum(FORMATS).describe('The form the bodies are in')

/** One part of a document, so a reader need not take the whole: the front matter (title
 *  page to the last section before Step 1), one of the seven steps, or the back matter
 *  (everything after Step 7: Find out more, appendices, references). */
const part = z
	.enum(PARTS)
	.optional()
	.describe(
		'One part of the document: "front" (before Step 1), a step "1"–"7", "back" (after Step 7), or "guide" (its quick reference guide). Omitted: the whole document, its guide aside (the guide is read on its own).',
	)
const partOut = z
	.enum(PARTS)
	.nullable()
	.describe('The part returned; null for the whole document, its guide aside')

/** The body in the requested form: text for markdown and html, the doc node for json;
 *  null when the section has no body of its own. */
const content = z
	.union([z.string(), body])
	.nullable()
	.describe(
		'The body in the requested format: a string for markdown and html, the content-schema doc node for json; null where the section has no body',
	)

const define = operationsFor<ApiContext>()

/** A template's note (decision 177): its instruction to the people who write a pathway,
 *  kept beside the body and anchored to one of its blocks. */
const note = z.object({
	id: z.string(),
	anchor: z
		.string()
		.nullable()
		.describe('The `blockId` of the block in `content` (json) it governs; null for the section'),
	at: z
		.enum(['before', 'after', 'in'])
		.describe('Where it stood against that block: before it, after it, or inside it'),
	inline: z
		.boolean()
		.optional()
		.describe('A prompt written inside the block’s own sentence ("<Optional>")'),
	content: z
		.array(z.looseObject({ type: z.string() }))
		.describe('Its words, as content-schema block nodes'),
})

const section = outlineEntry.extend({
	content,
	notes: z
		.array(note)
		.optional()
		.describe(
			'A template’s instructions for this section, beside its content (core documents only)',
		),
})

/** A frozen section's body in one form; a printed section's rendered now. */
const contentIn = (
	s: Pick<FrozenSection, 'bodyJson' | 'html' | 'markdown' | 'printed'>,
	form: Format,
) =>
	form === 'json'
		? wireBody(s.bodyJson ?? null)
		: s.printed
			? s.printed.render(form)
			: form === 'html'
				? s.html
				: s.markdown

const reference = z.object({
	number: z.number().int(),
	id: z.string(),
	citation: z.string().describe('Its words as one line'),
	url: z.string().nullable(),
	content: z
		.array(z.looseObject({ type: z.string() }))
		.nullable()
		.describe(
			'Its words as Word sets them, as content-schema inline nodes (links on the words that carry them, italics, raised text); null for a reference not read from Word',
		),
	source: z.string().nullable().describe('The Word paragraph ids of its endnote, space-separated'),
	label: z
		.string()
		.nullable()
		.describe(
			'The reference as an author–date citation names it ("Hayes et al. 2019a"); null where it is cited by number only',
		),
})

const versionEntry = z.object({
	version: z.number().int(),
	status: z.enum(['draft', 'published', 'archived']),
	label: z.string().nullable(),
	releaseNotes: z.string().nullable(),
	publishedAt: z.string().nullable(),
})

// ---------------------------------------------------------------------------
// Mapping
// ---------------------------------------------------------------------------

const iso = (date: Date | null): string | null => date?.toISOString() ?? null

const summaryOf = (ctx: ApiContext, v: PublishedVersion): z.output<typeof documentSummary> => ({
	slug: v.slug,
	title: v.title,
	kind: v.kind,
	audience: v.audience,
	subject: v.subject,
	version: v.version,
	label: v.label,
	releaseNotes: v.releaseNotes,
	publishedAt: iso(v.publishedAt),
	structure: v.printed ? 'printed' : 'template',
	url: documentUrl(ctx.origin, v.slug),
})

const outlineOf = (
	ctx: ApiContext,
	slugValue: string,
	s: FrozenSection,
): z.output<typeof outlineEntry> => ({
	address: s.address,
	key: s.key ?? null,
	parentAddress: s.parentAddress,
	title: s.title,
	titleCitations: s.titleCitations ?? [],
	printedNumber: s.printedNumber,
	ownership: s.ownership,
	pointOfCare: s.pointOfCare,
	lastChangedVersion: s.lastChangedVersionNo,
	url: sectionUrl(ctx.origin, slugValue, s.address),
})

const sectionOf = (
	ctx: ApiContext,
	slugValue: string,
	s: FrozenSection,
	form: Format,
): z.output<typeof section> => {
	const notes = parseNotes(s.notesJson)
	return {
		...outlineOf(ctx, slugValue, s),
		content: contentIn(s, form),
		...(notes.length > 0
			? {
					notes: notes.map((n) => ({
						id: n.id,
						anchor: n.anchor,
						at: n.at,
						...(n.inline ? { inline: true } : {}),
						content: n.content.map((c) => ({ ...c })),
					})),
				}
			: {}),
	}
}

/** The references a set of sections cites, numbered as the WHOLE document numbers them:
 *  a part or a section keeps the numbers a reader sees in the full document. */
const referencesCitedBy = async (
	ctx: ApiContext,
	all: FrozenSection[],
	chosen: FrozenSection[],
) => {
	const numbered = wireReferences(await referencesFor(ctx.d, all))
	if (chosen.length === all.length) return numbered
	const cited = new Set(
		Object.keys(
			citationNumbers(chosen.map((s) => citedBody(s.titleCitations, s.bodyJson ?? null))),
		),
	)
	return numbered.filter((r) => cited.has(r.id))
}

const ITEM = /^([^#]+)#(.+)$/

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------

export const listDocuments = define({
	name: 'list_documents',
	summary: 'List the published documents',
	description:
		'Every Optimal Care Pathway and core-content document that has a published version, with its slug, current version, label, release notes and publish date. A pathway that has not yet published in the current template is listed with its printed edition (`structure`: "printed"), which every operation but get_composed reads. Call this first to find a slug.',
	tags: ['documents'],
	input: z.object({}),
	output: z.object({ documents: z.array(documentSummary) }),
	rest: { method: 'GET', path: '/documents' },
	handler: async (_input, ctx) => ({
		documents: (await listPublished(ctx.d)).map((v) => summaryOf(ctx, v)),
	}),
})

export const getDocument = define({
	name: 'get_document',
	summary: 'Get a document’s outline and references',
	description:
		'One published document: its summary, the outline of its sections in reading order (addresses, titles, which are shared core content, per-section last-changed version) and its numbered References list. Bodies are not included; use get_section or get_document_full.',
	tags: ['documents'],
	input: z.object({ slug, version }),
	output: z.object({
		document: documentSummary,
		outline: z.array(outlineEntry),
		references: z.array(reference),
	}),
	rest: { method: 'GET', path: '/documents/{slug}' },
	handler: async ({ slug: slugValue, version: versionNo }, ctx) => {
		const v = await versionOf(ctx.d, slugValue, versionNo)
		// The guide's part is the guide's own door (Q-4).
		const sections = await documentSectionsOf(ctx.d, v)
		return {
			document: summaryOf(ctx, v),
			outline: sections.map((s) => outlineOf(ctx, v.slug, s)),
			references: wireReferences(await referencesFor(ctx.d, sections)),
		}
	},
})

export const getSection = define({
	name: 'get_section',
	summary: 'Get one section',
	description:
		'One section of a published document by its address: the body in one form (Markdown unless `format` says html or json), plus the references it cites numbered as the whole document numbers them. The section alone unless `subsections` is "all", which adds every section under it, at any depth, in reading order, with the references they cite too. Cross-references to other sections are typed links carrying the target address.',
	tags: ['sections'],
	input: z.object({
		slug,
		address,
		version,
		format,
		subsections: z
			.enum(['none', 'all'])
			.default('none')
			.describe(
				'"all" returns every section under this one too, at any depth, in reading order (`subsections`); "none" (the default) returns the section alone',
			),
	}),
	output: z.object({
		document: documentSummary,
		format: formatOut,
		section,
		subsections: z
			.array(section)
			.optional()
			.describe(
				'Every section under this one, at any depth, in reading order, each with its `parentAddress`; present when `subsections` is "all"',
			),
		references: z.array(reference),
	}),
	rest: { method: 'GET', path: '/documents/{slug}/sections/{address+}' },
	handler: async (
		{ slug: slugValue, address: addressValue, version: versionNo, format: form, subsections },
		ctx,
	) => {
		const v = await versionOf(ctx.d, slugValue, versionNo)
		const sections = await sectionsOfVersion(ctx.d, v)
		// By its address, its key, or an address from an earlier edition (A-1).
		const found = await sectionNamed(ctx.d, v, sections, addressValue)
		if (!found) throw new NotFound(`"${v.title}" has no section "${addressValue}".`)
		// The sections under it: in reading order a section follows its parent, so one pass
		// gathers every depth.
		const under: FrozenSection[] = []
		if (subsections === 'all') {
			const within = new Set([found.address])
			for (const s of sections)
				if (s !== found && s.parentAddress !== null && within.has(s.parentAddress)) {
					within.add(s.address)
					under.push(s)
				}
		}
		return {
			document: summaryOf(ctx, v),
			format: form,
			section: sectionOf(ctx, v.slug, found, form),
			...(subsections === 'all'
				? { subsections: under.map((s) => sectionOf(ctx, v.slug, s, form)) }
				: {}),
			references: await referencesCitedBy(ctx, sections, [found, ...under]),
		}
	},
})

export const getDocumentFull = define({
	name: 'get_document_full',
	summary: 'Get a whole document, or one part of it',
	description:
		'A published document with its sections in reading order, each body in one form (Markdown unless `format` says html or json), and the References list numbered as the whole document numbers it. Pass `part` to take one part at a time — "front", a step "1" to "7", or "back" — with only the references that part cites; omit it for everything. A whole pathway is long: prefer a part, or get_document plus get_section, when you need less.',
	tags: ['documents'],
	input: z.object({ slug, version, format, part }),
	output: z.object({
		document: documentSummary,
		format: formatOut,
		part: partOut,
		sections: z.array(section),
		references: z.array(reference),
		populationConsiderations: z
			.array(
				z.object({
					principle: z.string(),
					note: z.string().describe('The note of the Principles the panel stands in place of'),
					pathways: z.array(
						z.object({ slug: z.string(), title: z.string(), address: z.string(), url: z.string() }),
					),
				}),
			)
			.optional()
			.describe(
				'The Principles only (P-4): for each principle, the published population pathways’ sections of considerations for it',
			),
	}),
	rest: { method: 'GET', path: '/documents/{slug}/full' },
	handler: async ({ slug: slugValue, version: versionNo, format: form, part: partValue }, ctx) => {
		const v = await versionOf(ctx.d, slugValue, versionNo)
		// Without a part, the document without its guide (Q-4); "guide", the guide.
		const all = await sectionsOfVersion(ctx.d, v)
		const chosen = sectionsInPart(all, partValue)
		const panels = v.audience === 'principles' ? await populationPanels(ctx.d) : null
		return {
			document: summaryOf(ctx, v),
			format: form,
			part: partValue ?? null,
			sections: chosen.map((s) => sectionOf(ctx, v.slug, s, form)),
			references: await referencesCitedBy(ctx, all, chosen),
			...(panels
				? {
						populationConsiderations: PRINCIPLE_PANELS.map((p) => ({
							principle: p.principle,
							note: p.note,
							pathways: (panels[p.note] ?? []).map((e) => ({
								slug: e.slug,
								title: e.title,
								address: e.address,
								url: sectionUrl(ctx.origin, e.slug, e.address),
							})),
						})),
					}
				: {}),
		}
	},
})

export const getQuickReferenceGuide = define({
	name: 'get_quick_reference_guide',
	summary: 'Get a document’s quick reference guide',
	description:
		'The quick reference guide of a published pathway (decision 168): the pathway’s guide part, authored with it and published with it, its sections in reading order with their bodies in one form (Markdown unless `format` says html or json), each with the pathway step it belongs to, and the references the guide cites numbered as the whole document numbers them. Its timeframes and key definitions are the pathway’s own (Q-2). Also a page at /p/{slug}/quick-reference-guide and a PDF; get_composed with `guide` reads a cancer pathway’s guide with population pathways’ guides. A printed edition’s guide is its "Summary" chapter, in its PDF with the rest.',
	tags: ['documents'],
	input: z.object({ slug, version, format }),
	output: z.object({
		document: documentSummary,
		format: formatOut,
		sections: z.array(
			section.extend({
				step: z
					.number()
					.int()
					.nullable()
					.describe(
						'The pathway step (1–7) the section belongs to, which the guide is arranged by',
					),
			}),
		),
		references: z.array(reference),
	}),
	rest: { method: 'GET', path: '/documents/{slug}/quick-reference-guide' },
	handler: async ({ slug: slugValue, version: versionNo, format: form }, ctx) => {
		const v = await versionOf(ctx.d, slugValue, versionNo)
		const guide = await guideOf(ctx.d, v)
		const all = wireReferences(await referencesFor(ctx.d, guide.all))
		const cited = new Set(
			Object.keys(
				citationNumbers(guide.sections.map((s) => citedBody(s.titleCitations, s.bodyJson ?? null))),
			),
		)
		return {
			document: summaryOf(ctx, v),
			format: form,
			sections: guide.sections.map((s) => ({
				...sectionOf(ctx, v.slug, s, form),
				// A guide section is read on the guide's page; a printed guide's with its print.
				...(v.printed
					? {}
					: { url: `${guideUrl(ctx.origin, v.slug)}#${encodeURIComponent(s.address)}` }),
				step: guideStepOf(s.address),
			})),
			references: all.filter((r) => cited.has(r.id)),
		}
	},
})

export const listVersions = define({
	name: 'list_versions',
	summary: 'List a document’s versions',
	description:
		'Every version of a document, newest first: the draft in progress, the published one and the archived ones, with labels, release notes and publish dates. A pathway’s printed edition is its version 1: published until the pathway publishes in the template, archived and still readable after. Pass a version number to get_document, get_section or get_document_full to read an archived version.',
	tags: ['documents'],
	input: z.object({ slug }),
	output: z.object({ document: documentSummary, versions: z.array(versionEntry) }),
	rest: { method: 'GET', path: '/documents/{slug}/versions' },
	handler: async ({ slug: slugValue }, ctx) => {
		const v = await versionOf(ctx.d, slugValue)
		const rows = await ctx.d
			.select()
			.from(schema.versions)
			.where(eq(schema.versions.documentId, v.documentId))
			.orderBy(desc(schema.versions.versionNo))
		// An update's baseline (decision 192) is the team's working record, never a version
		// readers are offered.
		const versions: z.output<typeof versionEntry>[] = rows
			.flatMap((r) => (r.status === 'baseline' ? [] : [{ ...r, status: r.status }]))
			.map((r) => ({
				version: r.versionNo,
				status: r.status,
				label: r.label,
				releaseNotes: r.releaseNotes,
				publishedAt: iso(r.publishedAt),
			}))
		// The printed edition is version 1 (decision 198): the published one until the pathway
		// publishes in the template, an earlier one after.
		const printed = await printedRecordOf(ctx.d, v)
		if (printed && !versions.some((e) => e.version === PRINTED_VERSION_NO))
			versions.push({
				version: PRINTED_VERSION_NO,
				status: v.printed ? 'published' : 'archived',
				label: printed.edition,
				releaseNotes: null,
				publishedAt: iso(printed.publishedAt),
			})
		return { document: summaryOf(ctx, v), versions }
	},
})

const sourceGroup = z.object({
	start: z
		.number()
		.int()
		.nonnegative()
		.describe('Zero-based index of the first block or row in this group'),
	count: z.number().int().positive(),
	pathways: z
		.array(z.string())
		.describe(
			'Pathway slugs in selection order. Show their names above the group unless every selected pathway is listed.',
		),
})

const composedBlock = z.object({
	rowGroups: z
		.array(sourceGroup)
		.optional()
		.describe(
			'Source ranges within a combined box or table, counting its direct children including banners and header rows. Each resource list within a range belongs to the same sources.',
		),
	blockId: z.string().nullable().describe('The block’s id in the pathway it is read from'),
	source: z
		.enum(['core', 'pathway'])
		.describe('core = the template’s words; pathway = written by the pathway in `from`'),
	from: z.string().describe('The pathway it is read from, by slug'),
	alsoIn: z
		.array(z.string())
		.describe('The other pathways that hold the same block, word for word, by slug'),
	notes: z
		.array(
			z.object({
				from: z.string().describe('The population pathway that says so, by slug'),
				kind: z
					.enum(['not-relevant', 'differs'])
					.describe(
						'not-relevant = that pathway leaves the block out; differs = its own version is labelled in this section',
					),
				text: z
					.string()
					.nullable()
					.describe('That pathway’s words to readers, where it wrote them'),
			}),
		)
		.describe('What population pathways say about the block for their group'),
})

const composedSection = section.extend({
	headings: z
		.array(
			z.object({
				from: z.string(),
				key: z.string().nullable(),
				title: z.string().nullable(),
				printedNumber: z.string().nullable(),
				titleCitations: z.array(z.string()),
			}),
		)
		.describe('Each contributing pathway’s original heading, including headings with no body'),
	groups: z
		.array(sourceGroup)
		.describe(
			'Contiguous runs of top-level blocks. In JSON these index both blocks and content.content.',
		),
	source: z
		.enum(['cancer', 'population'])
		.describe(
			'cancer = the cancer pathway’s section, with every population pathway’s blocks laid in; population = a population pathway’s section the cancer pathway has none at the address of',
		),
	from: z.string().describe('Whose section it is, by slug'),
	blocks: z
		.array(composedBlock)
		.describe('Each top-level block of `content`, in order, with its source (A-2)'),
})

export const getComposed = define({
	name: 'get_composed',
	summary: 'Read a cancer pathway with population pathways, heading by heading',
	description:
		'A cancer pathway with one or more population pathways. Matching headings are read together. Shared content appears once, followed by each pathway’s own material in selection order. Bullets, checklist items, resources and table rows can have their own sources. Additional headings stay with their parent. Markdown and HTML include source labels above or beside the relevant material. JSON keeps the content separate from its source groups. Notes identify omissions and variations. References retain their numbers across parts. Use part "guide" for the quick reference guides.',
	tags: ['documents'],
	input: z.object({
		cancer: slug.describe('The cancer-type pathway’s slug'),
		population: z
			.string()
			.min(1)
			.max(600)
			.describe('The population-group pathways’ slugs, separated by commas'),
		format,
		part,
		section: z
			.string()
			.min(1)
			.max(300)
			.optional()
			.describe(
				'One heading and its descendants, by address in the combined outline, e.g. "1.1" or "1/supportive-care". Use with part "guide" for a combined guide address.',
			),
	}),
	output: z.object({
		cancer: documentSummary,
		populations: z.array(documentSummary),
		format: formatOut,
		part: partOut,
		sections: z.array(composedSection),
		references: z.array(reference),
	}),
	rest: { method: 'GET', path: '/composed/{cancer}/{population}' },
	handler: async ({ cancer, population, format: form, part: partValue, section }, ctx) => {
		const slugs = [
			...new Set(
				population
					.split(',')
					.map((s) => s.trim())
					.filter(Boolean),
			),
		]
		const c = await versionOf(ctx.d, cancer)
		const selected = await Promise.all(slugs.map((s) => versionOf(ctx.d, s)))
		// A partner slug and the CMS slug can both name one edition.
		const ps = [...new Map(selected.map((p) => [p.documentId, p])).values()]
		// The reading is laid block over block of the template, which a printed edition has
		// none of (decision 198).
		const stillPrinted = [c, ...ps].filter((v) => v.printed)
		if (stillPrinted.length > 0)
			throw new NotFound(
				`The composed reading needs every pathway published in the template. Still its printed edition: ${stillPrinted.map((v) => `"${v.slug}" (${v.title})`).join(', ')}.`,
			)
		if (
			c.audience !== 'cancer' ||
			c.kind !== 'pathway' ||
			!ps.length ||
			ps.some((p) => p.audience !== 'population' || p.kind !== 'pathway')
		)
			throw new NotFound('Choose one cancer pathway and at least one population pathway.')
		const guide = partValue === 'guide'
		const documents = [c, ...ps]
		const names = new Map(documents.map((v) => [v.slug, documentName(v)]))
		const inputs = await Promise.all(
			documents.map(async (version) => {
				const all = await sectionsOfVersion(ctx.d, version)
				const rows = guide ? alignedGuide(all) : sectionsInPart(all, undefined)
				return { rows, input: await readingOf(ctx.d, version, rows) }
			}),
		)
		const [primary, ...populations] = inputs
		if (!primary) throw new NotFound('The cancer pathway has no published edition.')
		const rows = inputs.flatMap((d) => d.rows)
		// Two templates can cite the same publication under different reference ids.
		// Compare the actual references before eliding a duplicate paragraph.
		const references = await referencesFor(ctx.d, rows)
		const byId = new Map(references.map((r) => [r.id, r]))
		const reading = composeReading(
			primary.input,
			populations.map((p) => p.input),
			referenceAliases(references),
		)
		const frozen = new Map<string, FrozenSection>()
		const inPart = new Set<string>()
		for (const { rows, input } of inputs) {
			for (const s of rows) frozen.set(`${input.slug} ${s.address}`, s)
			for (const s of guide ? rows : sectionsInPart(rows, partValue))
				inPart.add(`${input.slug} ${s.address}`)
		}
		const bodies = reading.map((s) => ({
			s,
			titleCitations: [...new Set(s.headings.flatMap((h) => h.titleCitations ?? []))],
			bodyJson: { type: 'doc', content: s.blocks.map((b) => b.node) } as JsonNode,
		}))
		const cited = (b: (typeof bodies)[number]) => citedBody(b.titleCitations, b.bodyJson)
		const derived: DerivedView = {
			...derivedFor(primary.rows),
			sections: sectionLabels([...rows, ...primary.rows]),
			map: readingMap(bodies.map(({ s, bodyJson }) => ({ ...s.section, body: bodyJson }))),
			referenceNumbers: citationNumbers(bodies.map(cited)),
			principles: await principleAddresses(ctx.d),
		}
		const within =
			section &&
			subtreeAddresses(
				reading.map((s) => s.section),
				section,
			)
		const chosen = bodies.filter(
			({ s }) =>
				(!within || within.has(s.section.address)) && inPart.has(`${s.from} ${s.section.address}`),
		)
		if (section && !chosen.length) throw new NotFound(`No section "${section}" in this reading.`)
		const ids = new Set(Object.keys(citationNumbers(chosen.map(cited))))
		const numbered = Object.entries(derived.referenceNumbers).flatMap(([id, number]) => {
			const ref = byId.get(id)
			return ref && ids.has(id) ? [{ ...ref, number }] : []
		})
		return {
			cancer: summaryOf(ctx, c),
			populations: ps.map((p) => summaryOf(ctx, p)),
			format: form,
			part: partValue ?? null,
			sections: chosen.flatMap(({ s, bodyJson, titleCitations }) => {
				const row = frozen.get(`${s.from} ${s.section.address}`)
				if (!row) return []
				const content =
					form === 'json'
						? wireBody(bodyJson)
						: form === 'html'
							? renderBodyHtml(labelledBody(s, names), derived)
							: bodyToMarkdown(labelledBody(s, names), derived)
				return [
					{
						...outlineOf(ctx, s.from, row),
						...(guide ? { url: guideUrl(ctx.origin, s.from) } : {}),
						titleCitations,
						content,
						source: s.source,
						from: s.from,
						headings: s.headings.map(({ from, key, title, printedNumber, titleCitations }) => ({
							from,
							key,
							title,
							printedNumber,
							titleCitations: titleCitations ?? [],
						})),
						groups: s.groups,
						blocks: s.blocks.map((b) => ({
							blockId: typeof b.node.attrs?.blockId === 'string' ? b.node.attrs.blockId : null,
							source: b.source,
							from: b.from,
							alsoIn: b.alsoIn,
							notes: b.notes,
							...(b.rowGroups ? { rowGroups: b.rowGroups } : {}),
						})),
					},
				]
			}),
			references: wireReferences(numbered),
		}
	},
})

const searchHit = z.object({
	id: z.string().describe('Pass to fetch: "slug#address"'),
	slug: z.string(),
	address: z.string(),
	title: z.string(),
	documentTitle: z.string(),
	snippet: z.string(),
	url: z.string(),
})

export const search = define({
	name: 'search',
	summary: 'Search the published text',
	description:
		'Full-text search over the published documents, ranked by relevance with titles weighted over bodies; word stems match ("screen" finds "screening"). Every word must appear, or any word when nothing has them all. At most three hits per document come before any document’s fourth, so one long pathway does not fill the list. Returns an id for fetch, the section and document titles, a snippet with the matched words marked **like this**, and a citation url.',
	tags: ['search'],
	input: z.object({
		query: z.string().min(1).max(200).describe('What to look for'),
		limit: z.coerce
			.number()
			.int()
			.min(1)
			.max(50)
			.optional()
			.describe('At most this many results (default 20)'),
	}),
	output: z.object({ results: z.array(searchHit) }),
	rest: { method: 'GET', path: '/search' },
	handler: async ({ query, limit }, ctx) => ({
		results: (await searchPublished(ctx, query, limit ?? 20)).map((hit) => ({
			id: `${hit.slug}#${hit.address}`,
			...hit,
		})),
	}),
})

export const fetchItem = define({
	name: 'fetch',
	summary: 'Fetch one item by id',
	description:
		'The full text of one published section by the id a search returned ("slug#address"): title, plain text, citation url and metadata.',
	tags: ['search'],
	input: z.object({ id: z.string().min(3).max(320).describe('"slug#address", from search') }),
	output: z.object({
		id: z.string(),
		title: z.string(),
		text: z.string(),
		url: z.string(),
		metadata: z.record(z.string(), z.string()).optional(),
	}),
	rest: { method: 'GET', path: '/items/{id+}' },
	handler: async ({ id }, ctx) => {
		const match = ITEM.exec(id)
		if (!match) throw new NotFound(`"${id}" is not an item id ("slug#address").`)
		const [, slugValue = '', addressValue = ''] = match
		const v = await versionOf(ctx.d, slugValue)
		// By its address, its key, or an address from an earlier edition (A-1).
		const found = await sectionNamed(ctx.d, v, await sectionsOfVersion(ctx.d, v), addressValue)
		if (!found) throw new NotFound(`"${v.title}" has no section "${addressValue}".`)
		return {
			id,
			title: `${[found.printedNumber, found.title].filter(Boolean).join(' ') || found.address} — ${v.title}`,
			text: sectionText(found),
			url: sectionUrl(ctx.origin, v.slug, found.address),
			metadata: {
				document: v.title,
				slug: v.slug,
				address: found.address,
				version: String(v.version),
				lastChangedVersion: String(found.lastChangedVersionNo),
			},
		}
	},
})

export const getGlossary = define({
	name: 'get_glossary',
	summary: 'Get a document’s glossary',
	description:
		'The glossary of a published document (V-5; decisions 171, 195): each entry’s term and definition, and whose it is — core’s (the words every pathway shares) or the pathway’s own. Terms in the text are linked to these entries.',
	tags: ['documents'],
	input: z.object({ slug, version }),
	output: z.object({
		document: documentSummary,
		entries: z.array(
			z.object({
				term: z.string(),
				definition: z.string(),
				source: z.enum(['core', 'pathway']).describe('Core’s shared entry, or the pathway’s own'),
			}),
		),
	}),
	rest: { method: 'GET', path: '/documents/{slug}/glossary' },
	handler: async ({ slug: slugValue, version: versionNo }, ctx) => {
		const v = await versionOf(ctx.d, slugValue, versionNo)
		// A printed edition's glossary is prose under its own heading, not entries: none here.
		const section = (await sectionsOfVersion(ctx.d, v)).find((s) => holdsGlossary(s.key))
		// A pathway's own entries and its own copies of core's are in its frozen layers.
		const own = new Set(
			[
				...(section?.layersJson?.inserts ?? []).flatMap((i) => i.nodes),
				...(section?.layersJson?.copies ?? []).map((c) => c.node),
			].flatMap((n) => (typeof n.attrs?.blockId === 'string' ? [n.attrs.blockId] : [])),
		)
		return {
			document: summaryOf(ctx, v),
			entries: glossaryEntriesOf(section?.bodyJson ?? null).map((e) => ({
				term: e.term,
				definition: e.definition,
				source:
					v.kind === 'pathway' &&
					(section?.ownership !== 'shared' || (e.blockId && own.has(e.blockId)))
						? ('pathway' as const)
						: ('core' as const),
			})),
		}
	},
})

/** The table, in the order the reference lists it. */
const revisionChange = z.object({
	key: z.string().nullable().describe('The section’s stable key, the same before and after'),
	address: z.string().describe('Its address in the revision (before, for a removed section)'),
	was: z.string().nullable().describe('Its address before; null for a new section'),
	title: z.string().nullable(),
	change: z.enum(['new', 'removed', 'renumbered', 'retitled', 'reworded']),
})

export const getChangeLog = define({
	name: 'get_change_log',
	summary: 'What a template revision changed',
	description:
		'For a template kind (cancer, population, principles), what its core document changed section by section when it moved to a template revision and published (T-4, A-4): sections new, removed, renumbered, retitled or reworded, each by its stable key with its address before and after. For partners keeping their copies in step and for planning. Omit `revision` for the newest revision the core has published under; `from` is null where the core has published under one revision only.',
	tags: ['documents'],
	input: z.object({
		kind: z.enum(['cancer', 'population', 'principles']),
		revision: z.string().min(1).max(80).optional(),
	}),
	output: z.object({
		kind: z.string(),
		from: z.string().nullable().describe('The revision before, by its template id'),
		to: z.string().nullable().describe('The revision, by its template id'),
		changes: z.array(revisionChange),
	}),
	rest: { method: 'GET', path: '/change-log/{kind}' },
	handler: async ({ kind, revision }, ctx) => ({
		kind,
		...(await revisionChanges(ctx.d, kind, revision)),
	}),
})

export const operations = [
	listDocuments,
	getDocument,
	getSection,
	getDocumentFull,
	getQuickReferenceGuide,
	listVersions,
	getComposed,
	getGlossary,
	getChangeLog,
	search,
	fetchItem,
] as const
