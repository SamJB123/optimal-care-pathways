/**
 * /d/{id}/reconcile — the printed edition, passage by passage (U-2, decision 188). Every
 * passage the migration read, in the edition's reading order, beside its printed page: placed
 * (where), moved (where to), covered by core (core's words beside it), not migrated (the
 * central rule, who decided and why), dropped (why), or still to place. The team keeps a
 * passage where it landed, moves it, marks it covered, or drops it with a reason. Below, the
 * template's slots the edition never filled, as gaps. Replaces the marked-up PDF and its
 * sticky notes.
 */

import { Button, Chip, EmptyState, Segmented, SelectControl } from '@aicolab/ui-solid'
import { createFileRoute, Link, useRouter } from '@tanstack/solid-router'
import { createMemo, createSignal, For, Show, useContext } from 'solid-js'
import type { PassageState } from '#/db/schema.ts'
import { openItemsLink, sectionLink } from '#/lib/links.ts'
import { DocumentContext } from '#/lifecycle/workspace.ts'
import { decidePassage, reconciliation } from '#/server/update-fns.ts'
import type { PassageRow } from '#/update/reconcile.ts'
import './reconcile.css'

export const Route = createFileRoute('/d/$documentId/reconcile')({
	loader: async ({ params }) => reconciliation({ data: { documentId: params.documentId } }),
	component: ReconcilePage,
})

const STATE_WORDS: Record<PassageState, string> = {
	'to-place': 'To place',
	placed: 'Placed',
	moved: 'Moved',
	covered: 'Covered by core',
	rule: 'Not migrated',
	dropped: 'Dropped',
}

const STATE_COLOUR: Record<PassageState, 'warning' | 'success' | 'info' | 'primary' | 'error'> = {
	'to-place': 'warning',
	placed: 'success',
	moved: 'info',
	covered: 'primary',
	rule: 'primary',
	dropped: 'error',
}

const ORDER: PassageState[] = ['to-place', 'placed', 'moved', 'covered', 'rule', 'dropped']

type Filter = PassageState | 'all'

function ReconcilePage() {
	const data = Route.useLoaderData()
	const router = useRouter()
	const workspace = useContext(DocumentContext)
	// What is still to place first; an update with none (drafted in Word) opens on them all.
	const [filter, setFilter] = createSignal<Filter>(
		data().passages.some((p) => p.state === 'to-place') ? 'to-place' : 'all',
	)
	const [page, setPage] = createSignal<number | null>(null)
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
	const count = (state: PassageState) => data().passages.filter((p) => p.state === state).length
	const shown = createMemo(() =>
		filter() === 'all' ? data().passages : data().passages.filter((p) => p.state === filter()),
	)
	const sectionById = createMemo(() => new Map(data().sections.map((s) => [s.id, s])))
	const partOf = (address: string) => {
		let at = workspace.sections().find((s) => s.address === address)
		while (at?.parentId) {
			const parentId = at.parentId
			at = workspace.sections().find((s) => s.id === parentId)
		}
		return at?.address ?? address
	}
	const linkTo = (address: string) => sectionLink(workspace.documentId, partOf(address), address)
	const sectionName = (s: {
		address: string
		title: string | null
		printedNumber: string | null
	}) => [s.printedNumber, s.title ?? s.address].filter(Boolean).join(' ')
	const pdfAt = () => {
		const url = data().pdfUrl
		if (!url) return null
		const first = page() ?? shown()[0]?.page ?? 1
		return `${url}#page=${first}`
	}

	return (
		<div class="ocp-part ocp-reconcile">
			<header class="ocp-reconcile-head">
				<h1>The printed edition, passage by passage</h1>
				<p class="ocp-muted">
					Each passage of the edition as the migration read it, with what became of it in the draft.{' '}
					{count('to-place')} still to place; {count('placed')} placed; {count('moved')} moved;{' '}
					{count('covered')} covered by the template word for word; {count('rule')} left out by a
					central rule; {count('dropped')} dropped.
				</p>
				<Show when={error()}>{(m) => <p class="ocp-reconcile-error">{m()}</p>}</Show>
				<Segmented
					label="Show passages"
					options={[
						...ORDER.map((s) => ({ id: s as Filter, label: `${STATE_WORDS[s]} (${count(s)})` })),
						{ id: 'all' as Filter, label: `All (${data().passages.length})` },
					]}
					value={filter()}
					onChange={(f) => setFilter(f)}
				/>
			</header>

			<div class="ocp-reconcile-split">
				<section aria-label="Passages" class="ocp-reconcile-passages">
					<Show
						when={shown().length > 0}
						fallback={
							<EmptyState
								title={filter() === 'to-place' ? 'Nothing left to place' : 'No passage here'}
								hint={
									filter() === 'to-place'
										? 'Every passage of the edition is placed, moved, covered, left out by a rule or dropped with its reason.'
										: 'Choose another state above.'
								}
							/>
						}
					>
						<ol class="ocp-reconcile-list">
							<For each={shown()}>
								{(p) => (
									<PassageItem
										passage={p}
										current={page() === p.page}
										section={p.sectionId ? sectionById().get(p.sectionId) : undefined}
										sections={data().sections}
										sectionName={sectionName}
										linkTo={linkTo}
										may={data().may}
										busy={busy()}
										onPage={(n) => setPage(n)}
										decide={(action, toSectionId, reason) =>
											act(() =>
												decidePassage({
													data: {
														documentId: workspace.documentId,
														passageId: p.id,
														action,
														toSectionId,
														reason,
													},
												}),
											)
										}
									/>
								)}
							</For>
						</ol>
					</Show>
				</section>
				<aside class="ocp-reconcile-page" aria-label="The printed page">
					<Show
						when={pdfAt()}
						keyed
						fallback={<p class="ocp-muted">The edition’s PDF is not stored for this pathway.</p>}
					>
						{(src) => (
							<>
								<p class="ocp-reconcile-page-head">
									Page {page() ?? shown()[0]?.page ?? 1} of the edition ·{' '}
									<a href={src} target="_blank" rel="noopener">
										open it on its own
									</a>
								</p>
								<iframe src={src} title="The printed edition" />
							</>
						)}
					</Show>
				</aside>
			</div>

			<section aria-labelledby="ocp-reconcile-gaps" class="ocp-reconcile-gaps">
				<h2 id="ocp-reconcile-gaps">Gaps</h2>
				<p class="ocp-muted">
					The template’s slots the edition never filled: each is filled in the draft, or decided
					“Nothing to add” or deferred on{' '}
					<Link {...openItemsLink(workspace.documentId)}>Open items</Link>.
				</p>
				<Show when={data().gaps.length > 0} fallback={<p>No slot is open.</p>}>
					<ol class="ocp-reconcile-gap-list">
						<For each={data().gaps}>
							{(g) => (
								<li>
									<Link {...linkTo(g.address)}>{g.title ?? g.address}</Link>
									<span class="ocp-muted"> {g.words}</span>
								</li>
							)}
						</For>
					</ol>
				</Show>
			</section>
		</div>
	)
}

function PassageItem(props: {
	passage: PassageRow
	current: boolean
	section:
		| { id: string; address: string; title: string | null; printedNumber: string | null }
		| undefined
	sections: { id: string; address: string; title: string | null; printedNumber: string | null }[]
	sectionName: (s: {
		address: string
		title: string | null
		printedNumber: string | null
	}) => string
	linkTo: (address: string) => ReturnType<typeof sectionLink>
	may: boolean
	busy: boolean
	onPage: (page: number) => void
	decide: (
		action: 'keep' | 'drop' | 'move',
		toSectionId: string | null,
		reason: string | null,
	) => Promise<void>
}) {
	const [reason, setReason] = createSignal('')
	const [to, setTo] = createSignal('')
	const p = () => props.passage
	const inDraft = () => p().blockId !== null && p().sectionId !== null
	return (
		<li class="ocp-reconcile-item" data-state={p().state} data-current={props.current || undefined}>
			<div class="ocp-reconcile-item-head">
				<Chip colorBase={STATE_COLOUR[p().state]} variant="soft">
					{STATE_WORDS[p().state]}
				</Chip>
				<Show when={p().page}>
					{(n) => (
						<button type="button" class="ocp-link-button" onClick={() => props.onPage(n())}>
							p. {n()}
						</button>
					)}
				</Show>
				<Show when={p().heading}>
					{(h) => <span class="ocp-reconcile-heading">under “{h()}”</span>}
				</Show>
			</div>
			<blockquote>{p().text}</blockquote>
			<p class="ocp-reconcile-what">
				<Show
					when={
						(p().state === 'placed' || p().state === 'to-place' || p().state === 'moved') &&
						props.section
					}
				>
					{(s) => (
						<span>
							{p().state === 'moved' ? 'Moved to ' : p().state === 'placed' ? 'In ' : 'Put in '}
							<Link {...props.linkTo(s().address)}>{props.sectionName(s())}</Link>
							{p().state === 'to-place'
								? ', after the template’s words, until the team places it.'
								: '.'}
						</span>
					)}
				</Show>
				<Show when={p().state === 'covered'}>
					<span>
						The template says it, word for word
						<Show when={p().core} fallback={p().reason ? `: ${p().reason}` : '.'}>
							{(c) => (
								<>
									{' '}
									in <Link {...props.linkTo(c().address)}>{c().title ?? c().address}</Link>:
									<span class="ocp-reconcile-core">{c().text}</span>
								</>
							)}
						</Show>
					</span>
				</Show>
				<Show when={p().state === 'rule' && p().rule}>
					{(r) => (
						<span>
							Not migrated: {r().why} Decided by {r().decidedBy}
							{r().recordedIn ? ` (recorded in ${r().recordedIn})` : ''}.
						</span>
					)}
				</Show>
				{/* The team's reason in their words; the import's own finding as it says it. */}
				<Show when={p().state === 'dropped' && p().reason}>
					{(why) => (p().decidedBy ? <span>Dropped: “{why()}”</span> : <span>{why()}</span>)}
				</Show>
				<Show
					when={
						p().state !== 'dropped' && p().state !== 'covered' && p().state !== 'rule' && p().reason
					}
				>
					{(why) => <span class="ocp-muted"> {why()}</span>}
				</Show>
			</p>
			<Show when={props.may && inDraft()}>
				<div class="ocp-reconcile-actions">
					<Show when={p().state === 'to-place'}>
						<Button
							variant="outline"
							disabled={props.busy}
							onClick={() => void props.decide('keep', null, null)}
						>
							Keep it here
						</Button>
					</Show>
					<SelectControl
						value={to()}
						onChange={(e) => setTo(e.currentTarget.value)}
						aria-label="Move it to"
					>
						<option value="">Move it to…</option>
						<For each={props.sections.filter((s) => s.id !== p().sectionId)}>
							{(s) => <option value={s.id}>{props.sectionName(s)}</option>}
						</For>
					</SelectControl>
					<Button
						variant="outline"
						disabled={props.busy || to() === ''}
						onClick={() => void props.decide('move', to(), reason().trim() || null)}
					>
						Move
					</Button>
					<input
						type="text"
						placeholder="Why (needed to drop it)"
						value={reason()}
						onInput={(e) => setReason(e.currentTarget.value)}
						aria-label="Why"
					/>
					<Button
						variant="outline"
						disabled={props.busy || reason().trim() === ''}
						onClick={() => void props.decide('drop', null, reason())}
					>
						Drop it
					</Button>
				</div>
			</Show>
		</li>
	)
}
