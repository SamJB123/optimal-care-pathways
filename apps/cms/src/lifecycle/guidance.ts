/**
 * The template's notes to a drafter, as the margin shows them (decision 177): read from
 * the section's notes, which sit beside its body, each anchored by block id to what it
 * governs. A guidance note can be ticked done; a prompt written inside a sentence
 * ("<Optional>") is shown, never ticked.
 */

import { noteParagraphs, type SectionNote } from '#/content/notes.ts'

export interface GuidanceNote {
	kind: 'guidance'
	/** The note's id: what a tick names. */
	id: string
	/** The block it governs (its `data-block-id`), or null for the whole section. */
	anchor: string | null
	/** The note's text, block by block. */
	paragraphs: string[]
	done: boolean
	doneBy: string
	doneAt: number
}

export interface InstructionNote {
	kind: 'instruction'
	id: string
	anchor: string | null
	text: string
}

export type MarginNote = GuidanceNote | InstructionNote

export function marginNotesOf(notes: readonly SectionNote[] | null | undefined): MarginNote[] {
	return (notes ?? []).map((n): MarginNote => {
		const paragraphs = noteParagraphs(n)
		if (n.inline)
			return {
				kind: 'instruction',
				id: n.id,
				anchor: n.anchor,
				text: paragraphs
					.join(' ')
					.replace(/^\s*<\s*|\s*>\s*$/g, '')
					.trim(),
			}
		return {
			kind: 'guidance',
			id: n.id,
			anchor: n.anchor,
			paragraphs,
			done: n.done === true,
			doneBy: n.doneBy ?? '',
			doneAt: n.doneAt ?? 0,
		}
	})
}

/** How many notes still wait for the drafter. */
export const openNotes = (notes: readonly MarginNote[]): number =>
	notes.filter((n) => n.kind === 'guidance' && !n.done).length
