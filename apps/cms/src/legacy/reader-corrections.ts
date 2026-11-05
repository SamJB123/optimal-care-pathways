/**
 * The layout reader's corrections for the published editions (decision 184, as the redrafts'
 * correction lists are): what a PDF prints that the reader's rules read wrongly, decided one by
 * one by file and page, never by a rule. Each entry is also its record. An entry the file no
 * longer fits stops the extraction, so a changed print is read again by a person.
 */

/** A drawing the reader finds as several figures: on that page they are one figure, with
 *  every line inside it its lettering. */
export interface OneDrawing {
	/** The PDF as catalogued ('colorectal-cancer-2nd-edition.pdf'). */
	file: string
	page: number
	/** How many figures the reader finds there without the correction. */
	parts: number
	why: string
}

export const ONE_DRAWING: readonly OneDrawing[] = [
	{
		file: 'colorectal-cancer-2nd-edition.pdf',
		page: 33,
		parts: 2,
		why: '2.2’s iFOBT triage flowchart, added by the June 2026 amendment, is one drawing: “1000 patients with moderate risk symptoms”, “iFOBT performed”, then the negative and positive results. Its connectors are hairlines, too fine to count as drawing, so its top box and its row of results read as two figures with the label between them as text.',
	},
]
