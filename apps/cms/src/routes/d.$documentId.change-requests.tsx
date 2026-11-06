/**
 * /d/{documentId}/change-requests — what pathways ask of core's blocks (V-3; decision 26):
 * on a core document, every pathway's requests, block by block, the block most pathways asked
 * about first — a suggestion made on it, a pathway's own copy of it, or its leaving it out —
 * for the central team's review; on a pathway, its own, the list the template asks drafters
 * to submit with their draft. Each block opens beside the text; the list downloads as a
 * spreadsheet.
 */

import { EmptyState } from '@aicolab/ui-solid'
import { createFileRoute, Link } from '@tanstack/solid-router'
import { createMemo, For, Show, useContext } from 'solid-js'
import { sectionLink } from '#/lib/links.ts'
import { DocumentContext } from '#/lifecycle/workspace.ts'
import { changeRequests } from '#/server/update-fns.ts'
import type { ChangeRequest } from '#/update/change-requests.ts'
import './suggestions.css'

export const Route = createFileRoute('/d/$documentId/change-requests')({
	loader: async ({ params }) => changeRequests({ data: { documentId: params.documentId } }),
	component: ChangeRequestsPage,
})

const KIND: Record<ChangeRequest['kind'], string> = {
	suggestion: 'Suggests',
	copy: 'Has its own copy',
	omitted: 'Leaves it out',
}

const shortened = (words: string, max = 280) =>
	words.length > max ? `${words.slice(0, max).trimEnd()}…` : words

function ChangeRequestsPage() {
	const data = Route.useLoaderData()
	const workspace = useContext(DocumentContext)
	const central = () => workspace.document.kind === 'core'
	/** The part a section stands in, by its address, for opening it beside the text. */
	const partOf = createMemo(() => {
		const sections = workspace.sections()
		const byId = new Map(sections.map((s) => [s.id, s]))
		const byAddress = new Map(sections.map((s) => [s.address, s]))
		return (address: string): string | null => {
			let at = byAddress.get(address)
			while (at?.parentId) at = byId.get(at.parentId)
			return at?.address ?? null
		}
	})
	const requests = () => data().blocks.reduce((n, b) => n + b.requests.length, 0)
	return (
		<div class="ocp-part ocp-suggestions-page">
			<header class="ocp-suggestions-head">
				<h1>{central() ? 'Change requests from pathways' : 'This pathway’s requests to core'}</h1>
				<p class="ocp-muted">
					{central()
						? 'What pathways ask of the shared content, block by block: a suggested change, their own copy of it, or leaving it out. The blocks most pathways asked about come first.'
						: 'What this pathway asks of the shared content, block by block: the list the template asks you to submit with your draft.'}
				</p>
				<Show when={data().blocks.length > 0}>
					<p>
						{requests()} request{requests() === 1 ? '' : 's'} on {data().blocks.length} block
						{data().blocks.length === 1 ? '' : 's'} ·{' '}
						<a href={`/d/${workspace.documentId}/change-requests.csv`} download>
							Download as a spreadsheet
						</a>
					</p>
				</Show>
			</header>
			<Show
				when={data().blocks.length > 0}
				fallback={<EmptyState title="No requests to core yet" pad="1.25rem" />}
			>
				<For each={data().blocks}>
					{(block) => (
						<section class="ocp-suggestions-group" aria-label={block.title ?? block.address}>
							<header>
								<h2>
									{[block.printedNumber, block.title ?? block.address].filter(Boolean).join(' ')}
									<span class="ocp-muted">
										{' · '}
										{block.pathways} pathway{block.pathways === 1 ? '' : 's'}
									</span>
								</h2>
								<Show when={partOf()(block.address)}>
									{(part) => (
										<Link
											class="ocp-link-button"
											{...sectionLink(workspace.documentId, part(), block.address)}
										>
											Open beside the text
										</Link>
									)}
								</Show>
							</header>
							<blockquote class="ocp-request-core">
								{block.blockId ? shortened(block.words) : 'The whole section'}
							</blockquote>
							<ul class="ocp-request-list">
								<For each={block.requests}>
									{(r) => (
										<li>
											<strong>{r.pathway.name}</strong> {KIND[r.kind]}
											<Show when={r.resolved !== null}>
												<span class="ocp-muted"> ({r.resolved ? 'resolved' : 'open'})</span>
											</Show>
											<Show when={r.words}>{(words) => <p>{shortened(words())}</p>}</Show>
										</li>
									)}
								</For>
							</ul>
						</section>
					)}
				</For>
			</Show>
		</div>
	)
}
