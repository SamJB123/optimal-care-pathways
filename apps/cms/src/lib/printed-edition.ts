/**
 * A pathway's printed edition as the pages show it: the published record until the pathway
 * publishes an edition in the CMS (decision 166). Pure; the server finds them
 * (server/printed-editions.ts).
 */

export interface PrintedEdition {
	/** The reader's slug: /legacy/<legacySlug>. */
	legacySlug: string
	title: string
	/** As the edition names itself ("Second edition"); null where the print names none. */
	edition: string | null
	/** As printed ("2021-06-01"); null where the print gives none. */
	publicationDate: string | null
	/** The PDF as printed, served from the files bucket; null where none was uploaded. */
	pdfUrl: string | null
}

/** The printed date as epoch ms, or null. */
export function printedAt(p: PrintedEdition): number | null {
	const date = p.publicationDate ? new Date(p.publicationDate) : null
	return date && !Number.isNaN(date.getTime()) ? date.getTime() : null
}

/** "Second edition, June 2021", or what of it the print gives. */
export function printedLine(p: PrintedEdition): string {
	const at = printedAt(p)
	const month =
		at === null
			? null
			: new Date(at).toLocaleDateString('en-AU', { month: 'long', year: 'numeric' })
	return [p.edition ?? 'Printed edition', month].filter(Boolean).join(', ')
}
