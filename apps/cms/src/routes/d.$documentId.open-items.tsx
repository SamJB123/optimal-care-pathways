/**
 * /d/{id}/open-items — what a pathway's draft still needs before it publishes, block by block
 * (V-1, V-2, U-5; decisions 190, 191, 193): words found in neither the printed edition nor
 * the template (unsourced, needs review); the developer, clinical and data-team reviews the
 * import or a person asked for; and every slot still open, or decided "Nothing to add" or
 * deferred to the next review. The publish gate counts the same things.
 */

import { Button, EmptyState } from '@aicolab/ui-solid'
import { createFileRoute, Link, useRouter } from '@tanstack/solid-router'
import { createMemo, createSignal, For, Show, useContext } from 'solid-js'
import { sectionLink } from '#/lib/links.ts'
import { DocumentContext } from '#/lifecycle/workspace.ts'
import {
	clearReview,
	clearUnsourced,
	decideSlot,
	openItems,
	raiseReview,
} from '#/server/update-fns.ts'
import type { SlotItem } from '#/update/actions.ts'
import type { BlockState } from '#/update/review-state.ts'
import './open-items.css'

export const Route = createFileRoute('/d/$documentId/open-items')({
	loader: async ({ params }) => openItems({ data: { documentId: params.documentId } }),
	component: OpenItemsPage,
})

const NEED_LABEL = {
	developer: 'Needs OCP developer review',
	clinical: 'Needs clinical review',
	data: 'Needs data-team review',
} as const

function OpenItemsPage() {
	const items = Route.useLoaderData()
	const router = useRouter()
	const workspace = useContext(DocumentContext)
	const [error, setError] = createSignal<string | null>(null)
	const [busy, setBusy] = createSignal(false)
	const act = async (go: () => Promise<unknown>) => {
		setBusy(true)
		setError(null)
		try {
			await go()
			await router.invalidate()
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e))
		} finally {
			setBusy(false)
		}
	}
	const partOf = (address: string) => {
		let at = workspace.sections().find((s) => s.address === address)
		while (at?.parentId) {
			const parentId = at.parentId
			at = workspace.sections().find((s) => s.id === parentId)
		}
		return at?.address ?? address
	}
	const linkTo = (address: string) => sectionLink(workspace.documentId, partOf(address), address)
	const clinical = createMemo(
		() => items().blocks.filter((b) => b.reviews.some((r) => r.need === 'clinical')).length,
	)
	const unsourced = createMemo(
		() => items().blocks.filter((b) => b.provenance === 'unsourced' && !b.unsourcedCleared).length,
	)
	const openSlots = createMemo(() => items().slots.filter((s) => !s.decision))
	const decidedSlots = createMemo(() => items().slots.filter((s) => s.decision))

	return (
		<div class="ocp-part ocp-open-items">
			<header class="ocp-open-items-head">
				<h1>Open items</h1>
				<p class="ocp-muted">
					What the draft still needs before it publishes. {clinical()} block
					{clinical() === 1 ? '' : 's'} wait{clinical() === 1 ? 's' : ''} on clinical review
					(publishing waits with {clinical() === 1 ? 'it' : 'them'}); {unsourced()} block
					{unsourced() === 1 ? ' has' : 's have'} words found in neither the printed edition nor the
					template; {openSlots().length} slot{openSlots().length === 1 ? ' is' : 's are'} still
					open.
				</p>
				<Show when={error()}>{(m) => <p class="ocp-open-items-error">{m()}</p>}</Show>
			</header>

			<section aria-labelledby="ocp-open-blocks">
				<h2 id="ocp-open-blocks">Blocks to review</h2>
				<Show
					when={items().blocks.length > 0}
					fallback={
						<EmptyState
							title="Nothing to review"
							hint="Every block’s words are the edition’s or the template’s, or cleared, and no review is open."
						/>
					}
				>
					<ol class="ocp-open-items-list">
						<For each={items().blocks}>
							{(b: BlockState) => (
								<li>
									<p class="ocp-open-items-where">
										<Link {...linkTo(b.address)}>{b.title ?? b.address}</Link>
									</p>
									<blockquote>{b.words}</blockquote>
									<ul class="ocp-open-items-states">
										<Show when={b.provenance === 'unsourced' && !b.unsourcedCleared}>
											<li data-need="unsourced">
												<strong>Unsourced, needs review</strong>
												<span class="ocp-muted">
													{' '}
													{b.unsourced.length} sentence{b.unsourced.length === 1 ? '' : 's'} found
													in neither the printed edition nor the template
													{b.unsourced[0] ? `: “${b.unsourced[0].slice(0, 120)}”` : ''}
												</span>
												<Show when={items().may.clearUnsourced}>
													<Button
														variant="outline"
														disabled={busy()}
														onClick={() =>
															void act(() =>
																clearUnsourced({
																	data: {
																		documentId: workspace.documentId,
																		sectionId: b.sectionId,
																		blockId: b.blockId,
																	},
																}),
															)
														}
													>
														Reviewed: clear
													</Button>
												</Show>
											</li>
										</Show>
										<For each={b.reviews}>
											{(r) => (
												<li data-need={r.need}>
													<strong>{NEED_LABEL[r.need]}</strong>
													<Show when={r.note}>
														{(note) => <span class="ocp-muted"> {note()}</span>}
													</Show>
													<Show
														when={
															(r.need === 'developer' && items().may.clearDeveloper) ||
															(r.need === 'clinical' && items().may.clearClinical) ||
															(r.need === 'data' && items().may.clearData)
														}
													>
														<Button
															variant="outline"
															disabled={busy()}
															onClick={() =>
																void act(() =>
																	clearReview({
																		data: { documentId: workspace.documentId, reviewId: r.id },
																	}),
																)
															}
														>
															Reviewed: clear
														</Button>
													</Show>
												</li>
											)}
										</For>
									</ul>
									<Show when={items().may.raise}>
										<p class="ocp-open-items-ask">
											Ask for:{' '}
											<For each={['developer', 'clinical', 'data'] as const}>
												{(need, i) => (
													<>
														{i() > 0 ? ' · ' : ''}
														<button
															type="button"
															class="ocp-link-button"
															disabled={busy() || b.reviews.some((r) => r.need === need)}
															onClick={() =>
																void act(() =>
																	raiseReview({
																		data: {
																			documentId: workspace.documentId,
																			sectionId: b.sectionId,
																			blockId: b.blockId,
																			need,
																			note: null,
																		},
																	}),
																)
															}
														>
															{need === 'developer'
																? 'OCP developer'
																: need === 'clinical'
																	? 'clinical'
																	: 'data team'}
														</button>
													</>
												)}
											</For>
										</p>
									</Show>
								</li>
							)}
						</For>
					</ol>
				</Show>
			</section>

			<section aria-labelledby="ocp-open-slots">
				<h2 id="ocp-open-slots">Slots</h2>
				<p class="ocp-muted">
					A slot is filled, has “Nothing to add” recorded, or is deferred to the next review with
					its reason (it does not publish, and the proof sheet lists it); one with none of these is
					open.
				</p>
				<Show when={openSlots().length > 0} fallback={<p>No slot is open.</p>}>
					<ol class="ocp-open-items-list">
						<For each={openSlots()}>
							{(s) => (
								<SlotRow
									slot={s}
									busy={busy()}
									act={act}
									may={items().may.decide}
									linkTo={linkTo}
									documentId={workspace.documentId}
								/>
							)}
						</For>
					</ol>
				</Show>
				<Show when={decidedSlots().length > 0}>
					<h3>Decided</h3>
					<ol class="ocp-open-items-list">
						<For each={decidedSlots()}>
							{(s) => (
								<SlotRow
									slot={s}
									busy={busy()}
									act={act}
									may={items().may.decide}
									linkTo={linkTo}
									documentId={workspace.documentId}
								/>
							)}
						</For>
					</ol>
				</Show>
			</section>
		</div>
	)
}

function SlotRow(props: {
	slot: SlotItem
	busy: boolean
	may: boolean
	documentId: string
	act: (go: () => Promise<unknown>) => Promise<void>
	linkTo: (address: string) => ReturnType<typeof sectionLink>
}) {
	const [reason, setReason] = createSignal('')
	const decide = (kind: 'nothing' | 'deferred' | null) =>
		void props.act(() =>
			decideSlot({
				data: {
					documentId: props.documentId,
					sectionId: props.slot.sectionId,
					blockId: props.slot.blockId,
					kind,
					reason: kind === 'deferred' ? reason() : null,
				},
			}),
		)
	return (
		<li>
			<p class="ocp-open-items-where">
				<Link {...props.linkTo(props.slot.address)}>{props.slot.title ?? props.slot.address}</Link>
			</p>
			<blockquote>{props.slot.words}</blockquote>
			<Show
				when={props.slot.decision}
				fallback={
					<Show when={props.may}>
						<div class="ocp-open-items-decide">
							<Button variant="outline" disabled={props.busy} onClick={() => decide('nothing')}>
								Nothing to add
							</Button>
							<input
								type="text"
								placeholder="Why it waits for the next review"
								value={reason()}
								onInput={(e) => setReason(e.currentTarget.value)}
								aria-label="Reason for deferring"
							/>
							<Button
								variant="outline"
								disabled={props.busy || reason().trim() === ''}
								onClick={() => decide('deferred')}
							>
								Defer to next review
							</Button>
						</div>
					</Show>
				}
			>
				{(d) => (
					<p class="ocp-open-items-decision">
						<strong>
							{d().kind === 'nothing' ? 'Nothing to add' : 'Deferred to the next review'}
						</strong>
						<Show when={d().reason}>{(r) => <span>: “{r()}”</span>}</Show>
						<span class="ocp-muted">
							{' '}
							· {d().decidedBy.startsWith('word:') ? 'in the Word draft' : 'recorded'}{' '}
							{new Date(d().decidedAt).toLocaleDateString('en-AU')}
						</span>
						<Show when={props.may}>
							{' '}
							<button
								type="button"
								class="ocp-link-button"
								disabled={props.busy}
								onClick={() => decide(null)}
							>
								Undo
							</button>
						</Show>
					</p>
				)}
			</Show>
		</li>
	)
}
