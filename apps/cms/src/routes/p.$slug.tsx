/**
 * /p/{slug} — the public read page of a published document (decisions 125, 126, U22, S5):
 * the current edition in the reading frame (published/PublishedEdition.tsx) — the
 * seven-step spine, the imprint, every section rendered by the site's own renderer, the
 * References numbered as the API numbers them, section ids for fragment links. This is
 * the page Browser Run prints to PDF, and the canonical url the API and MCP results cite.
 * Public: no sign-in, published content only.
 */

import { Notice } from '@aicolab/ui-solid'
import { createFileRoute, redirect } from '@tanstack/solid-router'
import { Show } from 'solid-js'
import { publishedDocumentFull } from '#/api/server-fns.ts'
import { Masthead } from '#/components/Masthead.tsx'
import { publishedName } from '#/lib/labels.ts'
import { libraryLink } from '#/lib/links.ts'
import { PublishedEdition } from '#/published/PublishedEdition.tsx'
import { printedEditionFor } from '#/server/legacy-fns.ts'

export const Route = createFileRoute('/p/$slug')({
	// The pathway the reader came from, for a document every pathway shares (decision 178):
	// a slug, or nothing.
	validateSearch: (search: Record<string, unknown>): { from?: string } =>
		typeof search.from === 'string' && /^[a-z0-9][a-z0-9-]{0,120}$/.test(search.from)
			? { from: search.from }
			: {},
	loader: async ({ params }) => {
		try {
			return { document: await publishedDocumentFull({ data: { slug: params.slug } }), error: null }
		} catch (error) {
			// A pathway that has published no edition in the CMS is still published: its
			// printed edition is the record (decision 166), read in the legacy reader.
			const printed = await printedEditionFor({ data: { slug: params.slug } })
			if (printed) throw redirect({ to: '/legacy/$slug', params: { slug: printed.legacySlug } })
			return { document: null, error: error instanceof Error ? error.message : String(error) }
		}
	},
	component: PublishedPage,
})

function PublishedPage() {
	const data = Route.useLoaderData()
	const search = Route.useSearch()
	return (
		<>
			<Masthead
				crumbs={[
					{ label: 'Published library', link: libraryLink() },
					{
						label: publishedName(data().document?.document),
						accent: data().document?.accent ?? null,
					},
				]}
				editSlug={data().document?.document.slug}
			/>
			<Show
				when={data().document}
				fallback={
					<main class="ocp-published">
						<Notice colorBase="info" variant="soft">
							{data().error ?? 'This document has no published version.'}
						</Notice>
					</main>
				}
			>
				{(doc) => <PublishedEdition data={doc()} from={search().from ?? null} />}
			</Show>
		</>
	)
}
