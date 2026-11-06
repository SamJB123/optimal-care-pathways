/**
 * A section's notes (decision 177): the template's instructions to the people who write a
 * pathway, kept beside the section's body instead of inside it. Each note is anchored by
 * block id to what it governs:
 *   - the block after it,
 *   - or the one before it when it ends its container,
 *   - or its container when it is alone in it,
 *   - or, walking out, the same for the container, else the whole section (anchor null).
 * That is the rule the margin highlight already followed. A prompt written inside a
 * sentence ("<Optional>", "<delete if not relevant>") is an `inline` note on its block,
 * and its words leave the text.
 *
 * Pure over the JSON. The extraction is the seed's (template bodies as Word gives them,
 * and any body written before 177); the margin, the gate and the exports read the notes.
 */

import { Fragment } from '@prosekit/pm/model'
import { withoutGuidance } from './publish.ts'
import { contentSchema, guidanceAttrsOf, type JsonNode } from './schema.ts'

export interface SectionNote {
	/** Stable within its section: what a tick names. */
	id: string
	/** The block it governs, by id; null for the whole section. */
	anchor: string | null
	/** Where it stood against that block: before it, after it, or inside it. */
	at: 'before' | 'after' | 'in'
	/** A prompt written inside the block's own text. */
	inline?: true
	/** Where an inline prompt stood in its block: before the `offset`-th unit of the
	 *  block's words as they read without it (a character, or an atom, each one, as
	 *  ProseMirror counts), and the words that left the sentence there as they were, their
	 *  marks and the spaces that went with them included. Printing the template as written
	 *  puts them back (withNotes). */
	stood?: { offset: number; content: JsonNode[] }
	/** Its words, as blocks (paragraphs, lists). */
	content: JsonNode[]
	/** Ticked by a drafter: the note folds, and the publish gate stops warning of it. */
	done?: boolean
	doneBy?: string
	doneAt?: number
}

/** A place a note may anchor to, in the order the rule tries them. */
interface Candidate {
	id: string
	at: SectionNote['at']
}

const isInstruction = (node: JsonNode): boolean =>
	node.type === 'text' && (node.marks?.some((m) => m.type === 'instruction') ?? false)

const blockIdOf = (node: JsonNode | undefined): string | null =>
	typeof node?.attrs?.blockId === 'string' ? node.attrs.blockId : null

const hasWords = (content: readonly JsonNode[]): boolean =>
	content.some((n) =>
		n.type === 'text' ? /[\p{L}\p{N}]/u.test(n.text ?? '') : n.type !== 'hardBreak',
	)

/** Closing punctuation and spaces: what follows a prompt and goes with it. */
const PUNCTUATION = /^[\s.,;:!?)\]’”]*$/

/** A place the prompts of a sentence left: its offset in the words that stayed (as
 *  ProseMirror counts: a character, or an atom, each one), the words that left there as
 *  they were, and which of the sentence's nodes were prompts in it. */
interface Site {
	offset: number
	content: JsonNode[]
	prompts: Set<number>
}

const sameMarks = (a: JsonNode, b: JsonNode): boolean =>
	JSON.stringify(a.marks ?? []) === JSON.stringify(b.marks ?? [])

/** Where `kept` stands in `text` with nothing but spaces either side of it, or -1. */
function keptAt(text: string, kept: string): number {
	for (let at = 0; at + kept.length <= text.length && /^\s*$/.test(text.slice(0, at)); at++)
		if (text.startsWith(kept, at) && /^\s*$/.test(text.slice(at + kept.length))) return at
	return -1
}

/**
 * Where the prompts of a sentence stood, from the sentence before (`was`) and after
 * (`is`) they left it. Leaving takes the prompts and spaces only, node by node and in
 * order: each node of `is` is the next of `was` that is no prompt, with its marks, less
 * spaces at either end, and every node of `was` it is not left. What left side by side
 * is one place. Null when `is` is not `was` less such things.
 */
function sitesOf(was: readonly JsonNode[], is: readonly JsonNode[]): Site[] | null {
	const sites: Site[] = []
	let site: Site | null = null
	let offset = 0
	let j = 0
	const leave = (piece: JsonNode, k: number) => {
		if (!site) {
			site = { offset, content: [], prompts: new Set() }
			sites.push(site)
		}
		if (isInstruction(piece)) site.prompts.add(k)
		site.content.push(piece)
	}
	const stay = (size: number) => {
		j++
		offset += size
		site = null
	}
	for (const [k, n] of was.entries()) {
		const next = is[j]
		if (isInstruction(n)) leave(structuredClone(n), k)
		else if (n.type !== 'text') {
			if (next?.type !== n.type) return null
			stay(1)
		} else {
			const text = n.text ?? ''
			const kept = next?.type === 'text' && sameMarks(next, n) ? (next.text ?? '') : ''
			const at = kept ? keptAt(text, kept) : -1
			if (at < 0) {
				if (text.trim() !== '') return null
				leave(structuredClone(n), k)
				continue
			}
			if (at > 0) leave({ ...structuredClone(n), text: text.slice(0, at) }, k)
			stay(kept.length)
			const trail = text.slice(at + kept.length)
			if (trail) leave({ ...structuredClone(n), text: trail }, k)
		}
	}
	return j === is.length ? sites : null
}

/** Inline content split at an offset (as ProseMirror counts it); null past its end. */
function splitAt(
	content: readonly JsonNode[],
	offset: number,
): { before: JsonNode[]; after: JsonNode[] } | null {
	const before: JsonNode[] = []
	let left = offset
	for (const [i, n] of content.entries()) {
		const size = n.type === 'text' ? (n.text ?? '').length : 1
		if (left >= size) {
			before.push(n)
			left -= size
			continue
		}
		if (left === 0) return { before, after: content.slice(i) }
		const text = n.text ?? ''
		return {
			before: [...before, { ...n, text: text.slice(0, left) }],
			after: [{ ...n, text: text.slice(left) }, ...content.slice(i + 1)],
		}
	}
	return left === 0 ? { before, after: [] } : null
}

/**
 * The body without its guidance and instructions, and the notes they become. `idOf` names
 * the i-th note of the section (stable inputs only, as block ids are).
 */
export function extractNotes(
	body: JsonNode,
	idOf: (index: number) => string,
): { body: JsonNode; notes: SectionNote[] } {
	const found: { note: Omit<SectionNote, 'id' | 'anchor' | 'at'>; candidates: Candidate[] }[] = []
	/** The inline prompts found: their note, the block they sat in, the node they start at. */
	const prompts: { index: number; block: JsonNode; start: number }[] = []

	/** Where a node at `i` among `siblings` of the containers `path` (innermost last) may
	 *  anchor: the siblings after it, before it, the container, then outward. */
	const candidatesAt = (path: JsonNode[], siblings: JsonNode[], i: number): Candidate[] => {
		const out: Candidate[] = []
		for (const next of siblings.slice(i + 1)) {
			const id = blockIdOf(next)
			if (id) out.push({ id, at: 'before' })
		}
		for (const prev of siblings.slice(0, i).reverse()) {
			const id = blockIdOf(prev)
			if (id) out.push({ id, at: 'after' })
		}
		const container = path.at(-1)
		const id = blockIdOf(container)
		if (id) out.push({ id, at: 'in' })
		if (path.length > 1 && container) {
			const outer = path.at(-2)
			const outerSiblings = outer?.content ?? []
			out.push(...candidatesAt(path.slice(0, -1), outerSiblings, outerSiblings.indexOf(container)))
		}
		return out
	}

	const visit = (node: JsonNode, path: JsonNode[]) => {
		const children = node.content ?? []
		const inside = [...path, node]
		children.forEach((child, i) => {
			if (child.type === 'guidance') {
				const { done, doneBy, doneAt } = guidanceAttrsOf(child.attrs ?? {})
				// Guidance blocks side by side are one note (an instruction list the mapper
				// wrote an item at a time, in a Find out more box).
				const last = found.at(-1)
				if (children[i - 1]?.type === 'guidance' && last && !last.note.inline) {
					last.note.content = [...last.note.content, ...(child.content ?? [])]
					return
				}
				found.push({
					note: {
						content: child.content ?? [],
						...(done ? { done, doneBy, doneAt } : {}),
					},
					candidates: candidatesAt(inside, children, i),
				})
				return
			}
			const inline = child.content ?? []
			if (inline.some(isInstruction)) {
				// The prompts in a sentence, each run of them one note.
				const words = inline.filter((n) => !isInstruction(n))
				const whole = !hasWords(
					words.filter((n) => !(n.type === 'text' && PUNCTUATION.test(n.text ?? ''))),
				)
				const runs: JsonNode[][] = []
				/** The node each run starts at. */
				const starts: number[] = []
				let run: JsonNode[] | null = null
				for (const [k, n] of inline.entries()) {
					if (isInstruction(n)) {
						const text: JsonNode = {
							...n,
							marks: (n.marks ?? []).filter((m) => m.type !== 'instruction'),
						}
						if (!text.marks?.length) delete text.marks
						if (run) run.push(text)
						else {
							run = [text]
							runs.push(run)
							starts.push(k)
						}
					} else if (!(n.type === 'text' && /^\s*$/.test(n.text ?? ''))) run = null
				}
				const own = blockIdOf(child)
				// A prompt that was the whole paragraph keeps where it was read from (its Word
				// paragraph, decision 175) and its alignment: it is that paragraph.
				const kept: Record<string, string> = {}
				for (const key of ['source', 'textAlign'] as const) {
					const value = child.attrs?.[key]
					if (whole && typeof value === 'string') kept[key] = value
				}
				for (const [nth, r] of runs.entries()) {
					// Where a prompt in a sentence that stays stood, found once the sentence reads
					// without it (below).
					if (!whole && own)
						prompts.push({ index: found.length, block: child, start: starts[nth] ?? -1 })
					found.push({
						note: {
							...(whole ? {} : { inline: true as const }),
							content: [
								Object.keys(kept).length > 0
									? { type: 'paragraph', attrs: kept, content: r }
									: { type: 'paragraph', content: r },
							],
						},
						// A prompt in a sentence that stays is its block's; one that was the
						// whole sentence goes with it, and anchors as guidance does.
						candidates: !whole && own ? [{ id: own, at: 'in' }] : candidatesAt(inside, children, i),
					})
				}
				return
			}
			visit(child, inside)
		})
	}
	visit(body, [])

	const clean = withoutGuidance(body)
	const kept = new Map<string, JsonNode>()
	const collect = (node: JsonNode) => {
		const id = blockIdOf(node)
		if (id) kept.set(id, node)
		for (const c of node.content ?? []) collect(c)
	}
	collect(clean)
	// Each inline prompt's place: the sentence as it was against the sentence as it stays.
	const sitesIn = new Map<JsonNode, Site[] | null>()
	const placed = new Set<Site>()
	for (const { index, block, start } of prompts) {
		const stays = kept.get(blockIdOf(block) ?? '')
		if (!stays) continue
		if (!sitesIn.has(block)) sitesIn.set(block, sitesOf(block.content ?? [], stays.content ?? []))
		const site = sitesIn.get(block)?.find((s) => s.prompts.has(start) && !placed.has(s))
		const entry = found[index]
		if (!site || !entry) continue
		placed.add(site)
		entry.note.stood = { offset: site.offset, content: site.content }
	}
	const notes = found.map(({ note, candidates }, index): SectionNote => {
		const anchor = candidates.find((c) => kept.has(c.id))
		return { id: idOf(index), anchor: anchor?.id ?? null, at: anchor?.at ?? 'in', ...note }
	})
	return { body: clean, notes }
}

/**
 * The body with its notes put back where they stood, as guidance blocks, and each inline
 * prompt back in its sentence: what an export prints when it prints the template as
 * written (its Word file). Where a container may not hold a guidance block beside the
 * anchor (a list of entries), the note goes beside the container.
 */
export function withNotes(body: JsonNode, notes: readonly SectionNote[]): JsonNode {
	const guidanceOf = (n: SectionNote): JsonNode => ({
		type: 'guidance',
		attrs: { ...guidanceAttrsOf({ done: n.done, doneBy: n.doneBy, doneAt: n.doneAt }) },
		content: n.content,
	})
	const fits = (container: JsonNode, content: JsonNode[]): boolean => {
		const type = contentSchema.nodes[container.type]
		return !type || type.validContent(Fragment.fromJSON(contentSchema, content))
	}
	/** Insert beside the block `anchor` within `node`; true when placed. */
	const place = (node: JsonNode, anchor: string, note: JsonNode, after: boolean): boolean => {
		const children = node.content ?? []
		const at = children.findIndex((c) => blockIdOf(c) === anchor)
		if (at >= 0) {
			const content = [...children]
			content.splice(after ? at + 1 : at, 0, note)
			if (!fits(node, content)) return false
			node.content = content
			return true
		}
		for (const child of children) {
			if (!child.content) continue
			if (place(child, anchor, note, after)) return true
			// The anchor is inside this child, which cannot hold a note beside it: the
			// note goes beside the child instead.
			if (contains(child, anchor)) {
				const content = [...children]
				content.splice(content.indexOf(child) + (after ? 1 : 0), 0, note)
				if (fits(node, content)) {
					node.content = content
					return true
				}
				return false
			}
		}
		return false
	}
	const contains = (node: JsonNode, anchor: string): boolean =>
		blockIdOf(node) === anchor || (node.content ?? []).some((c) => contains(c, anchor))
	/** A note that stood in its container (alone in it) goes back at the container's end. */
	const placeIn = (node: JsonNode, anchor: string, note: JsonNode): boolean => {
		if (blockIdOf(node) === anchor) {
			const content = [...(node.content ?? []), note]
			if (!node.content || !fits(node, content)) return false
			node.content = content
			return true
		}
		return (node.content ?? []).some((c) => placeIn(c, anchor, note))
	}
	/** An inline prompt back in its block's words, where it stood. */
	const putBack = (node: JsonNode, anchor: string, stood: NonNullable<SectionNote['stood']>) => {
		if (blockIdOf(node) === anchor) {
			if (!contentSchema.nodes[node.type]?.isTextblock) return false
			const split = splitAt(node.content ?? [], stood.offset)
			if (!split) return false
			node.content = [...split.before, ...structuredClone(stood.content), ...split.after]
			return true
		}
		return (node.content ?? []).some((c): boolean => putBack(c, anchor, stood))
	}
	const out: JsonNode = structuredClone(body)
	const top: JsonNode[] = []
	// Inline prompts first, the last in a block first, so each offset still reads against
	// the block's words without them.
	const back = new Set<SectionNote>()
	for (const n of [...notes].sort((a, b) => (b.stood?.offset ?? 0) - (a.stood?.offset ?? 0)))
		if (n.inline && n.stood && n.anchor !== null && putBack(out, n.anchor, n.stood)) back.add(n)
	for (const n of notes) {
		if (back.has(n)) continue
		const note = guidanceOf(n)
		if (n.anchor !== null && n.at === 'in' && !n.inline && placeIn(out, n.anchor, note)) continue
		if (n.anchor === null || !place(out, n.anchor, note, n.at === 'after')) top.push(note)
	}
	return top.length > 0 ? { ...out, content: [...top, ...(out.content ?? [])] } : out
}

/** A note's words as plain paragraphs (lists as their items), for the margin and search. */
export function noteParagraphs(note: SectionNote): string[] {
	const textOf = (node: JsonNode): string =>
		node.type === 'text' ? (node.text ?? '') : (node.content ?? []).map(textOf).join('')
	return note.content
		.flatMap((block) =>
			block.type === 'list' ? (block.content ?? []).map(textOf) : [textOf(block)],
		)
		.map((t) => t.replace(/\s+/g, ' ').trim())
		.filter((t) => t.length > 0)
}

/** How many of a section's notes still wait for a drafter: the guidance ones, not ticked.
 *  An inline prompt asks nothing to be ticked. */
export const openNotesIn = (notes: readonly SectionNote[] | null | undefined): number =>
	(notes ?? []).filter((n) => !n.inline && !n.done).length

/** Notes as stored: JSON, validated at the edge. */
export function parseNotes(json: unknown): SectionNote[] {
	if (!Array.isArray(json)) return []
	return json.filter(
		(n): n is SectionNote =>
			typeof n === 'object' &&
			n !== null &&
			typeof (n as SectionNote).id === 'string' &&
			Array.isArray((n as SectionNote).content),
	)
}

/** A pathway's ticks on the notes of a section it shares with core (decision 177): who
 *  marked each done, and when, by note id. */
export type NoteTicks = Record<string, { by: string; at: number }>

export function parseTicks(json: unknown): NoteTicks {
	if (!json || typeof json !== 'object' || Array.isArray(json)) return {}
	const out: NoteTicks = {}
	for (const [id, tick] of Object.entries(json as Record<string, unknown>)) {
		const t = tick as { by?: unknown; at?: unknown } | null
		if (t && typeof t.by === 'string' && typeof t.at === 'number') out[id] = { by: t.by, at: t.at }
	}
	return out
}

/** Core's notes as one pathway sees them: each ticked where the pathway ticked it. */
export const withTicks = (notes: readonly SectionNote[], ticks: NoteTicks): SectionNote[] =>
	notes.map((note) => {
		const { done: _done, doneBy: _by, doneAt: _at, ...rest } = note
		const tick = ticks[note.id]
		return tick ? { ...rest, done: true, doneBy: tick.by, doneAt: tick.at } : rest
	})
