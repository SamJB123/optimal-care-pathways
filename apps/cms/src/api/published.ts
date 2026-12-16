/**
 * Reads over the PUBLISHED content (decisions 98, 116, 125): what the public API, the
 * MCP server and the capnweb capability all serve. Everything comes from the
 * `published_versions` / `published_sections` views for the current version, or from
 * `versions` + `version_sections` for an older one; nothing here reads a draft.
 *
 * A document is addressed by its partner slug when Cancer Council has set one, else by
 * our slug. Cross-references stay typed data (a section address the partner maps to its
 * own URLs); citations are numbered in first-cited order across the version and the
 * References list is the union of the rows the bodies cite, wherever those rows live.
 */

import { NotFound } from '@aicolab/app-kit/api'

// Workers Cache (decision 126). Published content changes only at publish, so its public
// responses are cached for a day and tagged; publishing purges the document's tag and the
// tag every published response carries (lists and search span documents).
export const PUBLIC_CACHE_CONTROL = 'public, s-maxage=86400, stale-while-revalidate=3600'
export const PUBLISHED_CACHE_TAG = 'published'
export const cacheTagFor = (slug: string): string => `document-${slug}`

import { and, desc, eq, inArray, or, sql } from 'drizzle-orm'
import { authorDateLabel } from '#/content/author-year.ts'
import { citationNumbers, citedBody, inlineText, stepNumberOfAddress } from '#/content/derived.ts'
import type { JsonNode } from '#/content/schema.ts'
import type { Db } from '#/db/index.ts'
import { inGroups, schema } from '#/db/index.ts'
import { inQrgPart, QRG_PART } from '#/template/templates.ts'
import {
	PRINTED_VERSION_NO,
	type PrintedSource,
	printedDocuments,
	printedSections,
	printedSourceOf,
	printedVersionId,
} from './printed.ts'
import { forPathwayReaders } from './reader-sections.ts'

export interface ApiContext {
	d: Db
	/** Where the public read pages live, for urls in results. */
	origin: string
}

export interface PublishedVersion {
	documentId: string
	slug: string
	kind: 'core' | 'pathway'
	title: string
	subject: string
	audience: 'cancer' | 'population' | 'principles'
	versionId: string
	version: number
	label: string | null
	releaseNotes: string | null
	publishedAt: Date | null
	/** Set where this is the pathway's printed edition (decision 198), served until the
	 *  pathway publishes in the template; `versionId` then names no `versions` row. */
	printed: PrintedSource | null
}

const slugOf = (row: { slug: string; partnerSlug: string | null }): string =>
	row.partnerSlug ?? row.slug

/** A pathway's printed edition as a version: version 1, labelled as the print names itself. */
const printedVersion = (
	document: typeof schema.documents.$inferSelect,
	source: PrintedSource,
): PublishedVersion => ({
	documentId: document.id,
	slug: slugOf(document),
	kind: document.kind,
	title: document.title,
	subject: document.subject,
	audience: document.audience,
	versionId: printedVersionId(source),
	version: PRINTED_VERSION_NO,
	label: source.edition,
	releaseNotes: null,
	publishedAt: source.publishedAt,
	printed: source,
})

export const documentUrl = (origin: string, slug: string): string => `${origin}/p/${slug}`
export const sectionUrl = (origin: string, slug: string, address: string): string =>
	`${origin}/p/${slug}#${encodeURIComponent(address)}`
/** A pathway's quick reference guide page (Q-4). */
export const guideUrl = (origin: string, slug: string): string =>
	`${origin}/p/${slug}/quick-reference-guide`

/** Every document with a published version, newest publish first: its edition published
 *  in the template, else — a pathway that has published none — its printed edition. */
export async function listPublished(d: Db): Promise<PublishedVersion[]> {
	const rows = await d
		.select()
		.from(schema.publishedVersions)
		.orderBy(desc(schema.publishedVersions.publishedAt))
	const inTemplate = rows.map(
		(r): PublishedVersion => ({
			documentId: r.documentId,
			slug: slugOf(r),
			kind: r.kind,
			title: r.title,
			subject: r.subject,
			audience: r.audience,
			versionId: r.versionId,
			version: r.versionNo,
			label: r.label,
			releaseNotes: r.releaseNotes,
			publishedAt: r.publishedAt,
			printed: null,
		}),
	)
	const published = new Set(inTemplate.map((v) => v.documentId))
	const printed = (await printedDocuments(d))
		.filter(({ document }) => !published.has(document.id))
		.map(({ document, source }) => printedVersion(document, source))
	if (printed.length === 0) return inTemplate
	return [...inTemplate, ...printed].sort(
		(a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0),
	)
}

/** The printed edition of the document a version is of, whether or not it is the version:
 *  what its list of versions shows as version 1. */
export async function printedRecordOf(
	d: Db,
	v: Pick<PublishedVersion, 'documentId' | 'kind' | 'printed'>,
): Promise<PrintedSource | null> {
	if (v.printed) return v.printed
	if (v.kind !== 'pathway') return null
	const own = (
		await d
			.select({ slug: schema.documents.slug })
			.from(schema.documents)
			.where(eq(schema.documents.id, v.documentId))
			.limit(1)
	)[0]
	return own ? printedSourceOf(d, own.slug) : null
}

// ---------------------------------------------------------------------------
// An unknown slug: the nearest published documents, as suggestions only
// ---------------------------------------------------------------------------

/** Words people use for a cancer or a group that the documents name differently. Each
 *  entry adds the documents' own words to a query that uses the common one. */
const COMMON_NAMES: [RegExp, string[]][] = [
	[/\bbowel\b/, ['colorectal']],
	[/\bcolon\b|\brectal\b|\brectum\b/, ['colorectal']],
	[/\bskin\b/, ['keratinocyte', 'melanoma']],
	[/\bbcc\b|\bscc\b|\bbasal\b|\bsquamous\b/, ['keratinocyte']],
	[/\bwomb\b|\buterine\b|\buterus\b/, ['endometrial']],
	[/\bbrain\b/, ['glioma']],
	[/\bliver\b/, ['hepatocellular']],
	[/\bbone\b|\bsoft tissue\b/, ['sarcoma']],
	[/\bblood\b/, ['leukaemia', 'lymphoma', 'myeloma']],
	[/\bleukemia\b/, ['leukaemia']],
	[/\bplasma\b/, ['myeloma']],
	[/\bmarrow\b/, ['myelodysplastic', 'myeloproliferative']],
	[/\bthroat\b|\bmouth\b|\boral\b|\blarynx\b/, ['head and neck']],
	[/\bcup\b|\bunknown\b/, ['unknown primary']],
	[/\bteen\w*\b|\byoung\b|\baya\b|\badolescen\w*\b/, ['adolescents and young adults']],
	[/\belderly\b|\baged\b|\bgeriatric\b|\bsenior\w*\b/, ['older people']],
	[/\bindigenous\b|\bfirst nations\b|\bkoori\b/, ['aboriginal and torres strait islander']],
	[/\bnet\b|\bnets\b|\bcarcinoid\b/, ['neuroendocrine']],
	[/\bhodgkin\w*\b|\bdlbcl\b/, ['lymphoma']],
	[/\bcml\b|\bcll\b|\baml\b|\ball\b/, ['leukaemia']],
]

const words = (s: string): string[] =>
	s
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter((w) => w.length > 1)

/** Levenshtein distance, for a word typed nearly right. */
function distance(a: string, b: string): number {
	const rows: number[] = Array.from({ length: b.length + 1 }, (_, i) => i)
	for (let i = 1; i <= a.length; i++) {
		let previous = rows[0] ?? 0
		rows[0] = i
		for (let j = 1; j <= b.length; j++) {
			const current = rows[j] ?? 0
			rows[j] = Math.min(
				current + 1,
				(rows[j - 1] ?? 0) + 1,
				previous + (a[i - 1] === b[j - 1] ? 0 : 1),
			)
			previous = current
		}
	}
	return rows[b.length] ?? 0
}

/** The published documents nearest to a slug or name someone asked for that names
 *  nothing: by the words they share with the document's slugs, title and subject, common
 *  names translated, spelling slips forgiven. Suggestions only, never a substitute. */
export async function nearestDocuments(
	d: Db,
	asked: string,
	limit = 3,
): Promise<PublishedVersion[]> {
	const lower = asked.toLowerCase()
	const query = new Set(words(asked))
	for (const [common, own] of COMMON_NAMES)
		if (common.test(lower)) for (const o of own) for (const w of words(o)) query.add(w)
	if (query.size === 0) return []
	const scored = (await listPublished(d)).map((v) => {
		const own = new Set([
			...words(v.slug),
			...words(v.title),
			...words(v.subject),
			...(v.kind === 'core' ? ['core', 'template'] : []),
		])
		let score = 0
		for (const q of query) {
			if (own.has(q)) score += 1
			else if ([...own].some((o) => o.length > 3 && q.length > 3 && distance(q, o) <= 1))
				score += 0.75
			else if ([...own].some((o) => o.length > 4 && (o.startsWith(q) || q.startsWith(o))))
				score += 0.5
		}
		return { v, score }
	})
	return scored
		.filter((s) => s.score > 0)
		.sort((a, b) => b.score - a.score || a.v.title.localeCompare(b.v.title))
		.slice(0, limit)
		.map((s) => s.v)
}

/** The "no such document" refusal, naming the nearest published documents when any come
 *  close. The same text on every door: REST's 404, MCP's tool error, capnweb's rejection. */
export async function noSuchDocument(d: Db, slug: string): Promise<NotFound> {
	const nearest = await nearestDocuments(d, slug)
	const hint =
		nearest.length > 0
			? ` Did you mean ${nearest.map((v) => `"${v.slug}" (${v.title})`).join(', ')}? list_documents gives every slug.`
			: ' list_documents gives every slug.'
	return new NotFound(`No document is published at "${slug}".${hint}`)
}

/** The document a slug names (partner slug first), with its published version — or, when
 *  a version number is given, that published-or-archived version. A pathway that has
 *  published no edition in the template is read in its printed edition (decision 198),
 *  which stays its version 1 once it has. */
export async function versionOf(
	d: Db,
	slug: string,
	versionNo?: number,
): Promise<PublishedVersion> {
	const document = (
		await d
			.select()
			.from(schema.documents)
			.where(or(eq(schema.documents.partnerSlug, slug), eq(schema.documents.slug, slug)))
			.orderBy(sql`case when ${schema.documents.partnerSlug} = ${slug} then 0 else 1 end`)
			.limit(1)
	)[0]
	if (!document) throw await noSuchDocument(d, slug)
	const version = (
		await d
			.select()
			.from(schema.versions)
			.where(
				and(
					eq(schema.versions.documentId, document.id),
					versionNo === undefined
						? eq(schema.versions.status, 'published')
						: and(
								eq(schema.versions.versionNo, versionNo),
								inArray(schema.versions.status, ['published', 'archived']),
							),
				),
			)
			.limit(1)
	)[0]
	if (!version) {
		const printed =
			document.kind === 'pathway' && (versionNo === undefined || versionNo === PRINTED_VERSION_NO)
				? await printedSourceOf(d, document.slug)
				: null
		if (printed) return printedVersion(document, printed)
		throw new NotFound(
			versionNo === undefined
				? `"${document.title}" has no published version.`
				: `"${document.title}" has no published version ${versionNo}.`,
		)
	}
	return {
		documentId: document.id,
		slug: slugOf(document),
		kind: document.kind,
		title: document.title,
		subject: document.subject,
		audience: document.audience,
		versionId: version.id,
		version: version.versionNo,
		label: version.label,
		releaseNotes: version.releaseNotes,
		publishedAt: version.publishedAt,
		printed: null,
	}
}

export type FrozenSection = typeof schema.versionSections.$inferSelect & {
	/** Set on a printed edition's section (decision 198): the part the print reads it in,
	 *  and its body rendered on request (nothing of a printed edition is stored rendered). */
	printed?: { part: Part; render: (form: 'html' | 'markdown') => string | null }
}

type Read = Pick<PublishedVersion, 'versionId' | 'printed' | 'kind' | 'subject'>

/** A version's sections in reading order: as it published them, or, for a printed edition,
 *  as the layout reader read them. */
export async function sectionsOfVersion(d: Db, v: Read): Promise<FrozenSection[]> {
	if (v.printed) return printedSections(d, v.printed)
	const rows = await sectionsOf(d, v.versionId)
	return v.kind === 'pathway' ? forPathwayReaders(d, v, rows) : rows
}

/**
 * The quick reference guide of a published version (Q-4; decision 168): the document's QRG
 * part, an authored part of the pathway read from its guide's own Word file, in reading order.
 * The part's own heading is the CMS's grouping, not the guide's: its sections stand at the
 * guide's top. A printed edition's guide is its "Summary" chapter. `all`: every section, for
 * numbering citations as the whole document does.
 */
export async function guideOf(
	d: Db,
	v: Read,
): Promise<{ sections: FrozenSection[]; all: FrozenSection[] }> {
	const all = await sectionsOfVersion(d, v)
	return { sections: sectionsInPart(all, 'guide'), all }
}

/** The document's own sections, in reading order: every section but its quick reference
 *  guide's part, which is read on its own (Q-4), as the Word export writes it to its own file. */
export async function documentSectionsOf(d: Db, v: Read): Promise<FrozenSection[]> {
	return sectionsInPart(await sectionsOfVersion(d, v), undefined)
}

/** A guide section's address as guides are read together (Q-4): below the guide's own title
 *  and with each step by its number, so a cancer guide's and a population guide's sections
 *  of one step and title meet ("quick-reference-guide/steps-of-the-optimal-care-pathway/
 *  step-2/timeframes"), whatever each guide titles itself or its steps. */
export const commonGuideAddress = (address: string): string =>
	address
		.replace(/^quick-reference-guide\/[^/]+/, QRG_PART.address)
		.replace(/(^|\/)step-(\d+)-[^/]*/g, '$1step-$2')

/** A guide can have several top-level sections (cover, edition, then the
 * guide proper). Only remove the title prefix of the section containing the steps.
 * Otherwise every front heading gets the same address and becomes its own parent. */
export function alignedGuide(all: FrozenSection[]): FrozenSection[] {
	const sections = sectionsInPart(all, 'guide')
	const roots = sections.filter((s) => s.parentAddress === QRG_PART.address)
	const firstStep = sections.find((s) => guideStepOf(s.address) !== null)
	const main = roots.find((s) => firstStep?.address.startsWith(`${s.address}/`)) ?? roots.at(-1)
	const addresses = new Map<string, string>()
	for (const s of sections) {
		const address =
			s === main || (main && s.address.startsWith(`${main.address}/`))
				? commonGuideAddress(s.address)
				: s === roots[0] && !s.printedNumber && s.address !== `${QRG_PART.address}/x-edition`
					? `${QRG_PART.address}/cover`
					: s.address
		addresses.set(s.address, address)
	}
	return sections.map((s) => ({
		...s,
		address: addresses.get(s.address) ?? s.address,
		parentAddress: s.parentAddress ? (addresses.get(s.parentAddress) ?? null) : null,
	}))
}

/** The step of the pathway a guide section belongs to, by its address: the guide's step
 *  headings are Word's "Step N" numbering, which their addresses carry (`step-N-…`); a
 *  printed guide's are keyed by the step alone (`summary/step-N`). */
export function guideStepOf(address: string): number | null {
	const step = /(?:^|\/)step-(\d+)(?:-|\/|$)/.exec(address)
	return step ? Number(step[1]) : null
}

/**
 * A section of a version by what a caller names it with (A-1): its address; its stable key,
 * which outlives every number and title; or an address it had in an earlier edition of the
 * document, found through the key it carried there. Undefined when none of these finds it.
 */
export async function sectionNamed(
	d: Db,
	version: { documentId: string },
	sections: readonly FrozenSection[],
	name: string,
): Promise<FrozenSection | undefined> {
	const byAddress = sections.find((s) => s.address === name)
	if (byAddress) return byAddress
	const byKey = sections.find((s) => s.key !== null && s.key === name)
	if (byKey) return byKey
	const earlier = await d
		.select({ key: schema.versionSections.key })
		.from(schema.versionSections)
		.innerJoin(schema.versions, eq(schema.versions.id, schema.versionSections.versionId))
		.where(
			and(
				eq(schema.versions.documentId, version.documentId),
				eq(schema.versionSections.address, name),
			),
		)
	const keys = new Set(earlier.flatMap((r) => (r.key ? [r.key] : [])))
	return sections.find((s) => s.key !== null && keys.has(s.key))
}

/**
 * What a kind's core document changed, section by section, when it moved to a template
 * revision (A-4): its first edition published under the revision against its last edition
 * under the one before, by the sections' stable keys. `revision` omitted: the newest the core
 * has published under.
 */
export async function revisionChanges(
	d: Db,
	kind: 'cancer' | 'population' | 'principles',
	revision: string | undefined,
): Promise<{
	from: string | null
	to: string | null
	changes: {
		key: string | null
		address: string
		was: string | null
		title: string | null
		change: 'new' | 'removed' | 'renumbered' | 'retitled' | 'reworded'
	}[]
}> {
	const core = (
		await d
			.select({ id: schema.documents.id })
			.from(schema.documents)
			.where(and(eq(schema.documents.kind, 'core'), eq(schema.documents.audience, kind)))
			.limit(1)
	)[0]
	if (!core) return { from: null, to: null, changes: [] }
	const editions = (
		await d
			.select({
				id: schema.versions.id,
				versionNo: schema.versions.versionNo,
				templateId: schema.versions.templateId,
			})
			.from(schema.versions)
			.where(
				and(
					eq(schema.versions.documentId, core.id),
					inArray(schema.versions.status, ['published', 'archived']),
				),
			)
	).sort((a, b) => a.versionNo - b.versionNo)
	const to = revision ?? editions.at(-1)?.templateId ?? null
	const first = editions.find((e) => e.templateId === to)
	const before = first
		? editions.filter((e) => e.versionNo < first.versionNo && e.templateId !== to).at(-1)
		: undefined
	if (!first || !before) return { from: before?.templateId ?? null, to, changes: [] }
	const [was, now] = await Promise.all([sectionsOf(d, before.id), sectionsOf(d, first.id)])
	const wasByKey = new Map(was.flatMap((s) => (s.key ? [[s.key, s] as const] : [])))
	const nowKeys = new Set(now.flatMap((s) => (s.key ? [s.key] : [])))
	const changes: Awaited<ReturnType<typeof revisionChanges>>['changes'] = []
	for (const s of now) {
		const old = s.key ? wasByKey.get(s.key) : undefined
		const change = !old
			? 'new'
			: old.address !== s.address
				? 'renumbered'
				: (old.title ?? '') !== (s.title ?? '')
					? 'retitled'
					: old.bodyHash !== s.bodyHash
						? 'reworded'
						: null
		if (change)
			changes.push({
				key: s.key,
				address: s.address,
				was: old?.address ?? null,
				title: s.title,
				change,
			})
	}
	for (const s of was)
		if (s.key && !nowKeys.has(s.key))
			changes.push({
				key: s.key,
				address: s.address,
				was: s.address,
				title: s.title,
				change: 'removed',
			})
	return { from: before.templateId, to, changes }
}

/** The version's sections in reading order, hidden ones left out. */
export async function sectionsOf(d: Db, versionId: string): Promise<FrozenSection[]> {
	const rows = await d
		.select()
		.from(schema.versionSections)
		.where(
			and(
				eq(schema.versionSections.versionId, versionId),
				eq(schema.versionSections.hidden, false),
			),
		)
	return outlineOrder(rows)
}

/** Depth-first reading order over frozen sections, which carry their parent's address. */
function outlineOrder(rows: FrozenSection[]): FrozenSection[] {
	const byParent = new Map<string | null, FrozenSection[]>()
	for (const row of rows) {
		const list = byParent.get(row.parentAddress) ?? []
		list.push(row)
		byParent.set(row.parentAddress, list)
	}
	const out: FrozenSection[] = []
	const walk = (parent: string | null) => {
		for (const row of (byParent.get(parent) ?? []).sort((a, b) => a.orderIndex - b.orderIndex)) {
			out.push(row)
			walk(row.address)
		}
	}
	walk(null)
	// A section whose parent is hidden would be orphaned; append any not reached, in order.
	if (out.length < rows.length) {
		const seen = new Set(out.map((r) => r.sectionId))
		for (const row of rows.sort((a, b) => a.orderIndex - b.orderIndex))
			if (!seen.has(row.sectionId)) out.push(row)
	}
	return out
}

export interface NumberedReference {
	number: number
	id: string
	citation: string
	url: string | null
	/** Its words as Word sets them, for a reference read from Word (V-8). */
	content: JsonNode[] | null
	/** Its endnote's Word paragraphs, by id (181). */
	source: string | null
	/** The reference as an author–date citation names it ("Hayes et al. 2019a", V-8); null
	 *  where it is cited by number only. */
	label: string | null
}

/** The references the sections cite, numbered in first-cited order (decision 15, 118): each
 *  heading's own markers before its body's (`citedBody`). */
export async function referencesFor(
	d: Db,
	sections: Pick<FrozenSection, 'titleCitations' | 'bodyJson'>[],
): Promise<NumberedReference[]> {
	const numbers = citationNumbers(
		sections.map((s) => citedBody(s.titleCitations, s.bodyJson ?? null)),
	)
	const ids = Object.keys(numbers)
	if (ids.length === 0) return []
	const rows = await inGroups(ids, (group) =>
		d.select().from(schema.references).where(inArray(schema.references.id, group)),
	)
	return numberedReferences(numbers, rows)
}

/** The references `numbers` cites, in the order it numbers them, from their rows. Pure: the
 *  round trip lists a seed's references as the route lists the database's. */
export function numberedReferences(
	numbers: Readonly<Record<string, number>>,
	rows: readonly Pick<
		typeof schema.references.$inferSelect,
		'id' | 'citation' | 'url' | 'citationJson' | 'source' | 'author' | 'year' | 'suffix'
	>[],
): NumberedReference[] {
	const byId = new Map(rows.map((r) => [r.id, r]))
	return Object.keys(numbers)
		.map((id) => ({ id, number: numbers[id] ?? 0, row: byId.get(id) }))
		.sort((a, b) => a.number - b.number)
		.map(({ id, number, row }) => ({
			number,
			id,
			citation: row?.citation ?? '(reference missing)',
			url: row?.url ?? null,
			content: row?.citationJson ?? null,
			source: row?.source ?? null,
			label: row ? authorDateLabel(row) : null,
		}))
}

// ---------------------------------------------------------------------------
// Parts of a document: front matter, the seven steps, back matter
// ---------------------------------------------------------------------------

export const PARTS = ['front', '1', '2', '3', '4', '5', '6', '7', 'back', 'guide'] as const
export type Part = (typeof PARTS)[number]

/** Which part each section of a version belongs to, by reading order: everything before
 *  the first step is front matter, a step's sections are the step's (their addresses open
 *  with its number), everything after the last step is back matter; the quick reference
 *  guide's part is the guide (Q-4), its part's own heading aside. */
export function partsOf(sections: readonly FrozenSection[]): Map<string, Part> {
	const out = new Map<string, Part>()
	let seenStep = false
	for (const s of sections) {
		// A printed section's part is read off the print.
		if (s.printed) {
			out.set(s.sectionId, s.printed.part)
			continue
		}
		if (inQrgPart(s.address)) {
			if (s.address !== QRG_PART.address) out.set(s.sectionId, 'guide')
			continue
		}
		const n = stepNumberOfAddress(s.address)
		const step = n === null ? undefined : PARTS.find((p) => p === String(n))
		if (step) seenStep = true
		out.set(s.sectionId, step ?? (seenStep ? 'back' : 'front'))
	}
	return out
}

/** The sections of one part, in reading order; with no part asked for, the document's own:
 *  every section but its guide's, which is read on its own (Q-4). */
export function sectionsInPart(
	sections: readonly FrozenSection[],
	part: Part | undefined,
): FrozenSection[] {
	if (part === undefined)
		return sections.filter((s) => (s.printed ? s.printed.part !== 'guide' : !inQrgPart(s.address)))
	const parts = partsOf(sections)
	return sections.filter((s) => parts.get(s.sectionId) === part)
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export interface SearchHit {
	slug: string
	address: string
	title: string
	documentTitle: string
	/** The words around the match, the matched words marked **like this**. */
	snippet: string
	url: string
}

/** The reader's words as an FTS5 query: each word quoted (the syntax is ours, not
 *  theirs), joined so that every word must appear, or any word when `any`. */
function matchQuery(query: string, any: boolean): string | null {
	const terms = query
		.split(/\s+/)
		.map((w) => w.replace(/["*^():]/g, '').trim())
		.filter((w) => w.length > 0)
		.slice(0, 12)
	return terms.length === 0 ? null : terms.map((w) => `"${w}"`).join(any ? ' OR ' : ' ')
}

interface SearchRow {
	document_id: string
	slug: string
	partner_slug: string | null
	document_title: string
	address: string
	title: string | null
	printed_number: string | null
	snip: string
}

/**
 * Published sections that match the query, ranked (bm25, the title weighted over the
 * body; the stemmer finds "screening" for "screen"), current editions only: a row of the
 * index is a section of a published version, or of the printed edition of a pathway that
 * has published none (decision 198; its rows leave the index when it does). Every word
 * must appear; when nothing has them all, any of them. So that one long pathway does not
 * fill the list, at most three hits per document come before any document's fourth.
 */
export async function searchPublished(
	ctx: ApiContext,
	query: string,
	limit: number,
): Promise<SearchHit[]> {
	const run = async (match: string): Promise<SearchRow[]> =>
		ctx.d.all<SearchRow>(
			sql`SELECT published_search.document_id, documents.slug, documents.partner_slug, documents.title AS document_title, coalesce(version_sections.address, legacy_sections.key) AS address, coalesce(version_sections.title, legacy_sections.heading) AS title, version_sections.printed_number, snippet(published_search, 4, '**', '**', '…', 24) AS snip FROM published_search JOIN documents ON documents.id = published_search.document_id LEFT JOIN published_versions ON published_versions.version_id = published_search.version_id LEFT JOIN version_sections ON version_sections.version_id = published_versions.version_id AND version_sections.section_id = published_search.section_id LEFT JOIN legacy_sections ON published_search.version_id LIKE 'printed:%' AND legacy_sections.id = published_search.section_id WHERE published_search MATCH ${match} AND (version_sections.section_id IS NOT NULL OR legacy_sections.key IS NOT NULL) ORDER BY bm25(published_search, 0, 0, 0, 3.0, 1.0) LIMIT ${limit * 4}`,
		)
	const all = matchQuery(query, false)
	if (!all) return []
	let rows = await run(all)
	if (rows.length === 0) {
		const any = matchQuery(query, true)
		if (any && any !== all) rows = await run(any)
	}
	// Three per document first, in rank order; then the rest, in rank order.
	const perDocument = new Map<string, number>()
	const first: SearchRow[] = []
	const rest: SearchRow[] = []
	for (const r of rows) {
		const n = perDocument.get(r.document_id) ?? 0
		perDocument.set(r.document_id, n + 1)
		if (n < 3) first.push(r)
		else rest.push(r)
	}
	return [...first, ...rest].slice(0, limit).map((r) => {
		const slug = r.partner_slug ?? r.slug
		return {
			slug,
			address: r.address,
			title: [r.printed_number, r.title].filter(Boolean).join(' ') || r.address,
			documentTitle: r.document_title,
			snippet: r.snip.replace(/\s+/g, ' ').trim(),
			url: sectionUrl(ctx.origin, slug, r.address),
		}
	})
}

/** A section's plain text, for fetch results. */
export const sectionText = (section: FrozenSection): string =>
	section.markdown ??
	section.printed?.render('markdown') ??
	(section.bodyJson ? inlineText(section.bodyJson) : '')
