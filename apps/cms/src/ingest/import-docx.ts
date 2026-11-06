/**
 * A pathway redraft written in Word, imported as the pathway's draft (I-1, I-2; decisions
 * 165, 175, 161, 182, 183). The redraft is Cancer Australia's template with the pathway's
 * work in it, and it keeps the template's Word paragraph ids. So:
 *
 *   - IDENTITY BY PROVENANCE (175). The redraft is read and mapped exactly as a template is,
 *     with the template's corrections (leftovers.ts) and its own (corrections.ts), its
 *     blocks minted in a namespace of their own; then every block whose Word source is a
 *     core block's source (a container: the Word id it begins with) takes that core block's
 *     id. Whatever kept no template id is the pathway's own. Nothing is matched by position
 *     or by its words.
 *   - SECTIONS. A redraft section is core's section with the same heading paragraph, or the
 *     one its corrections name. Each becomes core's section with the pathway's layers over it
 *     (`layersFromFull`): the same words (the subject filled) are references, changed words
 *     a fill where the template hands the section to the pathway (186) or holds a slot, else
 *     a copy; new blocks inserts, core blocks the redraft dropped omissions. A
 *     template section the redraft dropped is hidden, flagged to confirm; a section the
 *     redraft added is the pathway's own.
 *   - REFERENCES. A redraft endnote whose citation is core's word for word is core's
 *     reference; any other is the pathway's.
 *   - COMMENTS. Each Word comment becomes a thread on the block its range starts in, with
 *     its author, date, the words it covers, and its audience from the document's own
 *     legend (182). An uncoloured comment whose words match a reference of the pathway's
 *     published edition cites that reference where it is anchored, when that block is the
 *     pathway's own (183); nothing else becomes a reference.
 *
 * Colour in the document is only ever a hint (165): what changed is read from the ids and
 * the words. Pure: the seed writes what this returns.
 */

import { walkNodes } from '#/content/derived.ts'
import { hasLayers, layersFromFull, overlay } from '#/content/layers.ts'
import { contentSchema, type JsonNode, parseBody } from '#/content/schema.ts'
import type * as schema from '#/db/schema.ts'
import type { LegacyImport, SectionInsert } from '#/legacy/map-legacy.ts'
import type { HyperlinkTargets } from '#/template/extract/hyperlinks.ts'
import {
	instructionColours,
	type MappedTemplate,
	mapTemplate,
} from '#/template/extract/map-to-content.ts'
import type { Block as ExtractedBlock, ExtractedDocument } from '#/template/extract/model.ts'
import type { SectionRow as CoreSectionRow } from '#/template/rows.ts'
import {
	guideTemplate,
	inQrgPart,
	mediaUrl,
	QRG_PART,
	type TemplateInfo,
} from '#/template/templates.ts'
import { redraftCorrections } from './corrections.ts'
import type { DocxComment } from './docx-comments.ts'
import { type Audience, audiencesOf, LEGENDS, legendComment } from './legends.ts'

export type CommentInsert = typeof schema.comments.$inferInsert
export type ReferenceInsert = typeof schema.references.$inferInsert

export interface DocxImportInput {
	/** The pathway's slug ('colorectal-cancer'): its legend is chosen by it. */
	slug: string
	subject: string
	redraft: ExtractedDocument
	/** The redraft's embedded media, and its template's, by path ("word/media/image4.svg"):
	 *  what tells a picture the template's own file from one of the redraft's (I-3). */
	media: ReadonlyMap<string, Uint8Array>
	templateMedia: ReadonlyMap<string, Uint8Array>
	comments: DocxComment[]
	template: TemplateInfo
	/** The template's core document, as seeded (its ids are the database's). */
	core: MappedTemplate
	/** The pathway's migration from its published edition: its document, its printed
	 *  edition and its scaffold, which the redraft replaces as the draft. */
	draft: LegacyImport
	id: (kind: string, key: string) => string
	hyperlinks?: HyperlinkTargets
	/** The template's own model, as the core was mapped from: which of the redraft's
	 *  paragraphs are still the template's words, and which its drafters' (decision 187). For
	 *  the guide's file, the guide template's. */
	templateModel: ExtractedDocument
	/** Which of the pathway's two Word files this is (decision 187, Q-3): the document's, or
	 *  its quick reference guide's, written on the guide template and imported into the QRG
	 *  part as the document's file is into the rest. The other file's sections stand as the
	 *  draft has them. */
	file?: 'document' | 'guide'
}

export interface DocxImportReport {
	sections: {
		layered: number
		asCore: number
		hidden: number
		added: number
		/** Sections whose layers do not open or read as a valid body: none, or the import
		 *  is not finished. */
		invalid?: string[]
	}
	blocks: { coreIds: number; pathwayOwn: number }
	references: { core: number; pathway: number }
	comments: {
		total: number
		replies: number
		resolved: number
		byAudience: Record<Audience | 'none', number>
		anchoredToBlock: number
		anchoredToSection: number
	}
	commentReferences: {
		/** Uncoloured comments whose words are a published reference's. */
		matched: number
		/** Uncoloured comments decided in corrections.ts, notes among them. */
		listed: number
		notes: number
		/** References the comments give that the published edition does not have. */
		added: number
		/** Citations placed, and those placed in a block whose other words are core's. */
		cited: number
		citedOnCoreText: number
		/** Author-date citations typed in the text that the comments' citations replaced. */
		markers: number
		/** How each name in them found its reference: its own comment, the same name commented
		 *  elsewhere, the correction list. */
		names: { byComment: number; bySameName: number; byCorrection: number }
		/** Comments not placed: the block's words before the range end are not the Word
		 *  paragraph's. */
		atBlockEnd: string[]
		/** Reference comments anchored in a paragraph that became no block. */
		unplaced: string[]
	}
	/** Lettered lists that were a table's references (V-4): their items as references, the
	 *  raised letters as citations. */
	lettered: { lists: number; references: number; citations: number; unconverted: string[] }
	/** Pictures (I-3): core's by provenance, the template's own files by their bytes, and the
	 *  redraft's own replaced by what stands for them. */
	figures: { core: number; template: number; replaced: number }
}

export type BlockReviewInsert = typeof schema.blockReviews.$inferInsert
export type SlotDecisionInsert = typeof schema.slotDecisions.$inferInsert

export interface DocxImport {
	sections: SectionInsert[]
	references: ReferenceInsert[]
	comments: CommentInsert[]
	/** Review states the redraft's comments ask for (V-1). */
	reviews: BlockReviewInsert[]
	/** Slots its drafters left for the next review (V-2). */
	deferred: SlotDecisionInsert[]
	origins: LegacyImport['origins']
	report: DocxImportReport
	/** Each imported section's whole body as the redraft has it, by section id, before it
	 *  is layered over core: what its reading must hold, word for word. */
	full: Map<string, JsonNode>
}

const idOf = (node: JsonNode): string | null =>
	typeof node.attrs?.blockId === 'string' ? node.attrs.blockId : null
const sourceOf = (node: JsonNode): string | null =>
	typeof node.attrs?.source === 'string' ? node.attrs.source : null

/** A reference's words, compared as written: whitespace and quotation marks aside. */
const citationKey = (text: string): string =>
	text
		.replace(/^\s*Reference:\s*/i, '')
		.replace(/[‘’]/g, "'")
		.replace(/[“”]/g, '"')
		.replace(/\s+/g, ' ')
		.trim()

/** Inline content with the characters `from`–`to` of its text replaced by `nodes` (the text
 *  nodes either side split there, their marks kept on what remains). */
function replacedRange(
	content: readonly JsonNode[],
	from: number,
	to: number,
	nodes: readonly JsonNode[],
): JsonNode[] {
	const out: JsonNode[] = []
	let seen = 0
	let inserted = false
	const insert = () => {
		if (!inserted) out.push(...nodes)
		inserted = true
	}
	for (const n of content) {
		if (n.type !== 'text') {
			// Anything not text inside the replaced words goes with them.
			if (seen >= from && seen < to && !(seen === from && !inserted)) continue
			if (seen >= to) insert()
			out.push(n)
			continue
		}
		const text = n.text ?? ''
		const start = seen
		const end = seen + text.length
		seen = end
		if (end <= from) {
			out.push(n)
			continue
		}
		if (start >= to) {
			insert()
			out.push(n)
			continue
		}
		if (start < from) out.push({ ...n, text: text.slice(0, from - start) })
		insert()
		if (end > to) out.push({ ...n, text: text.slice(to - start) })
	}
	insert()
	return out
}

/** A node with every citation's reference renamed. */
function renamedCitations(node: JsonNode, rename: ReadonlyMap<string, string>): JsonNode {
	const ref = node.type === 'citation' ? node.attrs?.referenceId : undefined
	const renamed =
		typeof ref === 'string' && rename.has(ref)
			? { ...node, attrs: { ...node.attrs, referenceId: rename.get(ref) ?? ref } }
			: node
	return node.content
		? { ...renamed, content: node.content.map((c) => renamedCitations(c, rename)) }
		: renamed
}

/**
 * A node whose tables' rows carry their own Word ids: a table's provenance lists its rows'
 * Word ids in row order (175), so where the counts agree, each row is the Word row its place
 * names. A row that already says where it came from keeps it.
 */
function rowSourced(node: JsonNode): JsonNode {
	const content = node.content?.map(rowSourced)
	if (node.type !== 'table' || !content) return content ? { ...node, content } : node
	const rowIds = (sourceOf(node) ?? '').split(' ').filter(Boolean)
	const rows = content.filter((c) => c.type === 'tableRow')
	if (rowIds.length !== rows.length) return { ...node, content }
	let at = 0
	return {
		...node,
		content: content.map((c) => {
			if (c.type !== 'tableRow') return c
			const rowId = rowIds[at++]
			return sourceOf(c) || !rowId ? c : { ...c, attrs: { ...c.attrs, source: rowId } }
		}),
	}
}

interface CoreBlock {
	id: string
	type: string
	node: JsonNode
}

/** The Word id a block begins with: a container that gained or lost rows still begins with
 *  the same one. */
const firstOf = (source: string | null): string | null => source?.split(' ')[0] ?? null

/** The Word id a container begins with: its own source's first, or, for a container Word
 *  gives no paragraph of its own (a list, an item), the first id its first child begins
 *  with. Keyed with the container's type, so a list and the box it opens are told apart. */
function leadKey(node: JsonNode): string | null {
	if (!node.content || contentSchema.nodes[node.type]?.isTextblock) return null
	const lead = (n: JsonNode): string | null => {
		const own = firstOf(sourceOf(n))
		if (own) return own
		const first = n.content?.[0]
		return first && first.type !== 'text' ? lead(first) : null
	}
	const id = lead(node)
	return id ? `first:${node.type}:${id}` : null
}

/** A node whose blocks take core's ids where their Word source is a core block's (for a
 *  container, the Word id it begins with: decision 175, never its position). A row that
 *  takes a core row's id gives its cells that row's cells' ids, in order: a row's cells are
 *  fixed structure, and Word gives them no ids of their own. */
function reidentified(
	node: JsonNode,
	coreBySource: ReadonlyMap<string, CoreBlock>,
	used: Set<string>,
): JsonNode {
	const source = sourceOf(node)
	const key = leadKey(node)
	// The core block of its own kind, by its Word id or the Word id it begins with: a one-row
	// table and its row share their Word id (a table's provenance is its rows'), so the id
	// alone can name the table when the row is looked for.
	const core = [
		source ? coreBySource.get(source) : undefined,
		key ? coreBySource.get(key) : undefined,
	].find((c) => c?.type === node.type)
	const take = core && !used.has(core.id)
	if (take) used.add(core.id)
	const out = take ? { ...node, attrs: { ...node.attrs, blockId: core.id } } : node
	if (!node.content) return out
	const coreCells = take && node.type === 'tableRow' ? (core.node.content ?? []) : null
	const content = node.content.map((child, i) => {
		const coreCell = coreCells && coreCells.length === node.content?.length ? coreCells[i] : null
		const cellId = coreCell ? idOf(coreCell) : null
		let placed = child
		if (cellId && coreCell?.type === child.type && !used.has(cellId) && !sourceOf(child)) {
			used.add(cellId)
			placed = { ...child, attrs: { ...child.attrs, blockId: cellId } }
		}
		// A timeframe has one care point, its first child (the schema's `carePoint block+`):
		// the care point of a timeframe that is core's by provenance stands in core's care
		// point's place, whatever paragraph Word wrote it in ("Timeframe for surgery" in the
		// "Timeframe for [treatment modality]" slot).
		const coreCarePoint =
			take && node.type === 'timeframe' && i === 0 ? core.node.content?.[0] : undefined
		const carePointId = coreCarePoint?.type === 'carePoint' ? idOf(coreCarePoint) : null
		if (
			carePointId &&
			child.type === 'carePoint' &&
			!used.has(carePointId) &&
			coreBySource.get(sourceOf(child) ?? '')?.id !== carePointId
		) {
			const own = coreBySource.get(sourceOf(child) ?? '')
			if (own?.type !== 'carePoint') {
				used.add(carePointId)
				placed = { ...placed, attrs: { ...placed.attrs, blockId: carePointId } }
			}
		}
		return reidentified(placed, coreBySource, used)
	})
	return { ...out, content }
}

const slugify = (text: string): string =>
	text
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '')
		.slice(0, 60) || 'section'

export function importDocx(input: DocxImportInput): DocxImport {
	const { slug, subject, draft, core, id } = input
	const file = input.file ?? 'document'
	// A guide's file is written on the guide template and read as the QRG part (Q-1, Q-3).
	const guide = file === 'guide' ? guideTemplate(input.template) : null
	if (file === 'guide' && !guide)
		throw new Error(`${input.template.key} issues no quick reference guide to import into (Q-1)`)
	const fileTemplate = guide ?? input.template
	const partRoot = core.sections.find((s) => s.address === QRG_PART.address)
	if (guide && !partRoot) throw new Error(`${input.template.key}'s core holds no QRG part (Q-1)`)
	// A file's comments are read by its own legend (182); a file with none needs none.
	const legend = LEGENDS[slug]
	if (!legend && input.comments.length > 0)
		throw new Error(`no legend recorded for ${slug} (decision 182)`)
	const legendId =
		legend && input.comments.length > 0 ? legendComment(input.comments, legend).id : null
	// Each file's own: its Word ids, comment ids and corrections are that file's.
	const scope = file === 'guide' ? `${slug}:guide` : slug

	// ---- the redraft, mapped as a template is, in a namespace of its own ------------------
	const importId = (kind: string, key: string) =>
		kind === 'key' ? id(kind, key) : id(kind, `import:${slug}:${key}`)
	const mapped = mapTemplate({
		model: input.redraft,
		template: fileTemplate,
		orgId: draft.document.orgId,
		id: importId,
		// Its instructions are its template's, in its template's colour (176 addendum): the
		// guide's are the guide template's.
		instruction: guide ? [...instructionColours(input.templateModel)] : core.instruction,
		...(input.hyperlinks ? { hyperlinks: input.hyperlinks } : {}),
		// Its drafters' words kept as they typed them (decision 187).
		templateModel: input.templateModel,
		// A guide's sections stand under the QRG part, as the core's do (mapCoreDocument).
		...(guide && partRoot ? { part: { ...QRG_PART, orderIndex: partRoot.orderIndex } } : {}),
	})

	// ---- the template's own file --------------------------------------------------------
	// The redraft is its template's Word file revised: its Word ids are that file's, so they
	// are looked up among the core sections read from that file and the references they cite.
	// The document's file is never looked up in the QRG part, read from the guide's own file,
	// which reuses some of the same ids (`inQrgPart`), nor the guide's file outside it. Keyed
	// across both, the guide's section of a shared id stood for the template's, and the
	// redraft's own section was hidden as dropped.
	const inFile = (address: string) => (file === 'guide') === inQrgPart(address)
	const fileSections = core.sections.filter((s) => inFile(s.address))
	const fileRefs = new Set<string>()
	for (const s of fileSections) {
		for (const ref of s.titleCitations) fileRefs.add(ref)
		walkNodes(s.bodyJson, (n) => {
			if (n.type === 'citation' && typeof n.attrs?.referenceId === 'string')
				fileRefs.add(n.attrs.referenceId)
		})
	}

	// ---- references: core's by provenance ------------------------------------------------
	// A redraft endnote is core's reference where its Word paragraph is the template's endnote
	// (181, 175) and its words are unchanged. Never by its words alone: the template writes an
	// endnote for every citation, its words repeated (the Principles' Sayani A. twice, Hart NH
	// five times), and each is a reference of its own, numbered as Word numbers it. An endnote
	// Word made afresh (a sentence retyped, its citation with it) is the pathway's.
	const coreRefBySource = new Map(
		core.references.flatMap((r) =>
			r.source && fileRefs.has(r.id) ? [[r.source, r] as const] : [],
		),
	)
	const rename = new Map<string, string>()
	const pathwayRefs: ReferenceInsert[] = []
	for (const r of mapped.references) {
		const own = r.source ? coreRefBySource.get(r.source) : undefined
		if (own && citationKey(own.citation) === citationKey(r.citation)) rename.set(r.id, own.id)
		else pathwayRefs.push({ ...r, documentId: draft.document.id })
	}

	// ---- identity by provenance ---------------------------------------------------------
	const coreBySource = new Map<string, CoreBlock>()
	const coreById = new Map<string, JsonNode>()
	for (const s of fileSections)
		walkNodes(rowSourced(s.bodyJson), (n) => {
			const source = sourceOf(n)
			const blockId = idOf(n)
			if (blockId) coreById.set(blockId, n)
			if (!blockId) return
			const block = { id: blockId, type: n.type, node: n }
			if (source && !coreBySource.has(source)) coreBySource.set(source, block)
			// A container is also found by the Word id it begins with.
			const key = leadKey(n)
			if (key && !coreBySource.has(key)) coreBySource.set(key, block)
		})
	// ---- sections: the redraft's matched to core's --------------------------------------
	const coreBySectionSource = new Map(
		fileSections.flatMap((s) => (s.source ? [[s.source, s] as const] : [])),
	)
	// By the heading's Word id only, or by the redraft's corrections where it replaced the
	// heading paragraph; never by a name or a number.
	const corrections = redraftCorrections(scope)
	const matchOf = new Map<string, CoreSectionRow>()
	for (const r of mapped.sections) {
		const heading = r.source ? (corrections.sections[r.source]?.core ?? r.source) : null
		// The QRG part's own section has no Word heading: the CMS makes it, the same in the
		// core and in a guide's file (mapTemplate's `part`), to hold the guide's sections.
		const m =
			guide && partRoot && r.address === QRG_PART.address && !r.source
				? partRoot
				: heading
					? coreBySectionSource.get(heading)
					: undefined
		if (m && ![...matchOf.values()].includes(m)) matchOf.set(r.id, m)
	}
	for (const [redraftHeading, { core: coreHeading }] of Object.entries(corrections.sections))
		if (![...matchOf.values()].some((m) => m.source === coreHeading))
			throw new Error(
				`corrections.ts: ${redraftHeading} should stand for core's section ${coreHeading}, which it does not join; read the file again`,
			)
	const redraftOf = new Map([...matchOf].map(([redraftId, c]) => [c.id, redraftId]))

	// ---- identity: by provenance only (175) ---------------------------------------------
	// A block is core's when its Word source is a core block's; whatever kept no template
	// paragraph id is the pathway's own, where Word has it. Nothing is matched by position.
	const used = new Set<string>()
	const bodies = new Map<string, JsonNode>()
	let coreIds = 0
	let pathwayOwn = 0
	const coreIdSet = new Set(coreById.keys())
	// A section with nothing in it holds the CMS's empty paragraph, made from nothing (175): no
	// Word paragraph to know it by, and the same on both sides. It is core's.
	const empty = (b: JsonNode | null | undefined): boolean => {
		const only = b?.content?.length === 1 ? b.content[0] : undefined
		return only?.type === 'paragraph' && !only.content?.length && !sourceOf(only)
	}
	for (const s of mapped.sections) {
		const matched = matchOf.get(s.id)
		const own = reidentified(rowSourced(renamedCitations(s.bodyJson, rename)), coreBySource, used)
		const body = matched && empty(own) && empty(matched.bodyJson) ? matched.bodyJson : own
		walkNodes(body, (n) => {
			const blockId = idOf(n)
			if (!blockId) return
			if (coreIdSet.has(blockId)) coreIds++
			else pathwayOwn++
		})
		bodies.set(s.id, body)
	}

	// ---- comments: anchors, audiences, references matched ------------------------------
	// Where a Word paragraph landed: the block holding it and the redraft section it is in.
	// The innermost block: a box names every paragraph inside it, the paragraph only itself.
	const landing = new Map<string, { redraftSection: string; blockId: string }>()
	for (const [sectionId, body] of bodies)
		walkNodes(body, (n) => {
			const source = sourceOf(n)
			const blockId = idOf(n)
			if (!source || !blockId) return
			for (const paraId of source.split(' '))
				landing.set(paraId, { redraftSection: sectionId, blockId })
		})
	// A paragraph that became no block (a prompt, a heading): the section it was read in.
	const paragraphSection = new Map<string, string>()
	const placedByHeading = new Map(
		mapped.sections.flatMap((s) => (s.source ? [[s.source, s.id] as const] : [])),
	)
	{
		const walkSections = (list: ExtractedDocument['sections']) => {
			for (const s of list) {
				const sectionId = s.paraId ? placedByHeading.get(s.paraId) : undefined
				if (sectionId) {
					if (s.paraId) paragraphSection.set(s.paraId, sectionId)
					const visit = (blocks: typeof s.blocks) => {
						for (const b of blocks) {
							if (b.kind === 'paragraph' && b.paraId) paragraphSection.set(b.paraId, sectionId)
							else if (b.kind === 'list') for (const item of b.items) visit(item.blocks)
							else if (b.kind === 'table')
								for (const row of b.rows) for (const cell of row.cells) visit(cell.blocks)
						}
					}
					visit(s.blocks)
				}
				walkSections(s.children)
			}
		}
		walkSections(input.redraft.sections)
	}

	// ---- references in comments (183 as amended) ----------------------------------------
	// The legends: "References in comments: references for added / changed text". An
	// uncoloured comment is a published reference where its words are one's (exactly, or the
	// same letters and digits in order: the comments were copied from the PDF, its line
	// breaks and lost hyphens in them); any other is decided in corrections.ts, and one that
	// is not stops the import. A reply is a reference only where its words are one's. Each
	// cites where Word's range ends; each stays a comment too.
	const letters = (text: string) =>
		citationKey(text)
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '')
	const publishedByWords = new Map(draft.references.map((r) => [citationKey(r.citation), r.id]))
	const publishedByLetters = new Map(draft.references.map((r) => [letters(r.citation), r.id]))
	const publishedOf = (text: string): string | undefined =>
		publishedByWords.get(citationKey(text)) ?? publishedByLetters.get(letters(text))
	const commentReferences: DocxImportReport['commentReferences'] = {
		matched: 0,
		listed: 0,
		notes: 0,
		added: 0,
		cited: 0,
		citedOnCoreText: 0,
		markers: 0,
		names: { byComment: 0, bySameName: 0, byCorrection: 0 },
		atBlockEnd: [],
		unplaced: [],
	}
	const addedRefs = new Map<string, ReferenceInsert>()
	/** A reference the redraft gives that the published edition does not have, added once. */
	const addRef = (adds: { citation: string; url: string | null }): string => {
		const key = citationKey(adds.citation)
		let ref = addedRefs.get(key)
		if (!ref) {
			ref = {
				id: id('reference', `import:${slug}:comment:${key}`),
				documentId: draft.document.id,
				citation: adds.citation,
				url: adds.url,
				printedNumber: null,
			}
			addedRefs.set(key, ref)
			pathwayRefs.push(ref)
		}
		return ref.id
	}
	const publishedOrRefuse = (citation: string, what: string): string => {
		const ref = publishedOf(citation)
		if (!ref)
			throw new Error(
				`corrections.ts: ${what} of ${slug} cites a reference the published edition does not have: "${citation.slice(0, 60)}"`,
			)
		return ref
	}
	const citingIn = new Map<
		string,
		{ comment: string; refs: string[]; before: string | null; quote: string }[]
	>()
	for (const c of input.comments) {
		if (!legend || !legendId) break
		if (c.id === legendId || audiencesOf(c, legend, legendId).length > 0) continue
		if (c.highlights.length > 0 || c.colours.length > 0) continue
		const listed = c.parent ? undefined : corrections.comments[c.id]
		const matched = publishedOf(c.text)
		if (listed && matched)
			throw new Error(
				`corrections.ts: comment ${c.id} of ${slug} is listed, but its words are a published reference's; take it off the list`,
			)
		let refs: string[]
		if (matched) {
			refs = [matched]
			commentReferences.matched++
		} else if (listed) {
			commentReferences.listed++
			if ('note' in listed) {
				commentReferences.notes++
				continue
			}
			refs =
				'cites' in listed
					? listed.cites.map((citation) => publishedOrRefuse(citation, `comment ${c.id}`))
					: [addRef(listed.adds)]
		} else if (c.parent) continue
		else
			throw new Error(
				`corrections.ts: comment ${c.id} of ${slug} is neither a published reference nor listed: "${c.text.slice(0, 80)}"`,
			)
		const at = c.anchor ? landing.get(c.anchor) : undefined
		if (!at) {
			commentReferences.unplaced.push(c.id)
			continue
		}
		citingIn.set(at.blockId, [
			...(citingIn.get(at.blockId) ?? []),
			{ comment: c.id, refs, before: c.before, quote: c.quote },
		])
	}

	// Each comment's citation stands where the drafters typed it (decision 185). The comment's
	// range is Word's record of which words are a citation; they are in the drafters'
	// author-date notation: "(Ball et al. 2022; Mowat et al. 2021)" round the range or right
	// after it, or a name ending in its year that the range covers ("… Working Party 2023").
	// Those words become the citations, each keeping its name as typed. A name no comment of
	// its own gives takes the reference of the same name commented elsewhere in the document,
	// else the correction list's; anything else stops the import.
	const textOf = (content: readonly JsonNode[]) =>
		content.map((n) => (n.type === 'text' ? (n.text ?? '') : '')).join('')
	const blocksById = new Map<string, JsonNode>()
	for (const body of bodies.values())
		walkNodes(body, (n) => {
			const blockId = idOf(n)
			if (blockId && contentSchema.nodes[n.type]?.isTextblock) blocksById.set(blockId, n)
		})
	interface Marker {
		blockId: string
		from: number
		to: number
		names: { label: string; from: number; to: number; comments: string[] }[]
		/** Comments on the words just before it (the citation follows them). */
		before: string[]
	}
	const markerAt = (text: string, end: number, quote: string, blockId: string): Marker | null => {
		const group = (open: number): Marker | null => {
			const close = text.indexOf(')', open)
			if (close < 0) return null
			const names: Marker['names'] = []
			let at = open + 1
			for (const label of text.slice(open + 1, close).split('; ')) {
				names.push({ label, from: at, to: at + label.length, comments: [] })
				at += label.length + 2
			}
			const from = open > 0 && text[open - 1] === ' ' ? open - 1 : open
			return { blockId, from, to: close + 1, names, before: [] }
		}
		const open = text.lastIndexOf('(', end - 1)
		if (open >= 0 && !text.slice(open, Math.max(open, end - 1)).includes(')')) return group(open)
		const following = /^ ?\(/.exec(text.slice(end))
		if (following) return group(end + following[0].length - 1)
		const name = quote.trim()
		if (/\d{4}[a-z]?$/.test(name) && text.slice(end - name.length, end) === name) {
			const start = end - name.length
			const from = start > 0 && text[start - 1] === ' ' ? start - 1 : start
			return {
				blockId,
				from,
				to: end,
				names: [{ label: name, from: start, to: end, comments: [] }],
				before: [],
			}
		}
		return null
	}
	const markers = new Map<string, Marker>()
	const refsOf = new Map<string, string[]>()
	for (const [blockId, cites] of citingIn) {
		const block = blocksById.get(blockId)
		const text = textOf(block?.content ?? [])
		for (const cite of cites) {
			refsOf.set(cite.comment, cite.refs)
			if (cite.before === null || !text.startsWith(cite.before)) {
				commentReferences.atBlockEnd.push(cite.comment)
				continue
			}
			const end = cite.before.length
			const found = markerAt(text, end, cite.quote, blockId)
			if (!found)
				throw new Error(
					`comment ${cite.comment} of ${slug} cites, but no author-date citation is typed where it ends: …${text.slice(Math.max(0, end - 60), end)}‸${text.slice(end, end + 30)}…`,
				)
			const key = `${blockId}@${found.from}`
			const marker = markers.get(key) ?? found
			markers.set(key, marker)
			const name = marker.names.find((n) => end >= n.from && end <= n.to + 1)
			if (name) name.comments.push(cite.comment)
			else marker.before.push(cite.comment)
		}
	}
	// A name's reference: its own comments', else the same name's commented elsewhere, else
	// the correction list's.
	const byName = new Map<string, Set<string>>()
	for (const m of markers.values())
		for (const n of m.names)
			for (const comment of n.comments)
				for (const ref of refsOf.get(comment) ?? [])
					byName.set(n.label, new Set([...(byName.get(n.label) ?? []), ref]))
	const namesResolved = { byComment: 0, bySameName: 0, byCorrection: 0 }
	const refsOfName = (label: string, own: string[]): string[] => {
		const mine = [...new Set(own.flatMap((c) => refsOf.get(c) ?? []))]
		if (mine.length > 0) {
			namesResolved.byComment++
			return mine
		}
		const decided = corrections.names[label]
		if (decided) {
			namesResolved.byCorrection++
			return 'cites' in decided
				? decided.cites.map((citation) => publishedOrRefuse(citation, `name "${label}"`))
				: [addRef(decided.adds)]
		}
		const same = [...(byName.get(label) ?? [])]
		if (same.length === 1) {
			namesResolved.bySameName++
			return same
		}
		throw new Error(
			same.length > 1
				? `"${label}" in ${slug} is commented with ${same.length} different references; decide it in corrections.ts (names)`
				: `"${label}" in ${slug} is typed as a citation no comment gives a reference for; decide it in corrections.ts (names)`,
		)
	}
	// Each typed name becomes its citation, in place of its own words only: the parentheses,
	// the "; " between names and the spaces stay the drafters' text, and the citation prints
	// the name as typed (decision 187). Nothing they typed is restyled or renumbered.
	const citationsIn = new Map<string, { from: number; to: number; nodes: JsonNode[] }[]>()
	for (const m of markers.values()) {
		const refs = new Set<string>()
		const places: { from: number; to: number; nodes: JsonNode[] }[] = []
		for (const n of m.names) {
			const named = refsOfName(n.label, n.comments)
			if (named.length !== 1)
				throw new Error(
					`"${n.label}" in ${slug} names ${named.length} references; one typed name is one citation: decide it in corrections.ts (names)`,
				)
			const [referenceId] = named as [string]
			refs.add(referenceId)
			places.push({
				from: n.from,
				to: n.to,
				nodes: [{ type: 'citation', attrs: { referenceId, authorDate: n.label } }],
			})
		}
		// The comments just before it give what it cites, and nothing else.
		for (const comment of m.before)
			for (const ref of refsOf.get(comment) ?? [])
				if (!refs.has(ref))
					throw new Error(
						`comment ${comment} of ${slug} gives a reference the citation after it does not name`,
					)
		commentReferences.cited += places.length
		if (coreIdSet.has(m.blockId)) commentReferences.citedOnCoreText += places.length
		citationsIn.set(m.blockId, [...(citationsIn.get(m.blockId) ?? []), ...places])
	}
	commentReferences.markers = markers.size
	commentReferences.names = namesResolved
	commentReferences.added = addedRefs.size
	const citing = (node: JsonNode): JsonNode => {
		const blockId = idOf(node)
		const here = blockId ? citationsIn.get(blockId) : undefined
		let content = node.content?.map(citing)
		if (here && content)
			// From the last, so each earlier place keeps its offsets.
			for (const p of [...here].sort((a, b) => b.from - a.from))
				content = replacedRange(content, p.from, p.to, p.nodes)
		return content ? { ...node, content } : node
	}
	for (const [sectionId, body] of bodies) bodies.set(sectionId, citing(body))

	// ---- lettered references (V-4) -------------------------------------------------------
	// A list the correction list names as a table's own references: Word letters its items
	// (its numbering's lowerLetter, the item's printed label), the table's raised letters cite
	// them. Each item becomes a reference of the pathway's and each raised letter in the same
	// section a citation of it, printing its letter; the list stays where the drafters set it.
	const lettered = { lists: 0, references: 0, citations: 0, unconverted: [] as string[] }
	const allBlocks = (blocks: readonly ExtractedBlock[]): ExtractedBlock[] =>
		blocks.flatMap((b) =>
			b.kind === 'list'
				? [b, ...b.items.flatMap((i) => allBlocks(i.blocks))]
				: b.kind === 'table'
					? [b, ...b.rows.flatMap((r) => r.cells.flatMap((c) => allBlocks(c.blocks)))]
					: [b],
		)
	const redraftBlocks = (list: ExtractedDocument['sections']): ExtractedBlock[] =>
		list.flatMap((s) => [...allBlocks(s.blocks), ...redraftBlocks(s.children)])
	const everyBlock = redraftBlocks(input.redraft.sections)
	for (const [firstItem, why] of Object.entries(corrections.letteredReferences)) {
		const list = everyBlock.find(
			(b): b is Extract<ExtractedBlock, { kind: 'list' }> =>
				b.kind === 'list' &&
				b.items[0]?.blocks[0]?.kind === 'paragraph' &&
				b.items[0].blocks[0].paraId === firstItem,
		)
		if (!list)
			throw new Error(
				`corrections.ts: the lettered references opening at ${firstItem} are not in ${slug}'s redraft; read it again (${why.slice(0, 40)}…)`,
			)
		const byLetter = new Map<string, string>()
		const itemSources = new Set<string>()
		for (const item of list.items) {
			const letter = item.label.trim().replace(/[.)]$/, '')
			if (!/^[a-z]{1,2}$/.test(letter))
				throw new Error(
					`corrections.ts: ${firstItem}'s list is lettered, but an item is "${item.label}"; read it again`,
				)
			const paragraphs = item.blocks.filter(
				(b): b is Extract<ExtractedBlock, { kind: 'paragraph' }> => b.kind === 'paragraph',
			)
			for (const p of paragraphs) if (p.paraId) itemSources.add(p.paraId)
			const runs = paragraphs.flatMap((p) => p.runs)
			const citation = runs
				.map((r) => r.text)
				.join('')
				.replace(/\s+/g, ' ')
				.trim()
			const link = runs.find((r) => r.link && 'url' in r.link)?.link
			const refId = id('reference', `import:${slug}:lettered:${firstItem}:${letter}`)
			pathwayRefs.push({
				id: refId,
				documentId: draft.document.id,
				citation,
				url: link && 'url' in link ? link.url : null,
				printedNumber: null,
			})
			byLetter.set(letter, refId)
			lettered.references++
		}
		lettered.lists++
		// The section that holds the list: its raised letters cite it.
		const holder = [...bodies].find(([, body]) => {
			let found = false
			walkNodes(body, (n) => {
				if (sourceOf(n) && itemSources.has(sourceOf(n) ?? '')) found = true
			})
			return found
		})
		if (!holder) throw new Error(`the lettered references at ${firstItem} landed in no section`)
		const RAISED = /^[a-z]{1,2}(?:,[a-z]{1,2})*$/
		// The list stays where its drafters set it, lettered as they lettered it; each raised
		// letter is its citation, printing the letter (decision 187), the commas between letters
		// the drafters' raised text as typed.
		const cited = (node: JsonNode): JsonNode[] => {
			if (!node.content) return [node]
			const content = node.content.flatMap((child): JsonNode[] => {
				const raised = child.marks?.some((m) => m.type === 'superscript')
				const raw = child.text ?? ''
				const text = raw.trim()
				if (child.type !== 'text' || !raised) return cited(child)
				if (!RAISED.test(text) || !text.split(',').every((l) => byLetter.has(l))) {
					lettered.unconverted.push(text)
					return [child]
				}
				return raw
					.split(/([a-z]{1,2})/)
					.filter((piece) => piece !== '')
					.map((piece): JsonNode => {
						const referenceId = byLetter.get(piece)
						if (!referenceId) return { ...child, text: piece }
						lettered.citations++
						return { type: 'citation', attrs: { referenceId, letter: piece } }
					})
			})
			return [{ ...node, content }]
		}
		const [holderId, holderBody] = holder
		bodies.set(holderId, cited(holderBody)[0] ?? holderBody)
	}

	// ---- pictures (I-3) ------------------------------------------------------------------
	// A picture core's by provenance is core's figure, served from the template's own files.
	// Any other is the redraft's own: the figure the correction list names for it (the
	// original a snip was pasted in place of). The mapper served the redraft's media under
	// the template's folder, which holds the template's files, not the redraft's: a picture
	// the list does not name stops the import.
	const figures = { core: 0, template: 0, replaced: 0 }
	const decidedFigure = (src: string) =>
		Object.entries(corrections.figures).find(
			([media]) => mediaUrl(fileTemplate.key, media) === src,
		)?.[1]
	/** The redraft's media file a picture's src was made from. */
	const mediaOf = (src: string): string | undefined =>
		[...input.media.keys()].find((m) => mediaUrl(fileTemplate.key, m) === src)
	const sameBytes = (a: Uint8Array | undefined, b: Uint8Array | undefined): boolean =>
		!!a && !!b && a.length === b.length && a.every((byte, i) => byte === b[i])
	const pictured = (node: JsonNode): JsonNode => {
		if (node.type === 'image') {
			const blockId = idOf(node)
			const core = blockId ? coreById.get(blockId) : undefined
			const src = typeof node.attrs?.src === 'string' ? node.attrs.src : ''
			if (core?.type === 'image') {
				figures.core++
				return {
					...node,
					attrs: { ...node.attrs, src: core.attrs?.src ?? src, alt: core.attrs?.alt ?? '' },
				}
			}
			// The template's own file, carried in the redraft (written in the template's file):
			// the same bytes under the same name. Served from the template's figures, as it is.
			const media = mediaOf(src)
			if (media && sameBytes(input.media.get(media), input.templateMedia.get(media))) {
				figures.template++
				return node
			}
			const decided = decidedFigure(src)
			if (!decided)
				throw new Error(
					`corrections.ts: ${slug}'s redraft embeds a picture of its own (${src}) the figures list does not name; decide what stands for it`,
				)
			figures.replaced++
			return { ...node, attrs: { ...node.attrs, src: decided.src, alt: decided.alt } }
		}
		return node.content ? { ...node, content: node.content.map(pictured) } : node
	}
	for (const [sectionId, body] of bodies) bodies.set(sectionId, pictured(body))

	// ---- the draft's sections ------------------------------------------------------------
	const report: DocxImportReport['sections'] = { layered: 0, asCore: 0, hidden: 0, added: 0 }
	const invalid: string[] = []
	const rowOfCore = new Map(
		draft.sections.flatMap((r) => (r.coreSectionId ? [[r.coreSectionId, r] as const] : [])),
	)
	const sections: SectionInsert[] = []
	const full = new Map<string, JsonNode>()
	const movedTo = new Map<string, string>()
	const redraftById = new Map(mapped.sections.map((s) => [s.id, s]))
	for (const row of draft.sections) {
		// A pathway's guide is a Word file of its own (187), and its document another: the
		// sections of the file not being imported stand as the draft has them (the QRG part as
		// the migration placed the published edition's guide into it, Q-1, Q-3; or the
		// document as its own import left it).
		if (!inFile(row.address)) {
			sections.push(row)
			continue
		}
		// Sections the migration added from the printed edition give way to the redraft.
		if (!row.coreSectionId) continue
		const coreRow = core.sections.find((c) => c.id === row.coreSectionId)
		const redraftId = row.coreSectionId ? redraftOf.get(row.coreSectionId) : undefined
		const body = redraftId ? bodies.get(redraftId) : undefined
		// A core section of the CMS's own, read from no Word file (the Glossary, V-5), is in no
		// redraft: it stands as the migration placed it (the edition's own entries in it).
		if (coreRow && coreRow.source === null && !body) {
			sections.push(row)
			continue
		}
		if (!coreRow || !body) {
			report.hidden++
			sections.push({
				...row,
				layersJson: null,
				hidden: true,
				migrationNote: 'omitted in the Word draft: confirm, or show it again',
			})
			continue
		}
		// Where the template hands the section to the pathway to write, the redraft's words are
		// its fills; in shared core content a changed block is its own copy (decision 186).
		// Against core with its rows' Word ids as the redraft's are read (`rowSourced`): a
		// container laid out in other rows than core's is recorded (`Layers.sources`), one in
		// the same rows is not.
		const { layers } = layersFromFull(body, rowSourced(coreRow.bodyJson), subject, {
			scaffold: coreRow.pathwayOwnership === 'owned',
		})
		full.set(row.id, body)
		// A core block found out of core's place is the pathway's own under a new id: what
		// was anchored to it follows it.
		for (const n of [
			...layers.copies.map((c) => c.node),
			...layers.inserts.flatMap((i) => i.nodes),
		])
			walkNodes(n, (inner) => {
				const blockId = idOf(inner)
				if (blockId?.endsWith('_moved')) movedTo.set(blockId.slice(0, -'_moved'.length), blockId)
			})
		if (hasLayers(layers)) report.layered++
		else report.asCore++
		// Every section must open in the editor and read: its layers laid over core either
		// way are bodies the schema accepts.
		for (const mode of ['edit', 'read'] as const)
			try {
				parseBody(overlay(coreRow.bodyJson, layers, mode).body)
			} catch (error) {
				invalid.push(
					`${row.address} (${mode}): ${error instanceof Error ? error.message.slice(0, 120) : error}`,
				)
			}
		// The section as the redraft heads it: its heading's Word paragraph (T-10), and its
		// words, number and level as drafted ("2nd edition", where the printed edition said
		// "Second edition").
		const heading = redraftId ? redraftById.get(redraftId) : undefined
		sections.push({
			...row,
			source: heading?.source ?? null,
			title: heading?.title ?? row.title,
			printedNumber: heading ? heading.printedNumber : row.printedNumber,
			headingLevel: heading?.headingLevel ?? row.headingLevel,
			layersJson: hasLayers(layers) ? layers : null,
			hidden: false,
			migrationNote: null,
		})
	}
	// Sections the redraft added: the pathway's own, under the section they sit in.
	const placed = new Map(sections.map((s) => [s.address, s]))
	const draftRowOfRedraft = (redraftId: string | null): SectionInsert | undefined => {
		let at = redraftId ? redraftById.get(redraftId) : undefined
		while (at) {
			const m = matchOf.get(at.id)
			const row = m ? rowOfCore.get(m.id) : undefined
			if (row) return sections.find((s) => s.id === row.id)
			at = at.parentId ? redraftById.get(at.parentId) : undefined
		}
		return undefined
	}
	for (const r of mapped.sections) {
		if (matchOf.has(r.id) || r.apparatus || r.instructions) continue
		const parent = draftRowOfRedraft(r.parentId)
		const base = parent
			? `${parent.address}/${slugify(r.title ?? 'section')}`
			: slugify(r.title ?? 'section')
		let address = base
		for (let n = 2; placed.has(address); n++) address = `${base}-${n}`
		const row: SectionInsert = {
			id: id('section', `import:${slug}:${address}`),
			documentId: draft.document.id,
			parentId: parent?.id ?? null,
			address,
			key: null,
			canonical: false,
			source: r.source,
			printedNumber: r.printedNumber,
			title: r.title,
			headingLevel: r.headingLevel,
			orderIndex: r.orderIndex,
			stepNumber: parent?.stepNumber ?? null,
			ownership: 'owned',
			coreSectionId: null,
			added: true,
			// A section the guide's drafters added is the guide's: the point-of-care view (152).
			pointOfCare: file === 'guide',
			bodyJson: bodies.get(r.id) ?? null,
			migrationNote: 'added in the Word draft',
		}
		placed.set(address, row)
		sections.push(row)
		report.added++
	}

	// ---- comments as threads ------------------------------------------------------------
	const byAudience: Record<Audience | 'none', number> = {
		digitisation: 0,
		'cancer-australia': 0,
		developer: 0,
		template: 0,
		none: 0,
	}
	let anchoredToBlock = 0
	let anchoredToSection = 0
	// A Word comment's id is its file's own: the guide's are kept apart from the document's.
	const commentId = (wordId: string) => id('comment', `import:${scope}:${wordId}`)
	const sectionRowOfRedraft = (redraftId: string | undefined): SectionInsert | undefined => {
		if (!redraftId) return undefined
		const m = matchOf.get(redraftId)
		if (m) {
			const row = rowOfCore.get(m.id)
			return row ? sections.find((s) => s.id === row.id) : undefined
		}
		const own = redraftById.get(redraftId)
		return own ? sections.find((s) => s.title === own.title && s.added) : undefined
	}
	const fallback = sections.find((s) => !s.hidden) ?? sections[0]
	const comments: CommentInsert[] = input.comments.map((c) => {
		const audiences = legend && legendId ? audiencesOf(c, legend, legendId) : []
		if (audiences.length === 0) byAudience.none++
		for (const a of audiences) byAudience[a]++
		const at = c.anchor ? landing.get(c.anchor) : undefined
		const row =
			sectionRowOfRedraft(at?.redraftSection) ??
			sectionRowOfRedraft(c.anchor ? paragraphSection.get(c.anchor) : undefined) ??
			fallback
		if (at) anchoredToBlock++
		else anchoredToSection++
		return {
			id: commentId(c.id),
			documentId: draft.document.id,
			sectionId: row?.id ?? '',
			kind: 'comment',
			replyTo: c.parent ? commentId(c.parent) : null,
			body: c.text,
			authorId: `word:${c.author}`,
			authorName: c.author,
			...(c.date ? { createdAt: new Date(c.date) } : {}),
			resolvedAt: c.done ? new Date(c.date ?? Date.now()) : null,
			resolvedBy: c.done ? `word:${c.author}` : null,
			anchor: at ? (movedTo.get(at.blockId) ?? at.blockId) : null,
			quote: c.quote || null,
			audiences: audiences.length > 0 ? audiences : null,
			// The document's comments are `docx:`, the guide's `docx-guide:`: a re-import of
			// either file replaces its own threads only.
			importKey: `${file === 'guide' ? 'docx-guide' : 'docx'}:${slug}:${c.id}`,
		}
	})

	// ---- review states the comments ask for (V-1, decision 191) ----------------------------
	// By comment id in the correction list, never by a comment's words: each on the block the
	// comment is anchored to.
	const reviews: BlockReviewInsert[] = []
	for (const [commentId, needs] of Object.entries(corrections.reviews)) {
		const c = input.comments.find((x) => x.id === commentId)
		if (!c)
			throw new Error(
				`corrections.ts: comment ${commentId} of ${slug} asks for a review but is not in the file; read it again`,
			)
		const at = c.anchor ? landing.get(c.anchor) : undefined
		const row = sectionRowOfRedraft(at?.redraftSection)
		if (!at || !row)
			throw new Error(
				`corrections.ts: comment ${commentId} of ${slug} asks for a review of no block; read it again`,
			)
		for (const need of needs)
			reviews.push({
				id: id('block-review', `import:${scope}:${commentId}:${need}`),
				documentId: draft.document.id,
				sectionId: row.id ?? '',
				blockId: movedTo.get(at.blockId) ?? at.blockId,
				need,
				note: c.text,
				source: 'import',
				raisedBy: `word:${c.author}`,
				...(c.date ? { raisedAt: new Date(c.date) } : {}),
			})
	}

	// ---- slots left for the next review (V-2, decision 193) -------------------------------
	// By paragraph id in the correction list: the drafters' sentence stays in the draft as they
	// wrote it, and its block is deferred, the sentence its reason, so it never publishes.
	const deferred: SlotDecisionInsert[] = []
	for (const [paraId, sentence] of Object.entries(corrections.deferred)) {
		const at = landing.get(paraId)
		const row = sectionRowOfRedraft(at?.redraftSection)
		const block = at ? blocksById.get(at.blockId) : undefined
		const words = (block?.content ?? [])
			.map((n) => n.text ?? '')
			.join('')
			.trim()
		if (!at || !row || words !== sentence)
			throw new Error(
				`corrections.ts: ${paraId} of ${slug} is listed as deferred with "${sentence}", which ${at ? `reads "${words}"` : 'is not a block'}; read it again`,
			)
		deferred.push({
			id: id('slot-decision', `import:${scope}:${paraId}`),
			documentId: draft.document.id,
			sectionId: row.id ?? '',
			blockId: movedTo.get(at.blockId) ?? at.blockId,
			kind: 'deferred',
			reason: sentence,
			decidedBy: 'word:the drafters',
		})
	}

	const kept = new Set(sections.map((s) => s.id))
	return {
		sections,
		references: pathwayRefs,
		comments,
		reviews,
		deferred,
		full,
		origins: draft.origins.filter((o) => kept.has(o.sectionId)),
		report: {
			sections: { ...report, invalid },
			blocks: { coreIds, pathwayOwn },
			references: { core: rename.size, pathway: pathwayRefs.length },
			comments: {
				total: comments.length,
				replies: comments.filter((c) => c.replyTo).length,
				resolved: comments.filter((c) => c.resolvedAt).length,
				byAudience,
				anchoredToBlock,
				anchoredToSection,
			},
			commentReferences,
			lettered,
			figures,
		},
	}
}
