/**
 * Publishing, as a proof sheet (decisions U16, S15; it replaces the step-by-step wizard):
 * the edition's imprint as the published page will set it, live as the label and the
 * release notes are written; the readiness checklist, each item naming the sections it
 * is about as links into them; every change the edition carries, grouped by step, with
 * its marks; then the sign-off. The result is said in place, with the published pages
 * to open. The gate is the server's (decision 99): read when the sheet opens, enforced
 * again at publish. Central members reach this.
 */

import { Button, Checkbox, Field, TextArea, TextInput } from '@aicolab/ui-solid'
import { Link } from '@tanstack/solid-router'
import { createMemo, createSignal, For, Loading, Show, useContext } from 'solid-js'
import { canOverridePublishCheck, PUBLISH_OVERRIDE_REASON_MAX } from '#/content/publish-override.ts'
import { RenderedBody } from '#/content/render.tsx'
import { changeSize, imprintDate } from '#/lib/labels.ts'
import {
	draftDocxHref,
	draftGuideDocxHref,
	draftPdfHref,
	guideLink,
	pdfHref,
	previewLink,
	publishedLink,
	sectionLink,
} from '#/lib/links.ts'
import { bandLabel, type SpineBand, spineOf } from '#/lib/outline.ts'
import type { GateItem } from '#/server/lifecycle.ts'
import { publishDocument, publishReadiness } from '#/server/lifecycle-fns.ts'
import { openItems } from '#/server/update-fns.ts'
import { inQrgPart } from '#/template/templates.ts'
import { LayerReportList } from './LayerReport.tsx'
import { type ChangeEntry, DocumentContext, sectionLabel } from './workspace.ts'
import './proof.css'

const LEVEL_GLYPH: Record<GateItem['level'], string> = { block: '✕', warn: '!', ok: '✓' }

/** How a change reads in the proof: what kind, and where the review left it. */
function changeTag(e: ChangeEntry, published: boolean): string {
	const kind =
		e.change.change === 'removal'
			? 'Removed'
			: e.section.added || !published
				? 'New'
				: `Changed ${changeSize(e.change.annotated)}`
	// In a section shared with core, whose changes they are (L-4).
	const mine = e.change.authors.filter((a) => a.by === 'pathway').length
	const core = e.change.authors.filter((a) => a.by === 'core').length
	const who =
		e.change.authors.length > 0
			? ` · ${[mine > 0 ? `this pathway ${mine}` : null, core > 0 ? `core ${core}` : null].filter(Boolean).join(', ')}`
			: ''
	const decided = e.change.decision?.decision
	return decided === 'approved'
		? `${kind}${who} · approved`
		: decided === 'changes_requested'
			? `${kind}${who} · sent back`
			: `${kind}${who}`
}

export function ProofSheet(props: { onClose: () => void }) {
	const workspace = useContext(DocumentContext)
	const readiness = createMemo(() =>
		publishReadiness({ data: { documentId: workspace.documentId } }),
	)
	const [label, setLabel] = createSignal('')
	const [notes, setNotes] = createSignal('')
	const [signed, setSigned] = createSignal(false)
	const [override, setOverride] = createSignal(false)
	const [overrideReason, setOverrideReason] = createSignal('')
	const canOverride = () =>
		readiness().blocked &&
		readiness()
			.items.filter((item) => item.level === 'block')
			.every((item) => canOverridePublishCheck(item.key))
	const overriding = () => canOverride() && override()
	// The blocking checks publishing anyway cannot pass, named as the gate names them.
	const firmBlocks = () =>
		readiness()
			.items.filter((item) => item.level === 'block' && !canOverridePublishCheck(item.key))
			.map((item) => item.message)
	const [busy, setBusy] = createSignal(false)
	const [error, setError] = createSignal<string | null>(null)
	const [done, setDone] = createSignal<{ versionNo: number; at: number } | null>(null)
	const now = Date.now()
	const state = () => workspace.state()
	const editionNo = () => state().draft.versionNo

	/** The changes grouped by the step they sit in, in reading order. */
	const groups = createMemo(() => {
		const bands = spineOf(workspace.sections())
		const bandOf = new Map<string, SpineBand>()
		for (const band of bands) for (const s of band.sections) bandOf.set(s.id, band.band)
		const out: { band: SpineBand; entries: ChangeEntry[] }[] = []
		for (const entry of workspace.changeOrder()) {
			const band = bandOf.get(entry.section.id) ?? 'back'
			const last = out.at(-1)
			if (last?.band === band) last.entries.push(entry)
			else out.push({ band, entries: [entry] })
		}
		return out
	})

	const publish = async () => {
		if (busy()) return
		if (!signed()) {
			setError('Confirm that you have read this proof before publishing.')
			return
		}
		if (overriding() && !overrideReason().trim()) {
			setError('Give a reason for publishing with outstanding checks.')
			return
		}
		setBusy(true)
		setError(null)
		try {
			const result = await publishDocument({
				data: {
					documentId: workspace.documentId,
					label: label().trim() || null,
					releaseNotes: notes().trim() || null,
					...(overriding() ? { overrideReason: overrideReason().trim() } : {}),
				},
			})
			setDone({ versionNo: result.versionNo, at: Date.now() })
			await workspace.refreshState()
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e))
		} finally {
			setBusy(false)
		}
	}

	return (
		<div class="ocp-proof">
			<Show
				when={done()}
				fallback={
					<>
						<p class="ocp-proof-lead">
							The proof of edition {editionNo()}: what readers will get when you publish. Read it
							through, then sign it off.
						</p>
						<p class="ocp-proof-links">
							<Link {...previewLink(workspace.documentId)}>Open the preview</Link>
							<a href={draftPdfHref(workspace.documentId)}>Download as PDF</a>
							<a href={draftDocxHref(workspace.documentId)}>Download as Word</a>
							<Show when={workspace.sections().some((s) => inQrgPart(s.address))}>
								<a href={draftGuideDocxHref(workspace.documentId)}>
									Download the quick reference guide as Word
								</a>
							</Show>
						</p>

						<section class="ocp-proof-imprint" aria-labelledby="ocp-proof-imprint">
							<h3 id="ocp-proof-imprint">The imprint, as it will read</h3>
							<div class="ocp-proof-imprint-grid">
								<div class="ocp-proof-specimen" aria-live="polite">
									<p class="ocp-proof-specimen-kicker">Optimal Care Pathways · published</p>
									<p class="ocp-proof-specimen-title">{workspace.document.title}</p>
									<p class="ocp-proof-specimen-meta">
										{[`Version ${editionNo()}`, label().trim() || null, imprintDate(now)]
											.filter((part) => part)
											.join(' · ')}
									</p>
									<Show when={notes().trim()}>
										{(text) => <p class="ocp-proof-specimen-notes">{text()}</p>}
									</Show>
								</div>
								<div class="ocp-proof-fields">
									<Field
										label="Edition label (optional)"
										hint="How the edition is named, as the print names it: “Third edition”."
									>
										<TextInput value={label()} onInput={(e) => setLabel(e.currentTarget.value)} />
									</Field>
									<Field
										label="Release notes"
										hint="What changed, for the people who read the pathway."
									>
										<TextArea
											rows={4}
											value={notes()}
											onInput={(e) => setNotes(e.currentTarget.value)}
										/>
									</Field>
								</div>
							</div>
						</section>

						<Loading fallback={<p class="ocp-muted">Checking the draft against the gate…</p>}>
							<section aria-labelledby="ocp-proof-ready">
								<h3 id="ocp-proof-ready">Ready to publish?</h3>
								<ul class="ocp-gate">
									<For each={readiness().items}>
										{(item) => (
											<li data-level={item.level}>
												<span class="ocp-gate-glyph" aria-hidden="true">
													{LEVEL_GLYPH[item.level]}
												</span>
												<span>
													{item.message}
													<Show when={item.level !== 'ok' && (item.sections?.length ?? 0) > 0}>
														<span class="ocp-proof-where">
															<For each={(item.sections ?? []).slice(0, 12)}>
																{(address) => (
																	<SectionLink address={address} onFollow={props.onClose} />
																)}
															</For>
															<Show when={(item.sections?.length ?? 0) > 12}>
																<span class="ocp-muted">
																	and {(item.sections?.length ?? 0) - 12} more
																</span>
															</Show>
														</span>
													</Show>
												</span>
											</li>
										)}
									</For>
								</ul>
							</section>
						</Loading>

						<Show when={workspace.document.kind === 'pathway'}>
							<Loading fallback={null}>
								<DecidedSlots onFollow={props.onClose} />
							</Loading>
						</Show>

						<section aria-labelledby="ocp-proof-changes">
							<h3 id="ocp-proof-changes">
								What changes: {workspace.changeOrder().length}{' '}
								{workspace.changeOrder().length === 1 ? 'section' : 'sections'}
							</h3>
							<For each={groups()}>
								{(group) => (
									<div class="ocp-proof-group">
										<h4>
											{bandLabel(group.band)} <span class="ocp-muted">{group.entries.length}</span>
										</h4>
										<For each={group.entries}>
											{(entry) => (
												<ProofChange entry={entry} published={state().published !== null} />
											)}
										</For>
									</div>
								)}
							</For>
						</section>

						{/* What the edition does inside the sections it shares with core (L-4). */}
						<LayerReportList layers={state().structure.layers} />

						<form
							class="ocp-proof-sign"
							aria-labelledby="ocp-proof-sign"
							onSubmit={(e) => {
								e.preventDefault()
								void publish()
							}}
						>
							<h3 id="ocp-proof-sign">Sign off</h3>
							<Checkbox
								required
								name="signed"
								disabled={busy()}
								checked={signed()}
								onChange={(e) => setSigned(e.currentTarget.checked)}
							>
								I have read this proof of edition {editionNo()}.
							</Checkbox>
							<Loading fallback={null}>
								<Show when={canOverride()}>
									<Checkbox
										checked={override()}
										disabled={busy()}
										onChange={(e) => setOverride(e.currentTarget.checked)}
									>
										Publish anyway with the outstanding checks listed above.
									</Checkbox>
									<Show when={override()}>
										<Field
											label="Reason for publishing anyway (required)"
											hint="Your reason and the outstanding checks will be recorded in the audit history. This does not approve the reviews."
										>
											<TextArea
												name="overrideReason"
												required
												rows={3}
												maxlength={PUBLISH_OVERRIDE_REASON_MAX}
												value={overrideReason()}
												disabled={busy()}
												onInput={(e) => {
													setOverrideReason(e.currentTarget.value)
													e.currentTarget.setCustomValidity(
														e.currentTarget.value.trim()
															? ''
															: 'Enter a reason for publishing anyway.',
													)
												}}
											/>
										</Field>
									</Show>
								</Show>
							</Loading>
							<Show when={error()}>
								{(text) => (
									<p class="ocp-proof-error" role="alert">
										{text()}
									</p>
								)}
							</Show>
							<Loading fallback={null}>
								<div class="ocp-proof-actions">
									<Button
										variant="solid"
										type="submit"
										disabled={(readiness().blocked && !overriding()) || busy()}
									>
										{busy()
											? 'Publishing…'
											: overriding()
												? 'Publish anyway'
												: `Publish edition ${editionNo()}`}
									</Button>
									<Show when={readiness().blocked}>
										<span class="ocp-muted">
											{canOverride()
												? 'Resolve the checks above, or publish anyway with a reason.'
												: `Publishing anyway cannot pass ${firmBlocks().length === 1 ? 'this check' : 'these checks'}: ${firmBlocks().join(' ')}`}
										</span>
									</Show>
								</div>
							</Loading>
						</form>
					</>
				}
			>
				{(result) => (
					<section class="ocp-proof-done" role="status">
						<p class="ocp-proof-done-title">
							Edition {result().versionNo}
							{label().trim() ? `, ${label().trim()},` : ''} is published,{' '}
							{imprintDate(result().at)}.
						</p>
						<p>
							Readers now get it at its address. The draft of edition {result().versionNo + 1} is
							open for the next changes.
						</p>
						<p class="ocp-proof-links">
							<Link {...publishedLink(workspace.document.slug)}>The published page</Link>
							<Show when={workspace.document.kind === 'pathway'}>
								<Link {...guideLink(workspace.document.slug)}>The quick reference guide</Link>
							</Show>
							<a href={pdfHref(workspace.document.slug)}>The PDF</a>
						</p>
						<Button variant="outline" onClick={props.onClose}>
							Back to the draft
						</Button>
					</section>
				)}
			</Show>
		</div>
	)
}

/**
 * The slots this edition publishes without (V-2, decision 193): each deferred to the next
 * review with its reason, and each the team recorded "Nothing to add" with when. Neither
 * publishes; the proof lists them so the sign-off is of what readers will not get too.
 */
function DecidedSlots(props: { onFollow: () => void }) {
	const workspace = useContext(DocumentContext)
	const items = createMemo(() => openItems({ data: { documentId: workspace.documentId } }))
	const deferred = createMemo(() => items().slots.filter((s) => s.decision?.kind === 'deferred'))
	const nothing = createMemo(() => items().slots.filter((s) => s.decision?.kind === 'nothing'))
	const by = (decidedBy: string) =>
		decidedBy.startsWith('word:') ? 'in the Word draft' : 'recorded'
	return (
		<Show when={deferred().length + nothing().length > 0}>
			<section class="ocp-proof-slots" aria-labelledby="ocp-proof-slots">
				<h3 id="ocp-proof-slots">Slots this edition publishes without</h3>
				<Show when={deferred().length > 0}>
					<h4>
						Deferred to the next review <span class="ocp-muted">{deferred().length}</span>
					</h4>
					<ul class="ocp-proof-slot-list">
						<For each={deferred()}>
							{(s) => (
								<li>
									<SectionLink address={s.address} onFollow={props.onFollow} />
									<span class="ocp-proof-slot-words">{s.words}</span>
									<span>
										Why: “{s.decision?.reason}”{' '}
										<span class="ocp-muted">· {by(s.decision?.decidedBy ?? '')}</span>
									</span>
								</li>
							)}
						</For>
					</ul>
				</Show>
				<Show when={nothing().length > 0}>
					<h4>
						Nothing to add <span class="ocp-muted">{nothing().length}</span>
					</h4>
					<ul class="ocp-proof-slot-list">
						<For each={nothing()}>
							{(s) => (
								<li>
									<SectionLink address={s.address} onFollow={props.onFollow} />
									<span class="ocp-proof-slot-words">{s.words}</span>
									<span class="ocp-muted">
										{by(s.decision?.decidedBy ?? '')}{' '}
										{imprintDate(s.decision?.decidedAt ?? Date.now())}
									</span>
								</li>
							)}
						</For>
					</ul>
				</Show>
			</section>
		</Show>
	)
}

/** A section a gate item names, as a link into the workspace (following it closes the
 *  sheet); plain text when the section is not on the page. */
function SectionLink(props: { address: string; onFollow: () => void }) {
	const workspace = useContext(DocumentContext)
	const found = createMemo(() => {
		const s = workspace.sections().find((row) => row.address === props.address)
		if (!s) return null
		let root = s
		for (
			let parent = root.parentId
				? workspace.sections().find((r) => r.id === root.parentId)
				: undefined;
			parent;
			parent = root.parentId ? workspace.sections().find((r) => r.id === root.parentId) : undefined
		)
			root = parent
		return {
			label: sectionLabel(s),
			to: sectionLink(workspace.documentId, root.address, s.address),
		}
	})
	return (
		<Show when={found()} fallback={<span>{props.address}</span>}>
			{(link) => (
				<Link {...link().to} onClick={() => props.onFollow()}>
					{link().label}
				</Link>
			)}
		</Show>
	)
}

/** One change in the proof: its heading and tag, and — once opened — its marked text. */
function ProofChange(props: { entry: ChangeEntry; published: boolean }) {
	const workspace = useContext(DocumentContext)
	const [open, setOpen] = createSignal(false)
	return (
		<details
			class="ocp-proof-change"
			data-change={props.entry.change.change}
			onToggle={(e) => setOpen(e.currentTarget.open)}
		>
			<summary>
				<span class="ocp-proof-change-label">{sectionLabel(props.entry.section)}</span>
				<span class="ocp-proof-change-tag">{changeTag(props.entry, props.published)}</span>
			</summary>
			<Show when={open()}>
				<RenderedBody
					body={props.entry.change.annotated.body}
					derived={workspace.derived}
					guidance={workspace.guidance}
				/>
			</Show>
		</details>
	)
}
