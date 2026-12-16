/**
 * Where a document is read: its published page, its quick reference guide and their
 * PDFs, an earlier edition, the draft preview, the workspace. Every link to those places
 * goes through here, so a route is named once.
 *
 * Two forms. The `…Link` builders are typed router destinations (`linkOptions`): spread
 * one into `<Link>` or hand it to `navigate()`, and the router checks the route and its
 * params and navigates without leaving the page — the app's socket, rooms and documents
 * live on across the move. The `…Href` strings remain for what is not a route of this
 * app's router: files the worker serves (PDFs, Word), the API, and anchors.
 */

import { type LinkOptions, linkOptions } from '@tanstack/solid-router'
import { sectionAnchor } from './hrefs.ts'

/** A typed destination in this app, as the masthead's crumbs and links carry one. */
export type AppLink = LinkOptions

export const homeLink = () => linkOptions({ to: '/' })
export const libraryLink = () => linkOptions({ to: '/library' })
export const adminLink = () => linkOptions({ to: '/admin' })
export const publishedLink = (slug: string) => linkOptions({ to: '/p/$slug', params: { slug } })
/** A cancer pathway read with population pathways, heading by heading (P-1). */
export const composedLink = (
	slug: string,
	populations: readonly string[],
	options: { guide?: boolean; step?: number; section?: string } = {},
) =>
	linkOptions({
		to: '/p/$slug/with/$population',
		params: { slug, population: populations.join(',') },
		// The pathways' guides read together (Q-4).
		search: options.guide ? { guide: true, step: options.step } : { section: options.section },
	})
export const editionLink = (slug: string, versionNo: number) =>
	linkOptions({ to: '/p/$slug/v/$version', params: { slug, version: String(versionNo) } })
export const guideLink = (slug: string) =>
	linkOptions({ to: '/p/$slug/quick-reference-guide', params: { slug } })
export const workspaceLink = (documentId: string) =>
	linkOptions({ to: '/d/$documentId', params: { documentId } })
export const partLink = (documentId: string, part: string) =>
	linkOptions({ to: '/d/$documentId/$part', params: { documentId, part } })
export const sectionLink = (documentId: string, part: string, address: string) =>
	linkOptions({
		to: '/d/$documentId/$part',
		params: { documentId, part },
		hash: sectionAnchor(address),
	})
export const previewLink = (documentId: string) =>
	linkOptions({ to: '/d/$documentId/preview', params: { documentId } })
export const legacyLink = (slug: string) => linkOptions({ to: '/legacy/$slug', params: { slug } })
export const fidelityLink = (documentId: string) =>
	linkOptions({ to: '/review/$documentId', params: { documentId } })
export const suggestionsLink = (documentId: string) =>
	linkOptions({ to: '/d/$documentId/suggestions', params: { documentId } })
/** The change requests on core's blocks (V-3): every pathway's on a core, one pathway's own. */
export const changeRequestsLink = (documentId: string) =>
	linkOptions({ to: '/d/$documentId/change-requests', params: { documentId } })
export const teamLink = (documentId: string) =>
	linkOptions({ to: '/d/$documentId/team', params: { documentId } })
export const editionsLink = (documentId: string) =>
	linkOptions({ to: '/d/$documentId/versions', params: { documentId } })
export const referencesLink = (documentId: string) =>
	linkOptions({ to: '/d/$documentId/references', params: { documentId } })
export const openItemsLink = (documentId: string) =>
	linkOptions({ to: '/d/$documentId/open-items', params: { documentId } })
export const reconcileLink = (documentId: string) =>
	linkOptions({ to: '/d/$documentId/reconcile', params: { documentId } })
/** The draft against its update's opening (U-6): what changed since the migration, beside
 *  what the printed edition said. The opening is the update's version 1. */
export const sinceOpeningLink = (documentId: string) =>
	linkOptions({
		to: '/d/$documentId/versions',
		params: { documentId },
		search: { from: 1, to: 'draft' },
		hash: 'compare',
	})

/* The plain paths live in hrefs.ts, which never touches the router, so the seed scripts
   and the extractor can use them; they are the same functions from here. */
export {
	compareHref,
	draftDocxHref,
	draftGuideDocxHref,
	draftPdfHref,
	editionHref,
	editionsHref,
	fidelityHref,
	guideHref,
	guidePdfHref,
	legacyHref,
	partHref,
	pdfHref,
	previewHref,
	publishedHref,
	sectionAnchor,
	sectionHref,
	teamHref,
	workspaceHref,
} from './hrefs.ts'
