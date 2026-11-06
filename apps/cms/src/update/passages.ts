/**
 * The printed edition's passages in an update already under way in Word (I-2, U-2; decision
 * 188): the draft is its drafters', so where each passage went is read from it, by the
 * sentence (decision 190). A passage the migration finds covered by core or left out under a
 * rule keeps that state; any other is placed where a block of the drafters' own holds every
 * sentence of it, word for word, and otherwise was left out by them: dropped, with that said.
 *
 * The pathway's body and its quick reference guide are two prints. A passage the migration
 * put in the body is looked for in the body: the guide's few words would hold a short one
 * ("functional decline.") its drafters reworded in the body. One the migration put in the
 * guide is looked for in the guide first, then anywhere.
 */

import type { JsonNode } from '#/content/schema.ts'
import type { LegacyImport } from '#/legacy/map-legacy.ts'
import { inQrgPart } from '#/template/templates.ts'
import { Corpus, sentencesOf, textsOf } from './sentences.ts'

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

interface Entry {
	section: string
	block: string
	corpus: Corpus
}

/** The draft's own blocks, one print of it: each block apart, and every block's words
 *  together (for a passage its drafters split across blocks). */
function printOf(sections: LegacyImport['sections']) {
	const entries: Entry[] = []
	const texts: { id: string; text: string }[] = []
	for (const s of sections)
		for (const n of ownBlocks(s)) {
			const block = typeof n.attrs?.blockId === 'string' ? n.attrs.blockId : null
			if (!block || !s.id) continue
			entries.push({ section: s.id, block, corpus: new Corpus(textsOf(n)) })
			for (const text of textsOf(n)) texts.push({ id: `${s.id} ${block}`, text })
		}
	return { entries, whole: new Corpus(texts) }
}

export function passagesInDraft(
	passages: LegacyImport['passages'],
	drafted: Pick<LegacyImport, 'sections'>,
): LegacyImport['passages'] {
	const guideSections = drafted.sections.filter((s) => inQrgPart(s.address))
	const body = printOf(drafted.sections.filter((s) => !inQrgPart(s.address)))
	const guide = printOf(guideSections)
	const anywhere = printOf([
		...guideSections,
		...drafted.sections.filter((s) => !inQrgPart(s.address)),
	])
	const inGuide = new Set(guideSections.flatMap((s) => (s.id ? [s.id] : [])))
	return passages.map((p) => {
		if (p.state === 'covered' || p.state === 'rule') return p
		// The passage's sentences, from its own words as the migration read them: a line each
		// textblock of it, as the migration judged it (a list item, a table cell).
		const sentences = p.text.split('\n').flatMap(sentencesOf)
		const fromGuide = p.sectionId !== null && p.sectionId !== undefined && inGuide.has(p.sectionId)
		const prints = fromGuide ? [guide, anywhere] : [body]
		for (const print of prints) {
			const at = print.entries.find((e) => e.corpus.holdsAll(sentences))
			if (at)
				return { ...p, state: 'placed', sectionId: at.section, blockId: at.block, reason: null }
		}
		for (const print of prints)
			if (print.whole.holdsAll(sentences)) {
				const [section, block] = (print.whole.blockOf(sentences[0] ?? '') ?? ' ').split(' ')
				return {
					...p,
					state: 'placed',
					sectionId: section || null,
					blockId: block || null,
					reason: 'Its drafters split it across blocks.',
				}
			}
		// Not all of it is there as printed. Say how much is, and where the first of it is: a
		// passage its drafters reworded in part is found by the sentences they kept.
		const searched = (prints.at(-1) ?? body).whole
		const kept = sentences.filter((x) => searched.has(x))
		const first = kept[0] ? searched.blockOf(kept[0])?.split(' ')[0] : undefined
		const where = drafted.sections.find((s) => s.id === first)?.address
		return {
			...p,
			state: 'dropped',
			sectionId: null,
			blockId: null,
			reason:
				kept.length === 0
					? 'Not in the Word draft: none of its sentences is there as printed. Its drafters left it out, or reworded all of it.'
					: `Not in the Word draft as printed: ${kept.length} of its ${sentences.length} sentences are there word for word${where ? ` (in ${where})` : ''}; its drafters reworded or left out the rest.`,
		}
	})
}
