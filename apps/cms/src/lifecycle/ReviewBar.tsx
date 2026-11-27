/**
 * Review mode's bar (decisions S14, 108, 112), in the editing toolbar's place at the top of
 * the text column: where the review stands, what the text shows (the changed sections
 * only, or everything with the changes marked; the changes marked, or the text as it
 * will publish), the way through the changes (J and K), and the way back to writing.
 * One switch for the page: every section flips together.
 */

import { Button, IconButton, Segmented } from '@aicolab/ui-solid'
import { createSignal, Show, useContext } from 'solid-js'
import { approveAsIssued, approveUndecided } from '#/server/lifecycle-fns.ts'
import { atLeast, DocumentContext, needsAttention } from './workspace.ts'
import './review.css'

export function ReviewBar() {
	const workspace = useContext(DocumentContext)
	const review = () => workspace.state().review
	// Approve as issued: a core's open review, for its admins.
	const asIssued = () => {
		const r = review()
		return workspace.document.kind === 'core' &&
			atLeast(workspace.role, 'admin') &&
			r &&
			r.decision === null
			? r
			: null
	}
	const [approving, setApproving] = createSignal(false)
	const [approvedNote, setApprovedNote] = createSignal<string | null>(null)
	const approve = async (reviewId: string) => {
		setApproving(true)
		try {
			const { approved } = await approveAsIssued({ data: { reviewId } })
			setApprovedNote(`${approved} section${approved === 1 ? '' : 's'} approved as issued.`)
			await workspace.refreshState()
		} catch (error) {
			setApprovedNote(error instanceof Error ? error.message : String(error))
		} finally {
			setApproving(false)
		}
	}
	// Approve every undecided section: an open review, for its reviewers. Asked twice, since
	// it decides everything left at once.
	const undecided = () => {
		const r = review()
		return atLeast(workspace.role, 'admin') && r && r.decision === null && r.total > r.decided
			? r
			: null
	}
	const [confirming, setConfirming] = createSignal(false)
	const approveAll = async (reviewId: string) => {
		setApproving(true)
		setConfirming(false)
		try {
			const { approved } = await approveUndecided({ data: { reviewId } })
			setApprovedNote(`${approved} section${approved === 1 ? '' : 's'} approved together.`)
			await workspace.refreshState()
		} catch (error) {
			setApprovedNote(error instanceof Error ? error.message : String(error))
		} finally {
			setApproving(false)
		}
	}
	const waiting = () => workspace.changeOrder().filter((e) => needsAttention(e, review())).length
	const standing = (): string => {
		const r = review()
		const n = workspace.state().changes.length
		if (!r)
			return workspace.state().published
				? `${n} change${n === 1 ? '' : 's'} since the published edition`
				: `${n} section${n === 1 ? '' : 's'} in the first edition`
		if (r.decision === 'approved') return 'The review is approved in full'
		if (r.decision === 'changes_requested')
			return `Changes asked for on ${r.changesRequested} of ${r.total}`
		return `${r.decided} of ${r.total} decided`
	}
	// In a pathway, changes core published for every pathway are marked apart (L-4).
	const coreChanged = () =>
		workspace.state().changes.some((c) => c.authors.some((a) => a.by === 'core'))
	const stepLabel = () => {
		const r = review()
		return r && r.decision === null
			? 'undecided'
			: r?.decision === 'changes_requested'
				? 'sent back'
				: 'change'
	}

	return (
		<div class="ocp-review-bar" role="toolbar" aria-label="Reading the changes">
			<p class="ocp-review-standing" aria-live="polite">
				{standing()}
			</p>
			<Show when={coreChanged()}>
				<p class="ocp-review-key-line">
					<ins data-ocp="insertion" data-by="core">
						Dashed
					</ins>{' '}
					changes are core’s, published for every pathway
				</p>
			</Show>
			<span class="ocp-review-switches">
				<Segmented
					label="Show"
					class="ocp-review-switch"
					options={[
						{ id: 'changed', label: 'Changed only' },
						{ id: 'everything', label: 'Everything' },
					]}
					value={workspace.reviewScope()}
					onChange={(scope) => workspace.setReviewScope(scope)}
				/>
				<Segmented
					label="Changes"
					class="ocp-review-switch"
					options={[
						{ id: 'marks', label: 'Marked' },
						{ id: 'clean', label: 'As it will publish' },
					]}
					value={workspace.diffView()}
					onChange={(view) => workspace.setDiffView(view)}
				/>
			</span>
			<span class="ocp-review-steps">
				<IconButton
					label={`Previous ${stepLabel()}`}
					title={`Previous ${stepLabel()} (K)`}
					disabled={waiting() === 0}
					onClick={() => workspace.goToChange(-1)}
				>
					<span aria-hidden="true">↑</span>
				</IconButton>
				<Button
					variant="outline"
					disabled={waiting() === 0}
					title={`Next ${stepLabel()} (J)`}
					onClick={() => workspace.goToChange(1)}
				>
					Next {stepLabel()} <span class="ocp-review-key">J</span>
				</Button>
				<IconButton
					label="Back to the text"
					title="Back to the text"
					onClick={() => workspace.setMode('edit')}
				>
					<span aria-hidden="true">✕</span>
				</IconButton>
			</span>
			{/* A core's sections no one has edited are the template as issued: approved in one
			    step (its admins'); a section someone edited keeps its own review. */}
			<Show when={asIssued()}>
				{(open) => (
					<p class="ocp-review-as-issued">
						<Button
							variant="solid"
							disabled={approving()}
							title="Approve every undecided section no one has edited in the CMS: its words are the template's as issued, read from the Word file and checked against it. Sections someone edited keep their own review."
							onClick={() => void approve(open().reviewId)}
						>
							{approving() ? 'Approving…' : 'Approve as issued'}
						</Button>
					</p>
				)}
			</Show>
			{/* Every section still undecided, approved in one step (decision 199): the reviewer's
			    own decision for all that are left; one already sent back stays sent back. */}
			<Show when={undecided()}>
				{(open) => (
					<p class="ocp-review-as-issued">
						<Show
							when={confirming()}
							fallback={
								<Button
									variant="outline"
									disabled={approving()}
									title="Approve every section of this review that has no decision yet, in one step. Sections already decided keep their decision."
									onClick={() => setConfirming(true)}
								>
									{approving() ? 'Approving…' : 'Approve every undecided section…'}
								</Button>
							}
						>
							<span>
								Approve all {open().total - open().decided} undecided sections without deciding
								each?
							</span>
							<Button variant="solid" onClick={() => void approveAll(open().reviewId)}>
								Approve them all
							</Button>
							<Button variant="outline" onClick={() => setConfirming(false)}>
								Cancel
							</Button>
						</Show>
					</p>
				)}
			</Show>
			<Show when={approvedNote()}>{(note) => <p class="ocp-review-as-issued">{note()}</p>}</Show>
		</div>
	)
}
