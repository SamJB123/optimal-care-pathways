/**
 * A pathway redraft written in Word, imported as the pathway's draft (I-1, I-2; decisions
 * 165, 175, 161, 182, 183). The redraft is Cancer Australia's template with the pathway's
 * work in it, and it keeps the template's Word paragraph ids. So:
 *
 *   - IDENTITY BY PROVENANCE (175). The redraft is read and mapped exactly as a template is,
 *     its blocks minted in a namespace of their own; then every block whose Word source is
 *     a core block's source takes that core block's id. Whatever kept no template id is the
 *     pathway's own.
 *   - SECTIONS. A redraft section is core's section with the same heading paragraph (else
 *     the same address). Each becomes core's section with the pathway's layers over it
 *     (`layersFromFull`): the same words (the subject filled) are references, changed words
 *     a copy or a fill, new blocks inserts, core blocks the redraft dropped omissions. A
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
import { type MappedTemplate, mapTemplate } from '#/template/extract/map-to-content.ts'
import type { ExtractedDocument } from '#/template/extract/model.ts'
import type { SectionRow as CoreSectionRow } from '#/template/rows.ts'
import type { TemplateInfo } from '#/template/templates.ts'
import type { DocxComment } from './docx-comments.ts'
import { type Audience, audiencesOf, LEGENDS, legendComment } from './legends.ts'

export type CommentInsert = typeof schema.comments.$inferInsert
export type ReferenceInsert = typeof schema.references.$inferInsert

export interface DocxImportInput {
	/** The pathway's slug ('colorectal-cancer'): its legend is chosen by it. */
	slug: string
	subject: string
	redraft: ExtractedDocument
	comments: DocxComment[]
	template: TemplateInfo
	/** The template's core document, as seeded (its ids are the database's). */
	core: MappedTemplate
	/** The pathway's migration from its published edition: its document, its printed
	 *  edition and its scaffold, which the redraft replaces as the draft. */
	draft: LegacyImport
	id: (kind: string, key: string) => string
	hyperlinks?: HyperlinkTargets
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
	commentReferences: { matched: number; cited: number; onCoreText: number; unmatched: number }
}

export interface DocxImport {
	sections: SectionInsert[]
	references: ReferenceInsert[]
	comments: CommentInsert[]
	origins: LegacyImport['origins']
	report: DocxImportReport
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

/** A node whose blocks take core's ids where their Word source is a core block's (for a
 *  container, the Word id it begins with). A row that takes a core row's id gives its cells
 *  that row's cells' ids, in order: a row's cells are fixed structure, and Word gives them no
 *  ids of their own. */
function reidentified(
	node: JsonNode,
	coreBySource: ReadonlyMap<string, CoreBlock>,
	used: Set<string>,
): JsonNode {
	const source = sourceOf(node)
	const core = source
		? (coreBySource.get(source) ?? coreBySource.get(`first:${firstOf(source)}`))
		: undefined
	const take = core && core.type === node.type && !used.has(core.id)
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
		return reidentified(placed, coreBySource, used)
	})
	return { ...out, content }
}

/**
 * Where an id was lost, the diff decides (decision 165). Inside a container the redraft
 * kept, each run of its blocks that hold no core id is aligned with the run of core's blocks
 * the redraft no longer has between the same two kept neighbours. They pair in order while
 * their kinds agree, the redraft block taking the core block's id; its words then read as
 * core's or as the pathway's copy. A care point Word gave no id is paired this way with its
 * timeframe's.
 */
function paired(
	node: JsonNode,
	coreById: ReadonlyMap<string, JsonNode>,
	used: Set<string>,
	/** The core node this one stands for, when its id cannot say (a section's top level). */
	counterpart?: JsonNode,
): JsonNode {
	if (!node.content) return node
	const id = idOf(node)
	const core = counterpart ?? (id ? coreById.get(id) : undefined)
	let content = node.content
	if (core?.content && !contentSchema.nodes[node.type]?.isTextblock) {
		const kept = new Set(content.flatMap((c) => (idOf(c) ? [idOf(c) as string] : [])))
		const coreChildren = core.content
		const out: JsonNode[] = []
		let coreAt = 0
		let run: JsonNode[] = []
		const flush = (until: number) => {
			const missing = coreChildren.slice(coreAt, until).filter((c) => {
				const cid = idOf(c)
				return cid && !kept.has(cid) && !used.has(cid)
			})
			let m = 0
			for (const r of run) {
				const target = missing[m]
				const tid = target ? idOf(target) : null
				if (target && tid && target.type === r.type && !coreById.has(idOf(r) ?? '')) {
					used.add(tid)
					out.push({ ...r, attrs: { ...r.attrs, blockId: tid } })
					m++
				} else out.push(r)
			}
			run = []
		}
		for (const child of content) {
			const cid = idOf(child)
			const coreIndex = cid ? coreChildren.findIndex((c) => idOf(c) === cid) : -1
			if (coreIndex < 0) {
				run.push(child)
				continue
			}
			flush(coreIndex)
			out.push(child)
			coreAt = coreIndex + 1
		}
		flush(coreChildren.length)
		content = out
	}
	return { ...node, content: content.map((c) => paired(c, coreById, used)) }
}

const slugify = (text: string): string =>
	text
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '')
		.slice(0, 60) || 'section'

export function importDocx(input: DocxImportInput): DocxImport {
	const { slug, subject, draft, core, id } = input
	const legend = LEGENDS[slug]
	if (!legend) throw new Error(`no legend recorded for ${slug} (decision 182)`)
	const legendId = legendComment(input.comments, legend).id

	// ---- the redraft, mapped as a template is, in a namespace of its own ------------------
	const importId = (kind: string, key: string) =>
		kind === 'key' ? id(kind, key) : id(kind, `import:${slug}:${key}`)
	const mapped = mapTemplate({
		model: input.redraft,
		template: input.template,
		orgId: draft.document.orgId,
		id: importId,
		...(input.hyperlinks ? { hyperlinks: input.hyperlinks } : {}),
	})

	// ---- references: core's where the words are core's -------------------------------
	const coreRefByWords = new Map(core.references.map((r) => [citationKey(r.citation), r.id]))
	const rename = new Map<string, string>()
	const pathwayRefs: ReferenceInsert[] = []
	for (const r of mapped.references) {
		const coreId = coreRefByWords.get(citationKey(r.citation))
		if (coreId) rename.set(r.id, coreId)
		else pathwayRefs.push({ ...r, documentId: draft.document.id })
	}

	// ---- identity by provenance ---------------------------------------------------------
	const coreBySource = new Map<string, CoreBlock>()
	const coreById = new Map<string, JsonNode>()
	for (const s of core.sections)
		walkNodes(rowSourced(s.bodyJson), (n) => {
			const source = sourceOf(n)
			const blockId = idOf(n)
			if (blockId) coreById.set(blockId, n)
			if (!source || !blockId) return
			const block = { id: blockId, type: n.type, node: n }
			if (!coreBySource.has(source)) coreBySource.set(source, block)
			// A container is also found by the Word id it begins with.
			if (n.content && !contentSchema.nodes[n.type]?.isTextblock) {
				const key = `first:${firstOf(source)}`
				if (!coreBySource.has(key)) coreBySource.set(key, block)
			}
		})
	// ---- sections: the redraft's matched to core's --------------------------------------
	const coreBySectionSource = new Map(
		core.sections.flatMap((s) => (s.source ? [[s.source, s] as const] : [])),
	)
	const coreByAddress = new Map(core.sections.map((s) => [s.address, s]))
	const matchOf = new Map<string, CoreSectionRow>()
	for (const r of mapped.sections) {
		const m =
			(r.source ? coreBySectionSource.get(r.source) : undefined) ?? coreByAddress.get(r.address)
		if (m && ![...matchOf.values()].includes(m)) matchOf.set(r.id, m)
	}
	const redraftOf = new Map([...matchOf].map(([redraftId, c]) => [c.id, redraftId]))

	// ---- identity: by provenance, then by the diff where an id was lost ----------------
	const used = new Set<string>()
	const matched = new Map(
		mapped.sections.map((s) => [
			s.id,
			reidentified(rowSourced(renamedCitations(s.bodyJson, rename)), coreBySource, used),
		]),
	)
	const bodies = new Map<string, JsonNode>()
	let coreIds = 0
	let pathwayOwn = 0
	const coreIdSet = new Set(coreById.keys())
	for (const s of mapped.sections) {
		const body = paired(
			matched.get(s.id) ?? s.bodyJson,
			coreById,
			used,
			matchOf.get(s.id)?.bodyJson,
		)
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
	const landing = new Map<string, { redraftSection: string; blockId: string }>()
	for (const [sectionId, body] of bodies)
		walkNodes(body, (n) => {
			const source = sourceOf(n)
			const blockId = idOf(n)
			if (!source || !blockId) return
			for (const paraId of source.split(' '))
				if (!landing.has(paraId)) landing.set(paraId, { redraftSection: sectionId, blockId })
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

	// The published edition's references, by their words (183).
	const publishedByWords = new Map(draft.references.map((r) => [citationKey(r.citation), r.id]))
	const commentReferences = { matched: 0, cited: 0, onCoreText: 0, unmatched: 0 }
	const citeAt = new Map<string, string[]>() // block id → references to cite there
	for (const c of input.comments) {
		if (c.parent || c.id === legendId || audiencesOf(c, legend, legendId).length > 0) continue
		if (c.highlights.length > 0 || c.colours.length > 0) continue
		const refId = publishedByWords.get(citationKey(c.text))
		if (!refId) {
			commentReferences.unmatched++
			continue
		}
		commentReferences.matched++
		const at = c.anchor ? landing.get(c.anchor) : undefined
		if (!at) continue
		if (coreIdSet.has(at.blockId)) {
			commentReferences.onCoreText++
			continue
		}
		citeAt.set(at.blockId, [...(citeAt.get(at.blockId) ?? []), refId])
		commentReferences.cited++
	}
	// The matched references cited at the end of the pathway's own blocks they annotate.
	const citing = (node: JsonNode): JsonNode => {
		const blockId = idOf(node)
		const refs = blockId ? citeAt.get(blockId) : undefined
		const content = node.content?.map(citing)
		const withRefs =
			refs && node.type === 'paragraph'
				? [
						...(content ?? []),
						...refs.map((referenceId) => ({ type: 'citation' as const, attrs: { referenceId } })),
					]
				: content
		return withRefs ? { ...node, content: withRefs } : node
	}
	for (const [sectionId, body] of bodies) bodies.set(sectionId, citing(body))

	// ---- the draft's sections ------------------------------------------------------------
	const report: DocxImportReport['sections'] = { layered: 0, asCore: 0, hidden: 0, added: 0 }
	const invalid: string[] = []
	const rowOfCore = new Map(
		draft.sections.flatMap((r) => (r.coreSectionId ? [[r.coreSectionId, r] as const] : [])),
	)
	const sections: SectionInsert[] = []
	for (const row of draft.sections) {
		// Sections the migration added from the printed edition give way to the redraft.
		if (!row.coreSectionId) continue
		const coreRow = core.sections.find((c) => c.id === row.coreSectionId)
		const redraftId = row.coreSectionId ? redraftOf.get(row.coreSectionId) : undefined
		const body = redraftId ? bodies.get(redraftId) : undefined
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
		const { layers } = layersFromFull(body, coreRow.bodyJson, subject)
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
		sections.push({
			...row,
			layersJson: hasLayers(layers) ? layers : null,
			hidden: false,
			migrationNote: null,
		})
	}
	// Sections the redraft added: the pathway's own, under the section they sit in.
	const placed = new Map(sections.map((s) => [s.address, s]))
	const redraftById = new Map(mapped.sections.map((s) => [s.id, s]))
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
			printedNumber: null,
			title: r.title,
			headingLevel: r.headingLevel,
			orderIndex: r.orderIndex,
			stepNumber: parent?.stepNumber ?? null,
			ownership: 'owned',
			coreSectionId: null,
			added: true,
			pointOfCare: false,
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
	const commentId = (wordId: string) => id('comment', `import:${slug}:${wordId}`)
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
		const audiences = audiencesOf(c, legend, legendId)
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
			anchor: at?.blockId ?? null,
			quote: c.quote || null,
			audiences: audiences.length > 0 ? audiences : null,
			importKey: `docx:${slug}:${c.id}`,
		}
	})

	const kept = new Set(sections.map((s) => s.id))
	return {
		sections,
		references: pathwayRefs,
		comments,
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
		},
	}
}
