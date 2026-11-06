/**
 * The layered reading (P-1, P-3, A-2; decisions 14, 197): a cancer pathway with any number of
 * population pathways, read as one, block by block. Pure: the operation (get_composed) and the
 * page read the published versions and hand them in.
 *
 *   - The cancer pathway is the spine: its sections in its order, each block labelled by its
 *     source (core's, or the cancer pathway's own).
 *   - Each population pathway's blocks, section by section in its order: a block whose words
 *     a block already in the reading has, word for word, is that block, shown once and marked
 *     as in that pathway too (core text both templates print, decision 197; and the text two
 *     pathways' own sections both hold). Any other stands after the block it follows (its
 *     anchor: the last of its section's blocks already in the reading), labelled by its
 *     pathway; one whose section has no block in the reading yet starts the section of the
 *     same address, or a section of its own after the spine.
 *   - A core block a population pathway left out (P-3) is noted on that block in the reading:
 *     not relevant for its group, with the pathway's words for why where it wrote them. Its
 *     own copy of a core block stands beside that block, noted as different for its group.
 *
 * Word for word means as normalWords compares (case, spacing, quotation marks aside); a block
 * with no words (a figure, a derived schematic) is never another block.
 */

import type { JsonNode } from '#/content/schema.ts'
import { normalWords, textsOf } from '#/update/sentences.ts'

/** A section of one pathway's published version, as the reading reads it. */
export interface ReadingSection {
	address: string
	key: string | null
	title: string | null
	printedNumber: string | null
	parentAddress: string | null
	/** Its body as published (core's with the pathway's layers over it, or its own). */
	body: JsonNode | null
	/** A section the pathway holds of its own: every block of it is the pathway's. */
	owned: boolean
	/** In a section shared with core, the pathway's own blocks: its copies and inserts. Every
	 *  other block of such a section is core's. */
	own: ReadonlySet<string>
	/** Core blocks the pathway left out, as core prints them (the pathway's subject filled), with
	 *  its words for why where it wrote them. */
	leftOut: readonly { node: JsonNode; note: string | null }[]
	/** Its own copies of core blocks: the copy's id → core's block it stands for (subject filled). */
	copies: ReadonlyMap<string, JsonNode>
}

export interface ReadingInput {
	slug: string
	/** Its group or cancer as a reader names it ("older people"). */
	subject: string
	sections: readonly ReadingSection[]
}

export type BlockSource = 'core' | 'pathway'

export interface ComposedBlock {
	node: JsonNode
	/** Core's (the template's), or the pathway's own. */
	source: BlockSource
	/** The pathway it is read from. */
	from: string
	/** The other pathways that hold it, word for word. */
	alsoIn: string[]
	notes: { from: string; kind: 'not-relevant' | 'differs'; text: string | null }[]
}

export interface ComposedSection {
	section: Omit<ReadingSection, 'body' | 'owned' | 'own' | 'leftOut' | 'copies'>
	/** The pathway whose section it is: the cancer pathway's, or a population pathway's own. */
	from: string
	source: 'cancer' | 'population'
	blocks: ComposedBlock[]
}

const idOf = (node: JsonNode): string | null =>
	typeof node.attrs?.blockId === 'string' ? node.attrs.blockId : null

/** A block's words as compared; null for a block with none, which is never another block. */
function wordsOf(node: JsonNode): string | null {
	const words = normalWords(textsOf(node).join('\n'))
	return words ? `${node.type}:${words}` : null
}

const metaOf = (s: ReadingSection): ComposedSection['section'] => ({
	address: s.address,
	key: s.key,
	title: s.title,
	printedNumber: s.printedNumber,
	parentAddress: s.parentAddress,
})

export function composeReading(
	cancer: ReadingInput,
	populations: readonly ReadingInput[],
): ComposedSection[] {
	const reading: ComposedSection[] = cancer.sections.map((s) => ({
		section: metaOf(s),
		from: cancer.slug,
		source: 'cancer',
		blocks: (s.body?.content ?? []).map((node) => {
			const id = idOf(node)
			return {
				node,
				source: s.owned || (id && s.own.has(id)) ? 'pathway' : 'core',
				from: cancer.slug,
				alsoIn: [],
				notes: [],
			}
		}),
	}))
	// Every block in the reading by its words, and the section it stands in.
	const byWords = new Map<string, { section: ComposedSection; block: ComposedBlock }>()
	const remember = (section: ComposedSection, block: ComposedBlock) => {
		const words = wordsOf(block.node)
		if (words && !byWords.has(words)) byWords.set(words, { section, block })
	}
	for (const section of reading) for (const block of section.blocks) remember(section, block)
	const byAddress = new Map(reading.map((s) => [s.section.address, s]))

	for (const population of populations) {
		for (const s of population.sections) {
			// Where this section's next block goes: after `anchor` in `at`, or at the start of `at`.
			let at: ComposedSection | null = null
			let anchor: ComposedBlock | null = null
			const place = (block: ComposedBlock) => {
				let into: ComposedSection | null = at
				if (!into) {
					// Nothing of this section in the reading yet: after the words of the section of
					// its address, or a section of its own after the spine.
					into = byAddress.get(s.address) ?? null
					if (into) anchor = into.blocks.at(-1) ?? null
					else {
						into = { section: metaOf(s), from: population.slug, source: 'population', blocks: [] }
						reading.push(into)
						byAddress.set(s.address, into)
					}
				}
				at = into
				const after = anchor ? into.blocks.indexOf(anchor) : -1
				into.blocks.splice(after + 1, 0, block)
				anchor = block
				remember(into, block)
			}
			for (const node of s.body?.content ?? []) {
				const id = idOf(node)
				const own = s.owned || (id !== null && s.own.has(id))
				// Its own copy of a core block stands beside that block, noted as different.
				const of = id ? s.copies.get(id) : undefined
				const ofWords = of ? wordsOf(of) : null
				const base = ofWords ? byWords.get(ofWords) : undefined
				if (base) {
					base.block.notes.push({ from: population.slug, kind: 'differs', text: null })
					at = base.section
					anchor = base.block
					place({ node, source: 'pathway', from: population.slug, alsoIn: [], notes: [] })
					continue
				}
				const words = wordsOf(node)
				const same = words ? byWords.get(words) : undefined
				if (same) {
					if (same.block.from !== population.slug && !same.block.alsoIn.includes(population.slug))
						same.block.alsoIn.push(population.slug)
					at = same.section
					anchor = same.block
					continue
				}
				place({
					node,
					source: own ? 'pathway' : 'core',
					from: population.slug,
					alsoIn: [],
					notes: [],
				})
			}
			// What it left out of core: noted on the block, where the reading has it.
			for (const left of s.leftOut) {
				const words = wordsOf(left.node)
				const hit = words ? byWords.get(words) : undefined
				if (hit)
					hit.block.notes.push({ from: population.slug, kind: 'not-relevant', text: left.note })
			}
		}
	}
	return reading
}
