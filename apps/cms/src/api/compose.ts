/**
 * A consolidated reading of published pathways (decisions 14, 197). The unit readers
 * navigate is a heading. Within it, matching blocks divide runs of each pathway's own
 * content. Never use a sentence somewhere else in the book as a place to insert text.
 */

import { inlineText } from '#/content/derived.ts'
import type { JsonNode } from '#/content/schema.ts'
import { lcs } from '#/export/align.ts'
import { blockIdentity, sharedCitations } from './compose-match.ts'

export interface ReadingHeading {
	address: string
	key: string | null
	title: string | null
	printedNumber: string | null
	parentAddress: string | null
	titleCitations?: string[]
}

export interface ReadingSection extends ReadingHeading {
	body: JsonNode | null
	owned: boolean
	/** The pathway's copies and inserts, including changes inside a container. */
	own: ReadonlySet<string>
	leftOut: readonly { node: JsonNode; note: string | null }[]
	copies: ReadonlyMap<string, JsonNode>
	copyNotes?: Readonly<Record<string, string>>
}

export interface ReadingInput {
	slug: string
	subject: string
	sections: readonly ReadingSection[]
}

/** A contiguous range of blocks, or rows inside a table or list box, in reading order.
 * The names above this range are omitted when every selected pathway carries it. */
export interface SourceGroup {
	start: number
	count: number
	pathways: string[]
}

export type BlockSource = 'core' | 'pathway'

export interface ComposedBlock {
	node: JsonNode
	source: BlockSource
	from: string
	alsoIn: string[]
	notes: { from: string; kind: 'not-relevant' | 'differs'; text: string | null }[]
	/** Only present for a container assembled from different pathways' rows. */
	rowGroups?: SourceGroup[]
}

export interface ComposedSection {
	section: ReadingHeading
	from: string
	source: 'cancer' | 'population'
	/** The original headings, including ones whose body is entirely shared. */
	headings: (ReadingHeading & { from: string })[]
	blocks: ComposedBlock[]
	groups: SourceGroup[]
}

const headingOf = (s: ReadingSection): ReadingHeading => ({
	address: s.address,
	key: s.key,
	title: s.title,
	printedNumber: s.printedNumber,
	parentAddress: s.parentAddress,
	titleCitations: s.titleCitations ?? [],
})

const idOf = (n: JsonNode) => (typeof n.attrs?.blockId === 'string' ? n.attrs.blockId : null)

type Identity = (n: JsonNode) => string | null
type Row = { node: JsonNode; key: string | null; pathways: string[] }
type Contribution = { from: string; section: ReadingSection }
// A merge keeps the original notes array on a shared block.
type Variations = Map<ComposedBlock['notes'], ComposedBlock[]>

/** Some unnumbered headings are implicit in the other template. For example its
 * “Types” runs straight into “Using Optimal Care Pathways”. The *whole* missing
 * sibling must be the identical tail of the preceding sibling, under the same parent. */
function splitImplicitHeadings(
	spine: readonly ReadingSection[],
	sections: readonly ReadingSection[],
	identity: Identity,
): ReadingSection[] {
	const present = new Set(sections.map((s) => s.address))
	const next = new Map(spine.map((s, i) => [s.address, spine[i + 1]]))
	return sections.flatMap((s) => {
		const sibling = next.get(s.address)
		if (
			!sibling ||
			sibling.printedNumber ||
			present.has(sibling.address) ||
			sibling.parentAddress !== s.parentAddress ||
			!s.parentAddress
		)
			return [s]
		const tail = sibling.body?.content ?? []
		const nodes = s.body?.content ?? []
		const cut = nodes.length - tail.length
		if (
			cut < 1 ||
			tail.length < 2 ||
			!tail.every((n, i) => {
				const other = nodes[cut + i]
				const key = identity(n)
				return other && key && key === identity(other)
			})
		)
			return [s]
		return [
			{ ...s, body: { type: 'doc', content: nodes.slice(0, cut) } },
			{ ...s, ...headingOf(sibling), key: null, body: { type: 'doc', content: nodes.slice(cut) } },
		]
	})
}

/** Merge sibling lists under their parent. Each new heading goes before its next
 * known sibling, or at the end of this parent's children. It keeps its own subtree. */
function outline(cancer: ReadingInput, populations: readonly ReadingInput[], identity: Identity) {
	const entries = new Map<string, Contribution[]>()
	const children = new Map<string | null, string[]>()
	for (const doc of [cancer, ...populations]) {
		const sections =
			doc === cancer ? doc.sections : splitImplicitHeadings(cancer.sections, doc.sections, identity)
		const next = new Map<string | null, string>()
		for (let i = sections.length - 1; i >= 0; i--) {
			const s = sections[i]
			if (!s) continue
			const parent = s.parentAddress
			const existing = entries.get(s.address)
			const item = { from: doc.slug, section: s }
			if (existing) existing.push(item)
			else {
				entries.set(s.address, [item])
				const siblings = children.get(parent) ?? []
				const before = next.get(parent)
				const index = before ? siblings.indexOf(before) : -1
				siblings.splice(index < 0 ? siblings.length : index, 0, s.address)
				children.set(parent, siblings)
			}
			next.set(parent, s.address)
		}
	}
	const ordered: Contribution[][] = []
	function visit(address: string) {
		const entry = entries.get(address)
		if (!entry) return
		entries.delete(address)
		ordered.push(entry)
		for (const child of children.get(address) ?? []) visit(child)
	}
	for (const root of children.get(null) ?? []) visit(root)
	// A partial outline may not include every parent.
	for (const address of entries.keys()) visit(address)
	return ordered
}

/** Pair in sequence, once per occurrence. Gaps keep the complete first contribution,
 * then the complete next contribution. No sorting of the individual paragraphs. */
function combine<T>(
	a: readonly T[],
	b: readonly T[],
	key: (item: T) => string | null,
	join: (left: T, right: T) => T,
): T[] {
	const comparable = (item: T) => key(item) ?? Symbol()
	const out: T[] = []
	let i = 0
	let j = 0
	for (const [x, y] of lcs(a.map(comparable), b.map(comparable))) {
		out.push(...a.slice(i, x), ...b.slice(j, y))
		const left = a[x]
		const right = b[y]
		if (left && right) out.push(join(left, right))
		i = x + 1
		j = y + 1
	}
	return [...out, ...a.slice(i), ...b.slice(j)]
}

const samePathways = (a: string[], b: string[]) =>
	a.length === b.length && a.every((slug, i) => slug === b[i])

function groupsOf(sources: readonly string[][]): SourceGroup[] {
	const groups: SourceGroup[] = []
	sources.forEach((pathways, start) => {
		const last = groups.at(-1)
		if (last && samePathways(last.pathways, pathways)) last.count++
		else groups.push({ start, count: 1, pathways })
	})
	return groups
}

// Some See also boxes store the links as paragraphs, one per line.
function linkRow(row: JsonNode) {
	return (
		row.type === 'paragraph' &&
		row.content?.some(
			(part) =>
				part.type === 'sectionRef' ||
				part.marks?.some(
					(m) => m.type === 'link' || m.type === 'sectionLink' || m.type === 'pathwayLink',
				),
		)
	)
}

/** Only join rows that can stand on their own under the same heading. A rowspan
 * ties rows together. A different heading or grid calls for separate whole tables. */
function rowKey({ node: n, rowGroups }: ComposedBlock, identity: Identity): string | null {
	const rows = n.content ?? []
	const head = rows[0]
	if (!head || rows.length < 2) return null
	if (n.type === 'box' && head.type === 'banner') {
		const kind = n.attrs?.kind
		if (kind === 'seeAlso' || kind === 'resources') {
			const entries = rows.slice(1)
			if (
				(kind === 'seeAlso' && entries.every(linkRow)) ||
				((entries.length === 1 || rowGroups) &&
					entries.every((r) => r.type === 'resourceList' && r.content?.length))
			) {
				const title = identity(head)
				return title ? JSON.stringify(['links', kind, entries[0]?.type, title]) : null
			}
		}
		// Considerations use bullets, actions use checks. The title and any
		// introduction must agree before comparing the items underneath.
		const first = rows.findIndex((r) => r.type === 'list')
		if (
			first < 1 ||
			!rows.every(
				(r) =>
					r.type === 'banner' ||
					r.type === 'paragraph' ||
					(r.type === 'list' && (r.attrs?.kind === 'check' || r.attrs?.kind === 'bullet')),
			)
		)
			return null
		const intro = rows.slice(0, first).map(identity)
		return intro.every(Boolean)
			? JSON.stringify(['list-box', kind, rows[first]?.attrs?.kind, intro])
			: null
	}
	if (n.type !== 'table' || !head.content?.every((c) => c.type === 'tableHeaderCell')) return null
	// A second header band can give different meanings to identical cells.
	if (rows.slice(1).some((r) => r.content?.every((c) => c.type === 'tableHeaderCell'))) return null
	const width = (row: JsonNode) =>
		(row.content ?? []).reduce((total, c) => total + Number(c.attrs?.colspan ?? 1), 0)
	const columns = width(head)
	if (
		!columns ||
		rows.some(
			(r) => width(r) !== columns || r.content?.some((c) => Number(c.attrs?.rowspan ?? 1) !== 1),
		)
	)
		return null
	const title = identity(head)
	return title ? JSON.stringify(['table', columns, title]) : null
}

/** Each resource list was split into fresh one-entry lists for comparison.
 * Put adjacent entries with the same sources back together before indexing
 * direct children of the box for the reader and the JSON API. */
function groupResources(rows: Row[]) {
	const result: Row[] = []
	for (const row of rows) {
		const last = result.at(-1)
		if (
			row.node.type === 'resourceList' &&
			last?.node.type === 'resourceList' &&
			samePathways(row.pathways, last.pathways)
		)
			last.node.content?.push(...(row.node.content ?? []))
		else result.push(row)
	}
	return result
}

function mergeBlock(a: ComposedBlock, b: ComposedBlock, identity: Identity): ComposedBlock {
	if (!a.rowGroups && identity(a.node) === identity(b.node))
		return { ...a, alsoIn: [...a.alsoIn, b.from] }
	// Each row remains a valid child of the original table or box. Source labels are
	// presentation, separate from the published words and their durable block ids.
	const headings = a.node.content?.filter((n) => n.type === 'banner').map(identity) ?? []
	function rowsOf(block: ComposedBlock) {
		let band = 0
		let inList = false
		let tail = false
		return (block.node.content ?? []).flatMap<Row>((node, i) => {
			const group = block.rowGroups?.find((g) => i >= g.start && i < g.start + g.count)
			const pathways = group?.pathways ?? [block.from, ...block.alsoIn]
			// A resource and its description are one item. Split only its list
			// wrapper for alignment, retaining the wrapper id on its first item.
			if (node.type === 'resourceList')
				return (node.content ?? []).map<Row>((item, j) => ({
					node: { ...(j ? { type: 'resourceList' } : node), content: [item] },
					key: identity(item),
					pathways,
				}))
			const key = identity(node)
			// Keep a new topic and everything it introduces with its source.
			// This includes flat paragraphs after a list in older migrations.
			if (node.type === 'banner') {
				if (!key || headings[band] !== key) tail = true
				band++
			}
			if (node.type === 'list') inList = true
			if (node.type === 'paragraph' && inList) tail = true
			return { node, key: !tail && key ? `${band}:${key}` : null, pathways }
		})
	}
	const aligned = combine(
		rowsOf(a),
		rowsOf(b),
		(r) => r.key,
		(x, y) => ({
			...x,
			pathways: [...x.pathways, ...y.pathways],
		}),
	)
	const rows = groupResources(aligned)
	return {
		...a,
		node: { ...a.node, content: rows.map((r) => r.node) },
		alsoIn: [],
		rowGroups: groupsOf(rows.map((r) => r.pathways)),
	}
}

function ownBlock(node: JsonNode, own: ReadonlySet<string>): boolean {
	const id = idOf(node)
	return (id !== null && own.has(id)) || !!node.content?.some((child) => ownBlock(child, own))
}

/**
 * The flat list schema stores each bullet as a separate block. An ordinary
 * list and its introductory sentence are one passage. Matching individual
 * bullets across different statements would detach them from their context.
 * Inside a labelled list box the shared heading provides that context.
 *
 * A publication record is likewise a unit. An identical line (a date, an
 * address) in the middle of two different records belongs with each record.
 */
function alignmentKeys(blocks: ComposedBlock[], identity: Identity, record: boolean) {
	const keys = new Map<ComposedBlock, string | null>()
	const bullet = (b?: ComposedBlock) => b?.node.type === 'list' && b.node.attrs?.kind !== 'check'
	for (let i = 0; i < blocks.length; ) {
		const first = blocks[i]
		if (!first) break
		let end = i + 1
		if (record) {
			while (blocks[end]?.from === first.from) end++
		} else if (
			bullet(first) ||
			(first.node.type === 'paragraph' && inlineText(first.node).trimEnd().endsWith(':'))
		) {
			while (blocks[end]?.from === first.from && bullet(blocks[end])) end++
		}
		if (end === i + 1) keys.set(first, rowKey(first, identity) ?? identity(first.node))
		else {
			const unit = blocks.slice(i, end)
			const words = unit.map((b) => identity(b.node))
			const key = words.every(Boolean) ? JSON.stringify(words) : null
			for (const [j, b] of unit.entries()) keys.set(b, key ? `${j}:${key}` : null)
		}
		i = end
	}
	return keys
}

function addContribution(
	blocks: ComposedBlock[],
	{ from, section }: Contribution,
	identity: Identity,
	variations: Variations,
): ComposedBlock[] {
	const record = section.address === 'preface/publication-details'
	const incoming: ComposedBlock[] = []
	const match = (n: JsonNode) => {
		const key = identity(n)
		return key ? blocks.find((b) => identity(b.node) === key) : undefined
	}
	for (const node of section.body?.content ?? []) {
		const block: ComposedBlock = {
			node,
			from,
			source: section.owned || ownBlock(node, section.own) ? 'pathway' : 'core',
			alsoIn: [],
			notes: [],
		}
		const id = idOf(node)
		const original = id ? section.copies.get(id) : undefined
		const base = original && match(original)
		if (base && id && identity(base.node) !== identity(node)) {
			base.notes.push({ from, kind: 'differs', text: section.copyNotes?.[id] ?? null })
			if (!record) {
				const copies = variations.get(base.notes) ?? []
				const key = identity(node)
				const same =
					key &&
					copies.find(
						(b) => b.from !== from && !b.alsoIn.includes(from) && identity(b.node) === key,
					)
				if (same) same.alsoIn.push(from)
				else copies.push(block)
				variations.set(base.notes, copies)
				continue
			}
		}
		incoming.push(block)
	}
	if (!blocks.length) return incoming
	const left = alignmentKeys(blocks, identity, record)
	const right = alignmentKeys(incoming, identity, record)
	const result = combine(
		blocks,
		incoming,
		(b) => left.get(b) ?? right.get(b) ?? null,
		(a, b) => mergeBlock(a, b, identity),
	)
	// Migrations sometimes replace a deleted block with an identical insertion.
	// Only call it omitted if this edition actually lacks the words.
	for (const leftOut of section.leftOut) {
		const key = identity(leftOut.node)
		if (!key || incoming.some((b) => identity(b.node) === key)) continue
		const base = result.find(
			(b) =>
				identity(b.node) === key &&
				!b.notes.some((n) => n.from === from && n.kind === 'not-relevant'),
		)
		base?.notes.push({ from, kind: 'not-relevant', text: leftOut.note })
	}
	return result
}

export function composeReading(
	cancer: ReadingInput,
	populations: readonly ReadingInput[],
	references: ReadonlyMap<string, string> = new Map(),
): ComposedSection[] {
	const cache = new WeakMap<JsonNode, string | null>()
	const sections = new Map<string, string>()
	const numbers = new Map<string, string | null>()
	for (const input of [cancer, ...populations]) {
		for (const { key, address, printedNumber } of input.sections) {
			if (key) sections.set(key, address)
			if (!numbers.has(address)) numbers.set(address, printedNumber)
			else if (numbers.get(address) !== printedNumber) numbers.set(address, null)
		}
	}
	const identity = (n: JsonNode) => {
		if (!cache.has(n)) cache.set(n, blockIdentity(n, references, sections, numbers))
		return cache.get(n) ?? null
	}
	const reading: ComposedSection[] = []
	for (const entries of outline(cancer, populations, identity)) {
		const first = entries[0]
		if (!first) continue
		const headings = entries.map(({ section, from }) => ({
			...headingOf(section),
			from,
			titleCitations: [
				...new Set((section.titleCitations ?? []).map((id) => references.get(id) ?? id)),
			],
		}))
		const variations: Variations = new Map()
		let aligned: ComposedBlock[] = []
		for (const entry of entries) aligned = addContribution(aligned, entry, identity, variations)
		// Keep explicit replacements next to the block their note qualifies (P-3).
		const blocks = aligned.flatMap((b) => [b, ...(variations.get(b.notes) ?? [])])
		for (const b of blocks) b.node = sharedCitations(b.node, references)
		const groups = groupsOf(
			blocks.map((b) =>
				b.rowGroups
					? headings
							.filter((h) => b.rowGroups?.some((g) => g.pathways.includes(h.from)))
							.map((h) => h.from)
					: [b.from, ...b.alsoIn],
			),
		)
		reading.push({
			section: headingOf(first.section),
			from: first.from,
			source: first.from === cancer.slug ? 'cancer' : 'population',
			headings,
			blocks,
			groups,
		})
	}
	return reading
}
