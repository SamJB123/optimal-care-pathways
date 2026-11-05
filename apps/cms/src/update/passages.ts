/**
 * The printed edition's passages in an update already under way in Word (I-2, U-2; decision
 * 188): the draft is its drafters', so where each passage went is read from it, by the
 * sentence (decision 190). A passage the migration finds covered by core or left out under a
 * rule keeps that state; any other is placed where a block of the drafters' own holds every
 * sentence of it, word for word, and otherwise was left out by them: dropped, with that said.
 */

import type { JsonNode } from '#/content/schema.ts'
import type { LegacyImport } from '#/legacy/map-legacy.ts'
import { blockSentences, Corpus, textsOf } from './sentences.ts'

/** A section's own blocks (what its drafters wrote): an owned section's body, a shared
 *  section's own copies and inserts. */
function ownBlocks(section: LegacyImport['sections'][number]): JsonNode[] {
	if (section.ownership !== 'shared' || !section.coreSectionId)
		return section.bodyJson?.content ?? []
	const layers = section.layersJson
	return [
		...(layers?.copies ?? []).map((c) => c.node),
		...(layers?.inserts ?? []).flatMap((i) => i.nodes),
	]
}

export function passagesInDraft(
	passages: LegacyImport['passages'],
	drafted: Pick<LegacyImport, 'sections'>,
): LegacyImport['passages'] {
	// Each own top-level block of the draft, as a corpus entry of its own.
	const entries: { section: string; block: string; corpus: Corpus }[] = []
	for (const s of drafted.sections)
		for (const n of ownBlocks(s)) {
			const block = typeof n.attrs?.blockId === 'string' ? n.attrs.blockId : null
			if (!block || !s.id) continue
			entries.push({ section: s.id, block, corpus: new Corpus(textsOf(n)) })
		}
	// Every own block's words, for a passage its drafters split across blocks.
	const whole = new Corpus(
		drafted.sections.flatMap((s) =>
			ownBlocks(s).flatMap((n) =>
				textsOf(n).map((text) => ({
					id: `${s.id ?? ''} ${typeof n.attrs?.blockId === 'string' ? n.attrs.blockId : ''}`,
					text,
				})),
			),
		),
	)
	return passages.map((p) => {
		if (p.state === 'covered' || p.state === 'rule') return p
		// The passage's sentences, from its own words as the migration read them.
		const sentences = blockSentences({
			type: 'paragraph',
			content: [{ type: 'text', text: p.text }],
		})
		const at = entries.find((e) => e.corpus.holdsAll(sentences))
		if (at) return { ...p, state: 'placed', sectionId: at.section, blockId: at.block, reason: null }
		if (whole.holdsAll(sentences)) {
			const [section, block] = (whole.blockOf(sentences[0] ?? '') ?? ' ').split(' ')
			return {
				...p,
				state: 'placed',
				sectionId: section || null,
				blockId: block || null,
				reason: 'Its drafters split it across blocks.',
			}
		}
		return {
			...p,
			state: 'dropped',
			sectionId: null,
			blockId: null,
			reason: 'Not in the Word draft, word for word: its drafters left it out or reworded it.',
		}
	})
}
