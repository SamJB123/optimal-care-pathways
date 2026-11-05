/**
 * The round trip's comparison (decision 159, T-6): the Word reader's model of a template
 * against its model of the CMS's export of that template, block by block by Word's own
 * ids, every difference listed by the paragraph or row it concerns.
 *
 * Both models are flattened into their items in reading order: each section's heading,
 * each paragraph (with its list marker when it is a list item), each table row, each
 * figure, each with the container it sits in (the row and cell, by the row's id). Items
 * are paired by Word id; an item that has no id on one side (a figure, a paragraph whose
 * id the CMS does not keep) is paired with the other side's unpaired item of the same
 * kind and the same words in the same section, else with the next unpaired item of its
 * kind after the same paired item. Then, for each pair, everything the model carries is
 * compared: the words; each character's formatting (bold, italic, underline, raised or
 * lowered, size, colour, shading, Word's named highlight, character style, link, note
 * marker); the paragraph's style, alignment and shading; the list marker; a row's cells,
 * their spans, header flags and fills, and where a table begins; a figure's name, file and
 * size; a heading's level, number and icon. Footnotes and endnotes are compared by their
 * number. Nothing is tolerated: every difference is reported, and the only thing that
 * excuses one is an explicit exception naming its paragraph, its kind and the decision it
 * rests on (export/round-trip-exceptions.ts).
 *
 * Two things are compared by what they mean rather than what they are called, because
 * the names are Word's bookkeeping and the export cannot keep them: an internal link by
 * the paragraph its bookmark is set in (a bookmark's name is a label Word makes up), and a
 * figure's file by its name within the package. Pure over the models.
 */

import type {
	Block,
	ExtractedDocument,
	Figure,
	Section,
	TextRun,
} from '#/template/extract/model.ts'

export type DifferenceKind =
	| 'missing'
	| 'extra'
	| 'id not kept'
	| 'order'
	| 'place'
	| 'text'
	| 'style'
	| 'alignment'
	| 'paragraph shading'
	| 'list marker'
	| 'heading'
	| 'row'
	| 'table'
	| 'figure'
	| `format: ${string}`
	| 'footnote'
	| 'endnote'

export interface Difference {
	/** The Word id of the paragraph or row (in the source) it concerns; for an item with
	 *  none, the id of the paired item before it with "+n"; for a note, "endnote n". */
	id: string
	kind: DifferenceKind
	/** What the source has, and what the export has. */
	detail: string
	/** The section it sits in, by its heading as printed in the source. */
	section: string
}

/** One step of where an item sits: a cell of a table row, or a list item. */
type Segment = { kind: 'cell'; row: Item; cell: number } | { kind: 'list' }

interface Item {
	type: 'heading' | 'paragraph' | 'row' | 'figure'
	id: string | null
	/** The section it sits in, by heading id (or '' before the first heading). */
	section: string
	sectionTitle: string
	/** The rows and cells it sits in, and its list depth, outermost first. */
	path: Segment[]
	props: Record<string, string>
	runs: TextRun[]
	/** Its order in the document. */
	index: number
}

/** Where an item sits, written out, each row by the name `rowName` gives it. */
const placeOf = (path: readonly Segment[], rowName: (row: Item) => string): string =>
	path
		.map((s) => (s.kind === 'list' ? 'list>' : `row ${rowName(s.row)} cell ${s.cell + 1}>`))
		.join('') || 'the body'

const plain = (runs: readonly TextRun[]) => runs.map((r) => r.text).join('')
const short = (text: string, max = 80) => {
	const one = text.replace(/\s+/g, ' ').trim()
	return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

/** Each bookmark's paragraph: the paragraph it is set in, a heading's for its own. */
function landings(model: ExtractedDocument): Map<string, string> {
	const out = new Map<string, string>()
	const fromBlocks = (blocks: Block[], seen: Set<string>) => {
		for (const b of blocks) {
			if (b.kind === 'paragraph')
				for (const a of b.anchors ?? []) {
					seen.add(a)
					if (b.paraId && !out.has(a)) out.set(a, b.paraId)
				}
			else if (b.kind === 'list') for (const item of b.items) fromBlocks(item.blocks, seen)
			else if (b.kind === 'table')
				for (const row of b.rows) for (const cell of row.cells) fromBlocks(cell.blocks, seen)
		}
	}
	const visit = (sections: Section[]) => {
		for (const s of sections) {
			const inBlocks = new Set<string>()
			fromBlocks(s.blocks, inBlocks)
			for (const a of s.anchors ?? [])
				if (!inBlocks.has(a) && s.paraId && !out.has(a)) out.set(a, s.paraId)
			visit(s.children)
		}
	}
	fromBlocks(model.front, new Set())
	visit(model.sections)
	return out
}

/** The model's items in reading order. */
function itemsOf(model: ExtractedDocument): Item[] {
	const items: Item[] = []
	const push = (item: Omit<Item, 'index'>) => items.push({ ...item, index: items.length })
	const figureProps = (f: Figure): Record<string, string> => ({
		name: f.alt,
		file: (f.media ?? '').split('/').pop() ?? '',
		size: f.bbox ? `${f.bbox[2]}×${f.bbox[3]}pt` : '',
	})
	const blocks = (list: Block[], at: { section: string; title: string; path: Segment[] }) => {
		for (const b of list) {
			if (b.kind === 'paragraph')
				push({
					type: 'paragraph',
					id: b.paraId ?? null,
					section: at.section,
					sectionTitle: at.title,
					path: at.path,
					props: {
						style: b.style ?? '',
						alignment: b.align,
						'paragraph shading': b.background ?? '',
					},
					runs: b.runs,
				})
			else if (b.kind === 'figure')
				push({
					type: 'figure',
					id: null,
					section: at.section,
					sectionTitle: at.title,
					path: at.path,
					props: figureProps(b),
					runs: [],
				})
			else if (b.kind === 'list') {
				const depth = at.path.filter((s) => s.kind === 'list').length
				for (const item of b.items) {
					const start = items.length
					blocks(item.blocks, { ...at, path: [...at.path, { kind: 'list' }] })
					// The marker is the item's first paragraph's.
					const first = items.slice(start).find((x) => x.type === 'paragraph')
					if (first)
						first.props['list marker'] = `${item.label} (${item.marker}, level ${depth + 1})`
				}
			} else
				b.rows.forEach((row, r) => {
					const rowItem: Omit<Item, 'index'> = {
						type: 'row',
						id: row.paraId ?? null,
						section: at.section,
						sectionTitle: at.title,
						path: at.path,
						props: {
							cells: row.cells
								.map((c) =>
									[
										c.header ? 'header' : 'cell',
										c.colSpan > 1 ? `spans ${c.colSpan} columns` : '',
										c.rowSpan > 1 ? `spans ${c.rowSpan} rows` : '',
										c.background ? `fill ${c.background}` : '',
									]
										.filter(Boolean)
										.join(' '),
								)
								.join(' | '),
							table: r === 0 ? `begins a table${b.border ? ` bordered ${b.border}` : ''}` : '',
						},
						runs: [],
					}
					push(rowItem)
					const pushed = items[items.length - 1] as Item
					row.cells.forEach((cell, c) => {
						blocks(cell.blocks, {
							...at,
							path: [...at.path, { kind: 'cell', row: pushed, cell: c }],
						})
					})
				})
		}
	}
	blocks(model.front, { section: '', title: '(before the first heading)', path: [] })
	const sections = (list: Section[]) => {
		for (const s of list) {
			const title = short(s.headingText, 60)
			push({
				type: 'heading',
				id: s.paraId ?? null,
				section: s.paraId ?? s.id,
				sectionTitle: title,
				path: [],
				props: {
					heading: `level ${s.level}${s.number ? `, number ${s.number}` : ''}${s.icon ? `, icon ${s.icon.alt} (${(s.icon.media ?? '').split('/').pop()})` : ''}`,
				},
				runs: s.heading,
			})
			blocks(s.blocks, { section: s.paraId ?? s.id, title, path: [] })
			sections(s.children)
		}
	}
	sections(model.sections)
	return items
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

const FORMATS = [
	'bold',
	'italic',
	'underline',
	'raised',
	'lowered',
	'size',
	'colour',
	'shading',
	'highlight',
	'character style',
	'link',
	'note',
] as const

type Signature = Record<(typeof FORMATS)[number], string>

function signature(r: TextRun, landing: Map<string, string>, model: ExtractedDocument): Signature {
	const link = r.link
	return {
		bold: r.bold ? 'bold' : 'not bold',
		italic: r.italic ? 'italic' : 'not italic',
		underline: r.underline ? 'underlined' : 'not underlined',
		raised: r.superscript ? 'raised' : 'not raised',
		lowered: r.subscript ? 'lowered' : 'not lowered',
		size: `${r.size}pt`,
		colour: r.colour,
		// The fill behind the run less Word's highlight, which is compared by its name.
		shading: r.highlight ? 'none' : (r.background ?? 'none'),
		highlight: r.highlight ?? 'none',
		'character style': r.charStyle ?? 'none',
		link: !link
			? 'none'
			: 'url' in link
				? link.url
				: 'anchor' in link
					? `the paragraph ${landing.get(link.anchor) ?? `of an unknown bookmark ${link.anchor}`}`
					: `page ${link.page}`,
		note:
			r.footnote !== null
				? `footnote ${model.footnotes[r.footnote]?.label ?? '?'}`
				: r.endnote !== null
					? `endnote ${r.endnote}`
					: 'none',
	}
}

/** The characters of two texts paired where they are the same: the common start and end,
 *  and the middle by the longest common subsequence where it is small enough to align. */
function align(a: string, b: string): [number, number][] {
	const pairs: [number, number][] = []
	let start = 0
	while (start < a.length && start < b.length && a[start] === b[start]) {
		pairs.push([start, start])
		start++
	}
	let endA = a.length
	let endB = b.length
	const tail: [number, number][] = []
	while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
		endA--
		endB--
		tail.unshift([endA, endB])
	}
	const n = endA - start
	const m = endB - start
	if (n > 0 && m > 0 && n * m <= 4_000_000) {
		const table: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
		for (let i = n - 1; i >= 0; i--)
			for (let j = m - 1; j >= 0; j--)
				(table[i] as Uint16Array)[j] =
					a[start + i] === b[start + j]
						? ((table[i + 1] as Uint16Array)[j + 1] as number) + 1
						: Math.max(
								(table[i + 1] as Uint16Array)[j] as number,
								(table[i] as Uint16Array)[j + 1] as number,
							)
		let i = 0
		let j = 0
		while (i < n && j < m) {
			if (a[start + i] === b[start + j]) {
				pairs.push([start + i, start + j])
				i++
				j++
			} else if (
				((table[i + 1] as Uint16Array)[j] as number) >= ((table[i] as Uint16Array)[j + 1] as number)
			)
				i++
			else j++
		}
	}
	return [...pairs, ...tail]
}

/** What changed between two texts: the words around the change, and the change. */
function textChange(a: string, b: string): string {
	let start = 0
	while (start < a.length && start < b.length && a[start] === b[start]) start++
	let endA = a.length
	let endB = b.length
	while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
		endA--
		endB--
	}
	const before = a.slice(Math.max(0, start - 30), start)
	const after = a.slice(endA, endA + 30)
	const show = (s: string) => JSON.stringify(s)
	return `${start > 30 ? '…' : ''}${before}[${show(a.slice(start, endA))} → ${show(b.slice(start, endB))}]${after}${endA + 30 < a.length ? '…' : ''}`
}

function compareRuns(
	a: readonly TextRun[],
	b: readonly TextRun[],
	ctx: {
		landA: Map<string, string>
		landB: Map<string, string>
		modelA: ExtractedDocument
		modelB: ExtractedDocument
	},
	report: (kind: DifferenceKind, detail: string) => void,
) {
	const textA = plain(a)
	const textB = plain(b)
	if (textA !== textB) report('text', textChange(textA, textB))
	const charsOf = (runs: readonly TextRun[], land: Map<string, string>, model: ExtractedDocument) =>
		runs.flatMap((r) => {
			const sig = signature(r, land, model)
			return Array.from({ length: r.text.length }, () => sig)
		})
	const sigA = charsOf(a, ctx.landA, ctx.modelA)
	const sigB = charsOf(b, ctx.landB, ctx.modelB)
	const pairs = align(textA, textB)
	for (const format of FORMATS) {
		let span: { from: number; to: number; was: string; now: string } | null = null
		const flush = () => {
			if (span)
				report(
					`format: ${format}`,
					`${JSON.stringify(short(textA.slice(span.from, span.to + 1), 60))}: ${span.was} → ${span.now}`,
				)
			span = null
		}
		for (const [i, j] of pairs) {
			const was = sigA[i]?.[format] ?? ''
			const now = sigB[j]?.[format] ?? ''
			if (was === now) {
				flush()
				continue
			}
			// Whitespace carries no colour or weight a reader sees; a difference on a space
			// alone is still a difference, and is reported with its neighbours.
			if (span && span.was === was && span.now === now && span.to >= i - 1) span.to = i
			else {
				flush()
				span = { from: i, to: i, was, now }
			}
		}
		flush()
	}
}

// ---------------------------------------------------------------------------
// The comparison
// ---------------------------------------------------------------------------

const normal = (text: string) => text.replace(/\s+/g, ' ').trim()

export function compareModels(
	source: ExtractedDocument,
	exported: ExtractedDocument,
): Difference[] {
	const out: Difference[] = []
	const itemsA = itemsOf(source)
	const itemsB = itemsOf(exported)
	const ctx = {
		landA: landings(source),
		landB: landings(exported),
		modelA: source,
		modelB: exported,
	}

	// Pair by Word id (a heading and a paragraph share Word's ids; rows have their own).
	const keyOf = (item: Item, seen: Map<string, number>) => {
		if (!item.id) return null
		const base = `${item.type === 'row' ? 'row' : 'p'}:${item.id}`
		const n = (seen.get(base) ?? 0) + 1
		seen.set(base, n)
		return n === 1 ? base : `${base}#${n}`
	}
	const seenA = new Map<string, number>()
	const seenB = new Map<string, number>()
	const keysA = itemsA.map((i) => keyOf(i, seenA))
	const byKeyB = new Map<string, Item>()
	itemsB.forEach((i) => {
		const k = keyOf(i, seenB)
		if (k) byKeyB.set(k, i)
	})
	const pairOf = new Map<Item, Item>()
	const paired = new Set<Item>()
	itemsA.forEach((a, n) => {
		const k = keysA[n]
		const b = k ? byKeyB.get(k) : undefined
		if (b) {
			pairOf.set(a, b)
			paired.add(b)
		}
	})

	// An item without its id on one side: the same kind with the same words in the same
	// section, else the next unpaired of its kind after the same paired item.
	const sectionPair = new Map<string, string>()
	for (const [a, b] of pairOf) if (a.type === 'heading') sectionPair.set(a.section, b.section)
	const label = (a: Item): string => {
		if (a.id) return a.id
		const before = itemsA
			.slice(0, a.index)
			.reverse()
			.find((x) => x.id)
		const offset = before ? a.index - before.index : a.index + 1
		return `${before?.id ?? 'start'}+${offset}`
	}
	for (const a of itemsA) {
		if (pairOf.has(a)) continue
		const words = normal(plain(a.runs))
		const section = sectionPair.get(a.section) ?? a.section
		const candidate = itemsB.find(
			(b) =>
				!paired.has(b) &&
				!b.id &&
				b.type === a.type &&
				b.section === section &&
				(a.type === 'figure'
					? b.props.file === a.props.file
					: words !== '' && normal(plain(b.runs)) === words),
		)
		if (candidate) {
			pairOf.set(a, candidate)
			paired.add(candidate)
		}
	}
	// A row whose id the export does not keep: the export's row that holds what was paired
	// from it.
	const innermostRow = (item: Item): Item | null => {
		for (let k = item.path.length - 1; k >= 0; k--) {
			const s = item.path[k]
			if (s?.kind === 'cell') return s.row
		}
		return null
	}
	const childrenOf = new Map<Item, Item[]>()
	for (const item of itemsA) {
		const row = innermostRow(item)
		if (row) childrenOf.set(row, [...(childrenOf.get(row) ?? []), item])
	}
	for (const a of itemsA) {
		if (a.type !== 'row' || pairOf.has(a)) continue
		for (const child of childrenOf.get(a) ?? []) {
			const b = pairOf.get(child)
			const row = b ? innermostRow(b) : null
			if (row && !paired.has(row)) {
				pairOf.set(a, row)
				paired.add(row)
				break
			}
		}
	}
	// What is left unpaired of a kind after the same paired item, in order.
	const anchorA = (a: Item) =>
		itemsA
			.slice(0, a.index)
			.reverse()
			.find((x) => pairOf.has(x) && x.id)
	for (const a of itemsA) {
		if (pairOf.has(a) || a.id) continue
		const anchor = anchorA(a)
		const from = anchor ? (pairOf.get(anchor)?.index ?? -1) : -1
		const candidate = itemsB.find(
			(b) => b.index > from && !paired.has(b) && !b.id && b.type === a.type,
		)
		const nextPaired = itemsB.find((b) => b.index > from && paired.has(b) && b.id)
		if (candidate && (!nextPaired || candidate.index < nextPaired.index)) {
			pairOf.set(a, candidate)
			paired.add(candidate)
		}
	}

	const report = (a: Item | null, b: Item | null, kind: DifferenceKind, detail: string) =>
		out.push({
			id: a ? label(a) : `export ${b?.id ?? `+${b?.index ?? '?'}`}`,
			kind,
			detail,
			section: a?.sectionTitle ?? b?.sectionTitle ?? '',
		})
	const describe = (i: Item) =>
		i.type === 'row'
			? `row (${i.props.cells})`
			: i.type === 'figure'
				? `figure ${i.props.name} (${i.props.file})`
				: `${i.type} ${JSON.stringify(short(plain(i.runs)))}`
	const sectionOfB = new Map<string, string>()
	for (const [a, b] of pairOf) if (a.type === 'heading') sectionOfB.set(b.section, a.section)
	// The export's rows by the source rows they were paired with: where an item sits is the
	// same when it sits in the same cell of the paired row.
	const fromB = new Map<Item, Item>()
	for (const [a, b] of pairOf) fromB.set(b, a)
	const nameA = (row: Item) => row.id ?? '?'
	const nameB = (row: Item) => {
		const a = fromB.get(row)
		return a ? nameA(a) : `(not the source's${row.id ? ` ${row.id}` : ''})`
	}

	for (const a of itemsA) {
		const b = pairOf.get(a)
		if (!b) {
			report(a, null, 'missing', describe(a))
			continue
		}
		if (a.id && !b.id) report(a, b, 'id not kept', describe(a))
		if ((sectionOfB.get(b.section) ?? b.section) !== a.section)
			report(a, b, 'place', `in “${a.sectionTitle}” → in “${b.sectionTitle}”`)
		const placeA = placeOf(a.path, nameA)
		const placeB = placeOf(b.path, nameB)
		if (placeA !== placeB) report(a, b, 'place', `${placeA} → ${placeB}`)
		for (const key of new Set([...Object.keys(a.props), ...Object.keys(b.props)])) {
			const was = a.props[key] ?? ''
			const now = b.props[key] ?? ''
			if (was === now) continue
			const kind: DifferenceKind =
				key === 'cells'
					? 'row'
					: key === 'name' || key === 'file' || key === 'size'
						? 'figure'
						: (key as DifferenceKind)
			report(
				a,
				b,
				kind,
				`${key === 'cells' || kind === 'figure' ? `${key}: ` : ''}${was || '(none)'} → ${now || '(none)'}`,
			)
		}
		compareRuns(a.runs, b.runs, ctx, (kind, detail) => report(a, b, kind, detail))
	}
	for (const b of itemsB) if (!paired.has(b)) report(null, b, 'extra', describe(b))

	// Order: the paired items that do not keep their place among the others.
	const sequence = itemsA
		.filter((a) => pairOf.has(a))
		.map((a) => ({ a, at: pairOf.get(a)?.index ?? 0 }))
	const kept = longestIncreasing(sequence.map((s) => s.at))
	sequence.forEach((s, n) => {
		if (!kept.has(n))
			report(s.a, pairOf.get(s.a) ?? null, 'order', `${describe(s.a)} is written elsewhere`)
	})

	// The notes, by number.
	const count = Math.max(source.endnotes.length, exported.endnotes.length)
	for (let n = 0; n < count; n++) {
		const a = source.endnotes[n]
		const b = exported.endnotes[n]
		const id = `endnote ${a?.number ?? b?.number ?? n + 1}`
		const push = (kind: DifferenceKind, detail: string) =>
			out.push({ id, kind, detail, section: '(endnotes)' })
		if (!a || !b)
			push(
				'endnote',
				a ? `${short(plain(a.runs))} → (none)` : `(none) → ${short(plain(b?.runs ?? []))}`,
			)
		else
			compareRuns(a.runs, b.runs, ctx, (kind, detail) =>
				push(kind === 'text' ? 'endnote' : kind, kind === 'text' ? `text: ${detail}` : detail),
			)
	}
	const notes = Math.max(source.footnotes.length, exported.footnotes.length)
	for (let n = 0; n < notes; n++) {
		const a = source.footnotes[n]
		const b = exported.footnotes[n]
		const id = `footnote ${a?.label ?? b?.label ?? n + 1}`
		const push = (kind: DifferenceKind, detail: string) =>
			out.push({ id, kind, detail, section: '(footnotes)' })
		const runs = (f: typeof a) =>
			(f?.blocks ?? []).flatMap((x) => (x.kind === 'paragraph' ? x.runs : [])) as TextRun[]
		if (!a || !b) push('footnote', a ? `${a.label} → (none)` : `(none) → ${b?.label}`)
		else {
			if (a.label !== b.label) push('footnote', `label ${a.label} → ${b.label}`)
			compareRuns(runs(a), runs(b), ctx, (kind, detail) =>
				push(kind === 'text' ? 'footnote' : kind, kind === 'text' ? `text: ${detail}` : detail),
			)
		}
	}
	return out
}

/** The positions of a longest increasing run of the numbers given. */
function longestIncreasing(values: number[]): Set<number> {
	const tails: number[] = []
	const tailAt: number[] = []
	const previous: number[] = []
	values.forEach((v, i) => {
		let lo = 0
		let hi = tails.length
		while (lo < hi) {
			const mid = (lo + hi) >> 1
			if ((tails[mid] as number) < v) lo = mid + 1
			else hi = mid
		}
		tails[lo] = v
		tailAt[lo] = i
		previous[i] = lo > 0 ? (tailAt[lo - 1] as number) : -1
	})
	const out = new Set<number>()
	for (let i = tailAt[tails.length - 1] ?? -1; i >= 0; i = previous[i] ?? -1) out.add(i)
	return out
}

/** Differences grouped by kind, each with every paragraph it concerns: the listing the
 *  round trip prints. */
export function listing(differences: readonly Difference[]): string {
	const byKind = new Map<string, Difference[]>()
	for (const d of differences) byKind.set(d.kind, [...(byKind.get(d.kind) ?? []), d])
	return [...byKind.entries()]
		.sort((x, y) => y[1].length - x[1].length)
		.map(
			([kind, list]) =>
				`${kind} (${list.length})\n${list.map((d) => `  ${d.id}  [${d.section}]  ${d.detail}`).join('\n')}`,
		)
		.join('\n\n')
}
