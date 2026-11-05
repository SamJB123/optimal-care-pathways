/**
 * Where things are, as plain paths: the strings for what is not a route of the app's
 * router (files the worker serves, the API, anchors) and for code that runs with no
 * router at all — the seed scripts, the extractor, the worker. The typed router
 * destinations for in-app links are in links.ts, which builds on these; this module
 * must never import the router (the seed's import graph reaches it through the
 * template extractor).
 */

export const publishedHref = (slug: string): string => `/p/${slug}`
/** A published section, as the reading page ids it (by its address). */
export const publishedSectionHref = (slug: string, address: string): string =>
	`${publishedHref(slug)}#${address}`
/** The library, or the published pathways of one kind (decision 178). */
export const libraryHref = (kind?: 'cancer' | 'population'): string =>
	kind ? `/library?kind=${kind}` : '/library'
/** A link to another published document from a pathway's reading: it carries the pathway
 *  along, so the Principles can point back into it (decision 178). */
export const withReadingPathway = (href: string, pathway: string): string => {
	if (!href.startsWith('/p/') || href.startsWith(`${publishedHref(pathway)}#`)) return href
	if (href === publishedHref(pathway)) return href
	const [path, hash] = href.split('#', 2)
	const joined = `${path}${path?.includes('?') ? '&' : '?'}from=${encodeURIComponent(pathway)}`
	return hash !== undefined ? `${joined}#${hash}` : joined
}
export const editionHref = (slug: string, versionNo: number): string => `/p/${slug}/v/${versionNo}`
export const guideHref = (slug: string): string => `/p/${slug}/quick-reference-guide`
export const pdfHref = (slug: string): string => `/api/v1/documents/${slug}.pdf`
export const guidePdfHref = (slug: string): string =>
	`/api/v1/documents/${slug}-quick-reference-guide.pdf`
export const workspaceHref = (documentId: string): string => `/d/${documentId}`
export const partHref = (documentId: string, part: string): string =>
	`/d/${documentId}/${encodeURIComponent(part)}`
export const sectionHref = (documentId: string, part: string, address: string): string =>
	`${partHref(documentId, part)}#${sectionAnchor(address)}`
export const previewHref = (documentId: string): string => `/d/${documentId}/preview`
/** A previous edition as its PDF printed it. */
export const legacyHref = (slug: string): string => `/legacy/${slug}`
/** A core template set against the template PDF it was read from. */
export const fidelityHref = (documentId: string): string => `/review/${documentId}`
/** The draft as a watermarked PDF, and as a Word file (guidance left out of both). */
export const draftPdfHref = (documentId: string): string => `/d/${documentId}/draft.pdf`
export const draftDocxHref = (documentId: string): string => `/d/${documentId}/draft.docx`
/** Its quick reference guide (the QRG part) as a Word file of its own, as Cancer Australia
 *  keeps it (Q-1). */
export const draftGuideDocxHref = (documentId: string): string =>
	`/d/${documentId}/draft-guide.docx`
export const editionsHref = (documentId: string): string => `/d/${documentId}/versions`
/** The document's team: who works on it, and the ways in. */
export const teamHref = (documentId: string): string => `/d/${documentId}/team`
/** Two editions side by side; `draft` stands for the draft in work. */
export const compareHref = (
	documentId: string,
	from: number | 'draft',
	to: number | 'draft',
): string => `/d/${documentId}/versions?from=${from}&to=${to}`

/** The fragment a section is reached by on a page: its address, made a valid id. */
export const sectionAnchor = (address: string): string =>
	`s-${address.replace(/[^a-z0-9]+/gi, '-')}`
