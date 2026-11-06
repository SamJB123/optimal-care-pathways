/**
 * The margin (decisions U4, U6, U9, U13, U15): the workspace's right-hand column — on a
 * phone, the drawer that rises from the bottom (ui-solid's ResponsiveInspector) — about
 * the section at the reading line, or the one the reader clicked into. In order:
 *
 *   - what the section is (decision 186): its mark and number — shared core content, shared
 *     content this pathway changed, the pathway's own to write, or added by the team;
 *   - in a pathway, the template's notes for it: each guidance note in the template's
 *     words with one control, Done, which folds it to "Done · name · date" (openable, for
 *     the reviewer); undoing restores it. The note's mark in the text's gutter lights
 *     while the note is under the pointer;
 *   - what can be done to the section: hide or show it; add a subsection; rename or
 *     delete one the team added; put it in the quick reference guide; for shared
 *     content, suggest a change or take an own copy of the whole section (Diverge; a
 *     block's own copy is on the toolbar); for shared content changed here, return to the
 *     shared version; for the pathway's own, start again from the template's words (each
 *     asks once, in place);
 *   - its review decision, its comments, and what the previous edition said.
 *
 * With nothing at the reading line (the top of a part, the overview) a pathway's margin
 * shows the template's instructions for the whole document.
 */

import {
	Button,
	Chip,
	Field,
	TextArea,
	TextInput,
	ToolPanelActions,
	ToolPanelSection,
} from '@aicolab/ui-solid'
import type { JSX } from '@solidjs/web'
import { Link } from '@tanstack/solid-router'
import {
	createMemo,
	createSignal,
	For,
	Loading,
	onSettled,
	Show,
	untrack,
	useContext,
} from 'solid-js'
import type { AuthoredChange } from '#/content/change-authors.ts'
import { type Drift, wordsOf } from '#/content/layers.ts'
import type { SectionNote } from '#/content/notes.ts'
import { RenderedBody } from '#/content/render.tsx'
import { ago, shortDate } from '#/lib/labels.ts'
import { legacyLink, sectionAnchor, workspaceLink } from '#/lib/links.ts'
import { legacyOriginsOf } from '#/server/legacy-fns.ts'
import type { SectionChange } from '#/server/lifecycle.ts'
import {
	acknowledgeDrift,
	addComment,
	decideSection,
	divergeSection,
	markNoteDone,
	revertSection,
	suggestionsForCore,
} from '#/server/lifecycle-fns.ts'
import {
	addSubsection,
	deleteSection,
	renameSection,
	setPointOfCare,
	setSectionHidden,
} from '#/server/structure-fns.ts'
import { readerNotes, setReaderNote } from '#/server/update-fns.ts'
import { divergedFrom, instructionsFor } from '#/server/workspace-fns.ts'
import { type MarginNote, marginNotesOf } from './guidance.ts'
import { CommentThread, Composer, SuggestionCard } from './Thread.tsx'
import {
	atLeast,
	type CommentAnchor,
	DocumentContext,
	layerWords,
	MARK_GLYPH,
	MARK_WORDS,
	MARKS_OF,
	markOf,
	sectionLabel,
} from './workspace.ts'
import './margin.css'

const LIT = 'ocp-lit-block'

/**
 * Lights one block of a section, by its `data-block-id`, or none (decision 177). It does this
 * with a style rule naming the block, not an attribute set on it: the editor redraws any node
 * whose DOM it did not write itself, so an attribute set inside it is gone at the next read.
 */
function lightBlock(sectionAnchorId: string, anchor: string | null) {
	let style = document.getElementById(LIT)
	if (!anchor) {
		style?.remove()
		return
	}
	if (!style) {
		style = document.createElement('style')
		style.id = LIT
		document.head.appendChild(style)
	}
	style.textContent = `#${CSS.escape(sectionAnchorId)} [data-block-id="${CSS.escape(anchor)}"] {
	border-radius: 0.3rem;
	outline: 2px solid color-mix(in oklab, var(--color-success) 45%, transparent);
	outline-offset: 0.35rem;
}`
}

export function Margin() {
	const workspace = useContext(DocumentContext)
	const section = createMemo(
		() => workspace.sections().find((s) => s.id === workspace.focused()) ?? null,
	)
	return (
		<div class="ocp-margin" data-guidance={workspace.guidance}>
			<Show when={section()} keyed fallback={<WholeDocument />}>
				{(s) => <SectionMargin sectionId={s.id} />}
			</Show>
		</div>
	)
}

/** A pathway's margin with no section in view: the template's instructions. */
function WholeDocument() {
	const workspace = useContext(DocumentContext)
	const instructions = createMemo(() =>
		instructionsFor({ data: { documentId: workspace.documentId } }),
	)
	return (
		<Show
			when={workspace.guidance === 'margin'}
			fallback={
				<section class="ocp-margin-quiet">
					<p class="ocp-margin-kicker">This template</p>
					<p>
						Scroll to a section, or click into one, and its actions and comments appear here. The
						marks in the spine say what each pathway gets:
					</p>
					<MarkKey kind="core" />
				</section>
			}
		>
			<section class="ocp-margin-whole" aria-labelledby="ocp-margin-whole">
				<p class="ocp-margin-kicker" id="ocp-margin-whole">
					For the whole document
				</p>
				<p class="ocp-muted">The marks in the spine say which content is whose:</p>
				<MarkKey kind={workspace.document.kind} />
				<Loading fallback={<p class="ocp-muted">Reading the template’s instructions…</p>}>
					<Show
						when={instructions().sections.length > 0}
						fallback={<p class="ocp-muted">The template gives no instructions of its own.</p>}
					>
						<p class="ocp-muted">
							From the {instructions().source}. Scroll to a section for its own notes.
						</p>
						<For each={instructions().sections}>
							{(s) => (
								<div class="ocp-margin-instruction" data-depth={s.depth}>
									<p class="ocp-margin-instruction-title">{s.title ?? s.address}</p>
									<Show when={s.body}>{(body) => <RenderedBody body={body()} />}</Show>
								</div>
							)}
						</For>
					</Show>
				</Loading>
			</section>
		</Show>
	)
}

/** What changed in a section since the published edition, in words. */
function changeLine(c: SectionChange, added: boolean, published: boolean): string {
	if (c.change === 'removal')
		return 'Hidden since the published edition: it and everything under it are left out.'
	if (added || !published) {
		const lead = published ? 'New in this draft' : 'Written for the first edition'
		return c.annotated.inserted > 0
			? `${lead}: ${c.annotated.inserted} characters`
			: `${lead}, not yet written`
	}
	// The diff counts words; links, formatting and layout can move without them.
	if (c.annotated.inserted === 0 && c.annotated.deleted === 0)
		return 'Changed since the published edition in its links, formatting or layout; the words are the same.'
	return `Changed since the published edition: ${c.annotated.inserted} characters added, ${c.annotated.deleted} removed`
}

function MarkKey(props: { kind: 'core' | 'pathway' }) {
	return (
		<dl class="ocp-margin-marks">
			<For each={MARKS_OF[props.kind]}>
				{(m) => (
					<div>
						<dt data-mark={m}>{MARK_GLYPH[m]}</dt>
						<dd>{MARK_WORDS[m]}</dd>
					</div>
				)}
			</For>
		</dl>
	)
}

function SectionMargin(props: { sectionId: string }) {
	const workspace = useContext(DocumentContext)
	const s = createMemo(() => workspace.sections().find((row) => row.id === props.sectionId) ?? null)
	const change = createMemo(
		() => workspace.state().changes.find((c) => c.sectionId === props.sectionId) ?? null,
	)
	const thread = createMemo(() =>
		workspace.comments().filter((c) => c.sectionId === props.sectionId),
	)
	const canEdit = () => atLeast(workspace.role, 'member')
	const [busy, setBusy] = createSignal(false)
	const [error, setError] = createSignal<string | null>(null)
	const run = async (action: () => Promise<unknown>) => {
		setBusy(true)
		setError(null)
		try {
			await action()
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e))
		} finally {
			setBusy(false)
		}
	}

	// ---- the template's notes (decision 177) -----------------------------------------
	// They sit beside the body, so typing never moves them: read once per section, and
	// again after a tick.
	const [sectionNotes, setSectionNotes] = createSignal<SectionNote[]>([])
	// ---- what core changed under this pathway (decision 164, L-7) ----------------------
	const [drift, setDrift] = createSignal<Drift[]>([])
	onSettled(() => {
		void workspace.bodies.load(props.sectionId).then((r) => {
			setSectionNotes(r.notes)
			setDrift(r.drift)
		})
		// Leaving, the margin puts out any block it lit.
		return () => lightBlock('', null)
	})
	const seen = (blockId: string) =>
		run(async () => {
			await acknowledgeDrift({ data: { sectionId: props.sectionId, blockId } })
			setDrift((list) => list.filter((d) => d.blockId !== blockId))
			workspace.bodies.forget(props.sectionId)
		})
	const notes = createMemo(() => marginNotesOf(sectionNotes()))
	/** The block a comment or suggestion asked for from the text is about, when it is in this
	 *  section (V-6, L-2). */
	const aboutHere = (kind: CommentAnchor['kind']): CommentAnchor | null => {
		const on = workspace.commentOn()
		return on && on.sectionId === props.sectionId && on.kind === kind ? on : null
	}
	const suggest = (body: string) =>
		run(async () => {
			const about = untrack(() => aboutHere('suggestion'))
			await addComment({
				data: {
					documentId: workspace.documentId,
					sectionId: props.sectionId,
					kind: 'suggestion',
					body,
					anchor: about?.blockId ?? null,
					quote: about?.quote ?? null,
				},
			})
			workspace.setCommentOn(null)
			await workspace.refreshComments()
		})
	/** The block a note governs, lit in the text while the note is pointed at. */
	const light = (anchor: string | null) =>
		lightBlock(sectionAnchor(untrack(() => s()?.address ?? '')), anchor)
	const tick = (id: string, done: boolean) =>
		run(async () => {
			const next = await markNoteDone({
				data: { sectionId: props.sectionId, noteId: id, done, by: workspace.selfName() },
			})
			setSectionNotes(next)
			workspace.bodies.forget(props.sectionId)
		})

	// ---- what the previous edition said -----------------------------------------------
	const origins = createMemo(() =>
		workspace.document.kind === 'pathway'
			? legacyOriginsOf({ data: { sectionId: props.sectionId } })
			: null,
	)
	const diverged = createMemo(() =>
		workspace.document.kind === 'core'
			? divergedFrom({ data: { sectionId: props.sectionId } })
			: null,
	)

	return (
		<Show when={s()}>
			{(row) => (
				<div class="ocp-margin-section">
					<header class="ocp-margin-head">
						<p class="ocp-margin-kicker">
							<span class="ocp-margin-mark" data-mark={markOf(row(), workspace.document.kind)}>
								{MARK_GLYPH[markOf(row(), workspace.document.kind)]}
							</span>
							{row().added
								? 'Added by this document’s team'
								: MARK_WORDS[markOf(row(), workspace.document.kind)]}
							<Show when={row().hidden}> · hidden</Show>
						</p>
						<Show when={layerWords(row())}>
							{(words) => <p class="ocp-margin-layers">{words()}</p>}
						</Show>
						<h2 class="ocp-margin-title">{sectionLabel(row())}</h2>
						<p class="ocp-margin-pin">
							<Show
								when={workspace.pinned() === row().id}
								fallback={<span class="ocp-muted">Following your reading</span>}
							>
								<span class="ocp-muted">Kept on this section · </span>
								<button type="button" class="ocp-link-button" onClick={() => workspace.focus(null)}>
									Follow my reading
								</button>
							</Show>
						</p>
						<Show when={row().updatedAt}>
							{(at) => (
								<p class="ocp-margin-meta ocp-muted">Last changed {ago(at(), Date.now())}</p>
							)}
						</Show>
						<Show when={change()}>
							{(c) => (
								<p class="ocp-margin-meta">
									{changeLine(c(), row().added, workspace.state().published !== null)}
								</p>
							)}
						</Show>
						<Show when={row().migrationNote}>
							{(note) => (
								<p class="ocp-margin-meta ocp-muted">
									{note().replace(/^(unplaced|proposed):\s*/, 'From the previous edition: ')}
								</p>
							)}
						</Show>
					</header>

					<Show when={error()}>
						{(text) => (
							<p class="ocp-margin-error" role="alert">
								{text()}
							</p>
						)}
					</Show>

					{/* Reading the changes, the decision leads; then, in a section shared with core,
					    which of the changes are core's and which this pathway's (L-4). */}
					<Show when={workspace.mode() === 'review'}>
						<ReviewDecision sectionId={row().id} />
						<Show when={change()?.authors.length ? change() : null}>
							{(c) => <WhoChanged authors={c().authors} />}
						</Show>
					</Show>

					<Show when={drift().length > 0}>
						<section class="ocp-margin-drift" aria-label="Core changed under this pathway">
							<p class="ocp-margin-kicker">Core changed</p>
							<For each={drift()}>
								{(d) => (
									<div
										class="ocp-drift"
										onPointerEnter={() => light(d.blockId)}
										onPointerLeave={() => light(null)}
									>
										<p>
											{d.kind === 'insert'
												? d.now
													? 'Core changed the block this pathway’s own text follows.'
													: 'Core removed the block this pathway’s own text followed; it now stands at the end of its place.'
												: d.now
													? `Core changed the words this pathway has its own ${d.kind === 'fill' ? 'fill' : 'copy'} of.`
													: `Core removed the block this pathway has its own ${d.kind === 'fill' ? 'fill' : 'copy'} of.`}
										</p>
										<Show when={d.was}>
											{(was) => (
												<p class="ocp-drift-text">
													<span>Was</span> {wordsOf(was())}
												</p>
											)}
										</Show>
										<Show when={d.now}>
											{(now) => (
												<p class="ocp-drift-text">
													<span>Now</span> {wordsOf(now())}
												</p>
											)}
										</Show>
										<Show when={canEdit()}>
											<Button variant="outline" disabled={busy()} onClick={() => seen(d.blockId)}>
												Seen
											</Button>
										</Show>
									</div>
								)}
							</For>
						</section>
					</Show>

					<Show when={notes().length > 0}>
						<section class="ocp-margin-notes" aria-label="The template’s notes for this section">
							<p class="ocp-margin-kicker">From the template</p>
							<For each={notes()}>
								{(note) => (
									<NoteView
										note={note}
										// Every section of a pathway keeps its own ticks: an owned one in
										// its notes, a shared one beside its layers (decision 161).
										canTick={canEdit() && workspace.document.kind === 'pathway'}
										onTick={tick}
										onLight={light}
										onFill={(anchor) => workspace.editors.get(props.sectionId)?.focusBlock(anchor)}
									/>
								)}
							</For>
						</section>
					</Show>

					<Show when={canEdit() && !row().apparatus && workspace.mode() === 'edit'}>
						<ToolPanelSection title="This section">
							<div class="ocp-margin-actions">
								<Confirming
									label={
										row().hidden
											? 'Show again'
											: `Hide ${row().printedNumber ?? 'this section'} from this ${workspace.document.kind === 'core' ? 'template' : 'pathway'}`
									}
									question={
										row().hidden
											? null
											: 'Hide it and everything under it? Its number stays reserved, the published page leaves it out, and your review request lists it. Show again brings it back as it was.'
									}
									confirm="Hide it"
									busy={busy()}
									onGo={() =>
										run(async () => {
											await setSectionHidden({
												data: { sectionId: row().id, hidden: !row().hidden },
											})
											await workspace.refreshState()
										})
									}
								/>
								<Show when={!row().hidden}>
									<AddSubsection
										busy={busy()}
										onAdd={(title) =>
											run(async () => {
												const children = workspace
													.sections()
													.filter((c) => c.parentId === row().id)
													.sort((a, b) => a.orderIndex - b.orderIndex)
												await addSubsection({
													data: { parentId: row().id, title, afterId: children.at(-1)?.id ?? null },
												})
												await workspace.refreshState()
											})
										}
									/>
									<Show when={!row().instructions}>
										<label class="ocp-margin-toggle">
											<input
												type="checkbox"
												checked={row().pointOfCare}
												disabled={busy()}
												onChange={(e) => {
													const on = e.currentTarget.checked
													void run(() => setPointOfCare({ data: { sectionId: row().id, on } }))
												}}
											/>
											<span>
												In the quick reference guide
												<small>
													The guide gathers the sections marked for use at the point of care.
												</small>
											</span>
										</label>
									</Show>
								</Show>
								<Show when={row().added}>
									<RenameSection
										current={row().title ?? ''}
										busy={busy()}
										onRename={(title) =>
											run(() => renameSection({ data: { sectionId: row().id, title } }))
										}
									/>
									<Confirming
										label="Delete this subsection"
										question="Delete it and its text? This cannot be undone once confirmed."
										confirm="Delete"
										danger
										busy={busy()}
										onGo={() =>
											run(async () => {
												await deleteSection({ data: { sectionId: row().id } })
												workspace.focus(null)
												await workspace.refreshState()
											})
										}
									/>
								</Show>
							</div>
						</ToolPanelSection>
					</Show>

					<Show
						when={
							workspace.document.kind === 'pathway' &&
							row().ownership === 'shared' &&
							row().pathwayOwnership === 'owned' &&
							canEdit() &&
							workspace.mode() === 'edit'
						}
					>
						<ToolPanelSection title="This pathway’s to write">
							<p class="ocp-muted">
								The template hands this section to the pathway: write in it directly. What the
								template wrote here is a starting point, and every word you change is this pathway’s
								own. Its notes are above; the toolbar leaves a block out or adds one after it.
							</p>
							{/* A change to the template's own words here, suggested from the text (L-2). */}
							<Show when={aboutHere('suggestion')}>
								<Composer
									label="Suggest a change to the template"
									action="Send the suggestion"
									busy={busy()}
									about={aboutHere('suggestion')}
									onClearAbout={() => workspace.setCommentOn(null)}
									onSubmit={(text) => suggest(text)}
								/>
							</Show>
							<Show when={row().layers}>
								<Confirming
									label="Start again from the template’s words"
									question="Start again from the template’s words? Everything this pathway wrote in the section is discarded."
									confirm="Start again"
									danger
									busy={busy()}
									onGo={() =>
										run(async () => {
											await revertSection({ data: { sectionId: row().id } })
											workspace.bodies.forget(row().id)
											await workspace.refreshState()
										})
									}
								/>
							</Show>
						</ToolPanelSection>
					</Show>

					<Show
						when={
							row().ownership === 'shared' &&
							row().pathwayOwnership !== 'owned' &&
							canEdit() &&
							workspace.mode() === 'edit'
						}
					>
						<ToolPanelSection title="Shared content">
							<p class="ocp-muted">
								Core’s words, which every pathway reads as written, are locked here. To change them
								for this pathway, take your own copy: of one block (Take own copy, on the toolbar,
								with the caret in it) or of the whole section. Each copy remembers core’s words, so
								a later change to core is shown, and Return to core puts core’s back. The toolbar
								also leaves a block out or adds one of your own after it. Or suggest the change to
								core itself, to the central team.
							</p>
							<Composer
								label="Suggest a change"
								action="Send the suggestion"
								busy={busy()}
								about={aboutHere('suggestion')}
								onClearAbout={() => workspace.setCommentOn(null)}
								onSubmit={(text) => suggest(text)}
								// A suggestion goes to the central team as a whole: it names no one.
							/>
							<Confirming
								label="Take your own copy of the whole section"
								question="Take your own copy of the whole section? Every block becomes this pathway’s to change. Each remembers core’s words: a later change to core is shown, and Return to the shared version puts core’s back."
								confirm="Take the copy"
								busy={busy()}
								onGo={() =>
									run(async () => {
										await divergeSection({ data: { sectionId: row().id } })
										workspace.bodies.forget(row().id)
										await workspace.refreshState()
									})
								}
							/>
						</ToolPanelSection>
					</Show>

					<Show
						when={
							((row().ownership === 'owned' && row().coreSectionId) ||
								(row().ownership === 'shared' &&
									row().pathwayOwnership !== 'owned' &&
									row().layers)) &&
							canEdit() &&
							workspace.mode() === 'edit'
						}
					>
						<ToolPanelSection title="This pathway’s changes to shared content">
							<Confirming
								label="Return to the shared version"
								question="Return to the shared version? This pathway’s own copies, additions and left-out blocks in the section are discarded; it reads core as written."
								confirm="Return to it"
								danger
								busy={busy()}
								onGo={() =>
									run(async () => {
										await revertSection({ data: { sectionId: row().id } })
										workspace.bodies.forget(row().id)
										await workspace.refreshState()
									})
								}
							/>
						</ToolPanelSection>
					</Show>

					{/* A population pathway's words to readers on the core blocks it leaves out or words
					    its own way (P-3): the layered reading shows them on that block. */}
					<Show
						when={
							workspace.document.audience === 'population' &&
							row().ownership === 'shared' &&
							row().pathwayOwnership !== 'owned' &&
							(row().layers?.omitted ?? 0) + (row().layers?.copies ?? 0) > 0 &&
							canEdit() &&
							workspace.mode() === 'edit'
						}
					>
						<Loading fallback={null}>
							<ReaderNotesPanel sectionId={row().id} />
						</Loading>
					</Show>

					<Show when={diverged()}>
						{(list) => (
							<Loading fallback={null}>
								<Show when={list().length > 0}>
									<ToolPanelSection title="Pathways with their own copy" meta={`${list().length}`}>
										<ul class="ocp-margin-list">
											<For each={list()}>
												{(p) => (
													<li>
														<Link {...workspaceLink(p.documentId)}>{p.name}</Link>
														<span class="ocp-muted">
															{' · '}
															{p.blocks < 0
																? 'the whole section'
																: `${p.blocks} block${p.blocks === 1 ? '' : 's'}`}
														</span>
													</li>
												)}
											</For>
										</ul>
									</ToolPanelSection>
								</Show>
							</Loading>
						)}
					</Show>

					<Show when={workspace.mode() === 'edit'}>
						<ReviewDecision sectionId={row().id} />
					</Show>

					<Show when={workspace.document.kind === 'core' && workspace.state().central}>
						<SectionSuggestions coreSectionId={row().id} />
					</Show>

					<ToolPanelSection
						title="Comments"
						meta={thread().length > 0 ? `${thread().length}` : undefined}
					>
						<CommentThread
							documentId={workspace.documentId}
							sectionId={row().id}
							comments={thread()}
							canWrite={canEdit()}
							onChanged={workspace.refreshComments}
							onLight={light}
							about={aboutHere('comment')}
							onAboutDone={() => workspace.setCommentOn(null)}
						/>
					</ToolPanelSection>

					<Show when={origins()}>
						{(found) => (
							<Loading fallback={<p class="ocp-muted">Looking up the previous edition…</p>}>
								<Show when={found().origins.length > 0}>
									<ToolPanelSection
										title="The previous edition said"
										meta={`${found().origins.length}`}
									>
										<p class="ocp-muted">
											From{' '}
											<Show when={found().legacySlug} fallback={found().legacyTitle}>
												{(slug) => <Link {...legacyLink(slug())}>{found().legacyTitle}</Link>}
											</Show>
											, as printed.
										</p>
										<For each={found().origins}>
											{(origin) => (
												<details class="ocp-origin">
													<summary>
														<strong>{origin.heading ?? origin.key}</strong>
														<span class="ocp-muted">
															{' '}
															· {origin.chars.toLocaleString()} characters
														</span>
													</summary>
													<Show when={origin.body}>{(b) => <RenderedBody body={b()} />}</Show>
												</details>
											)}
										</For>
									</ToolPanelSection>
								</Show>
							</Loading>
						)}
					</Show>
				</div>
			)}
		</Show>
	)
}

/**
 * The core blocks a population pathway's section leaves out or words its own way, each with
 * the pathway's words to readers (P-3): why it is not relevant, or how it differs, for its
 * group. The layered reading (a cancer pathway read with this one) shows them on the block.
 */
function ReaderNotesPanel(props: { sectionId: string }) {
	const [version, setVersion] = createSignal(0)
	const notes = createMemo(() => {
		version()
		return readerNotes({ data: { sectionId: props.sectionId } })
	})
	return (
		<ToolPanelSection title="Words to readers of the layered reading">
			<p class="ocp-muted">
				Read with a cancer pathway, each block below carries your note: why it is not relevant, or
				how it differs, for this group. Your own reading has the block out, or your words, as ever.
			</p>
			<For each={notes()}>
				{(n) => (
					<ReaderNoteField
						sectionId={props.sectionId}
						note={n}
						onSaved={() => setVersion((v) => v + 1)}
					/>
				)}
			</For>
		</ToolPanelSection>
	)
}

function ReaderNoteField(props: {
	sectionId: string
	note: { blockId: string; kind: 'left out' | 'own copy'; words: string; note: string | null }
	onSaved: () => void
}) {
	const [text, setText] = createSignal(untrack(() => props.note.note ?? ''))
	const [busy, setBusy] = createSignal(false)
	const [error, setError] = createSignal<string | null>(null)
	const save = async () => {
		setBusy(true)
		setError(null)
		try {
			await setReaderNote({
				data: { sectionId: props.sectionId, blockId: props.note.blockId, text: text() },
			})
			props.onSaved()
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e))
		} finally {
			setBusy(false)
		}
	}
	return (
		<div class="ocp-reader-note">
			<p class="ocp-muted">
				{props.note.kind === 'left out' ? 'Left out' : 'Your own words for'}: “
				{props.note.words.slice(0, 140)}
				{props.note.words.length > 140 ? '…' : ''}”
			</p>
			<Field label="Note for readers">
				<TextArea rows={2} value={text()} onInput={(e) => setText(e.currentTarget.value)} />
			</Field>
			<Show when={error()}>{(m) => <p class="ocp-margin-error">{m()}</p>}</Show>
			<ToolPanelActions>
				<Button
					variant="outline"
					disabled={busy() || text().trim() === (props.note.note ?? '')}
					onClick={() => void save()}
				>
					Save the note
				</Button>
			</ToolPanelActions>
		</div>
	)
}

/** What each kind of change is called, as the margin lists it. */
const CHANGE_WORDS: Record<AuthoredChange['kind'], string> = {
	changed: 'Changed',
	added: 'Added',
	removed: 'Removed',
	'left out': 'Left out',
	restored: 'Restored',
	'own copy': 'Own copy taken',
	filled: 'Filled',
	'back to core': 'Returned to core',
}

/** In a pathway's section shared with core, its changes since the published edition by who
 *  made them (L-4): this pathway's, which its reviewers decide, and core's, which the
 *  central team published for every pathway. The text's marks say the same: core's dashed. */
function WhoChanged(props: { authors: AuthoredChange[] }) {
	const mine = () => props.authors.filter((a) => a.by === 'pathway')
	const core = () => props.authors.filter((a) => a.by === 'core')
	return (
		<ToolPanelSection
			title="Who changed what"
			meta={`this pathway ${mine().length} · core ${core().length}`}
		>
			<Show when={mine().length > 0}>
				<p class="ocp-margin-kicker">This pathway</p>
				<ul class="ocp-authors" data-by="pathway">
					<For each={mine()}>{(a) => <AuthoredLine change={a} />}</For>
				</ul>
			</Show>
			<Show when={core().length > 0}>
				<p class="ocp-margin-kicker">Core, published for every pathway</p>
				<ul class="ocp-authors" data-by="core">
					<For each={core()}>{(a) => <AuthoredLine change={a} />}</For>
				</ul>
			</Show>
		</ToolPanelSection>
	)
}

function AuthoredLine(props: { change: AuthoredChange }) {
	const c = () => props.change
	return (
		<li>
			<strong>{CHANGE_WORDS[c().kind]}</strong>{' '}
			<Show
				when={c().blockId !== null}
				fallback={<span>the whole section: it was this pathway’s own copy</span>}
			>
				<Show when={c().now} fallback={<span class="ocp-authors-was">{c().was}</span>}>
					{(now) => <span>{now()}</span>}
				</Show>
				<Show when={c().now && c().was && c().was !== c().now ? c().was : null}>
					{(was) => (
						<span class="ocp-authors-was">
							<span>Was</span> {was()}
						</span>
					)}
				</Show>
			</Show>
		</li>
	)
}

/** One note from the template: open, or folded once done. */
function NoteView(props: {
	note: MarginNote
	canTick: boolean
	onTick: (id: string, done: boolean) => void
	onLight: (anchor: string | null) => void
	/** Put the caret where the note asks the pathway to write (decision 179). */
	onFill?: (anchor: string) => void
}) {
	const [open, setOpen] = createSignal(false)
	return (
		<Show
			when={props.note.kind === 'guidance' ? props.note : null}
			fallback={
				<div
					class="ocp-note"
					data-kind="instruction"
					onPointerEnter={() => props.onLight(props.note.anchor)}
					onPointerLeave={() => props.onLight(null)}
				>
					<p>{props.note.kind === 'instruction' ? props.note.text : ''}</p>
					<p class="ocp-muted ocp-note-sub">
						Written into core’s sentence: to keep or leave out the words it names, change the
						sentence (in shared content, take this pathway’s own copy of it first: Take own copy, on
						the toolbar).
					</p>
				</div>
			}
		>
			{(g) => (
				<div
					class="ocp-note"
					data-done={g().done ? '' : undefined}
					onPointerEnter={() => props.onLight(g().anchor)}
					onPointerLeave={() => props.onLight(null)}
				>
					<Show
						when={!g().done || open()}
						fallback={
							<button
								type="button"
								class="ocp-note-folded"
								onClick={() => setOpen(true)}
								title="Read the note"
							>
								Done{g().doneBy ? ` · ${g().doneBy}` : ''}
								{g().doneAt ? ` · ${shortDate(g().doneAt)}` : ''}
							</button>
						}
					>
						<For each={g().paragraphs}>{(p) => <p>{p}</p>}</For>
					</Show>
					<Show when={props.canTick}>
						<div class="ocp-note-controls">
							<Show when={!g().done && g().anchor && props.onFill ? g().anchor : null}>
								{(anchor) => (
									<button
										type="button"
										class="ocp-note-fill"
										title="Go to where this note asks you to write"
										onClick={() => props.onFill?.(anchor())}
									>
										Fill
									</button>
								)}
							</Show>
							<label class="ocp-note-tick" title="Done, or nothing to add">
								<input
									type="checkbox"
									checked={g().done}
									onChange={(e) => {
										props.onTick(g().id, e.currentTarget.checked)
										setOpen(false)
									}}
								/>
								Done
							</label>
						</div>
					</Show>
				</div>
			)}
		</Show>
	)
}

/** An action that asks once, in place: the button becomes the question and two answers. */
function Confirming(props: {
	label: string
	/** Null: no question, the button acts at once. */
	question: string | null
	confirm: string
	danger?: boolean
	busy: boolean
	onGo: () => void
}): JSX.Element {
	const [asking, setAsking] = createSignal(false)
	return (
		<Show
			when={asking()}
			fallback={
				<Button
					variant="outline"
					colorBase={props.danger ? 'error' : undefined}
					disabled={props.busy}
					onClick={() => (props.question === null ? props.onGo() : setAsking(true))}
				>
					{props.label}
				</Button>
			}
		>
			{/* biome-ignore lint/a11y/useSemanticElements: a question and its two buttons, named by the action; a fieldset's legend would sit on the border */}
			<div class="ocp-confirm" role="group" aria-label={props.label}>
				<p>{props.question}</p>
				<div class="ocp-confirm-actions">
					<Button
						variant="solid"
						colorBase={props.danger ? 'error' : undefined}
						disabled={props.busy}
						onClick={() => {
							setAsking(false)
							props.onGo()
						}}
					>
						{props.confirm}
					</Button>
					<Button variant="text" onClick={() => setAsking(false)}>
						Cancel
					</Button>
				</div>
			</div>
		</Show>
	)
}

function AddSubsection(props: { busy: boolean; onAdd: (title: string) => void }) {
	const [adding, setAdding] = createSignal(false)
	const [title, setTitle] = createSignal('')
	return (
		<Show
			when={adding()}
			fallback={
				<Button variant="outline" disabled={props.busy} onClick={() => setAdding(true)}>
					Add a subsection
				</Button>
			}
		>
			<form
				class="ocp-inline-form"
				onSubmit={(e) => {
					e.preventDefault()
					const t = title().trim()
					if (!t) return
					props.onAdd(t)
					setTitle('')
					setAdding(false)
				}}
			>
				<Field
					label="Heading of the new subsection"
					hint="Unnumbered, under this section. Your review request lists it."
				>
					<TextInput value={title()} onInput={(e) => setTitle(e.currentTarget.value)} autofocus />
				</Field>
				<ToolPanelActions>
					<Button type="submit" variant="solid" disabled={props.busy || !title().trim()}>
						Add it
					</Button>
					<Button type="button" variant="text" onClick={() => setAdding(false)}>
						Cancel
					</Button>
				</ToolPanelActions>
			</form>
		</Show>
	)
}

function RenameSection(props: {
	current: string
	busy: boolean
	onRename: (title: string) => void
}) {
	const [editing, setEditing] = createSignal(false)
	const [title, setTitle] = createSignal('')
	return (
		<Show
			when={editing()}
			fallback={
				<Button
					variant="outline"
					disabled={props.busy}
					onClick={() => {
						setTitle(props.current)
						setEditing(true)
					}}
				>
					Rename
				</Button>
			}
		>
			<form
				class="ocp-inline-form"
				onSubmit={(e) => {
					e.preventDefault()
					const t = title().trim()
					if (!t) return
					props.onRename(t)
					setEditing(false)
				}}
			>
				<Field label="Heading">
					<TextInput value={title()} onInput={(e) => setTitle(e.currentTarget.value)} autofocus />
				</Field>
				<ToolPanelActions>
					<Button type="submit" variant="solid" disabled={props.busy || !title().trim()}>
						Rename
					</Button>
					<Button type="button" variant="text" onClick={() => setEditing(false)}>
						Cancel
					</Button>
				</ToolPanelActions>
			</form>
		</Show>
	)
}

/** A change's standing in the open review: its decision, the reviewer's strip, and in
 *  review mode the way on to the next change. */
function ReviewDecision(props: { sectionId: string }) {
	const workspace = useContext(DocumentContext)
	const change = createMemo(
		() => workspace.state().changes.find((c) => c.sectionId === props.sectionId) ?? null,
	)
	const review = () => workspace.state().review
	const canDecide = () => {
		const r = review()
		return (
			r !== null && r.decision === null && r.superseded === 0 && atLeast(workspace.role, 'admin')
		)
	}
	const [busy, setBusy] = createSignal(false)
	const [error, setError] = createSignal<string | null>(null)
	const decide = async (decision: 'approved' | 'changes_requested', note: string | null) => {
		const r = review()
		if (!r) return
		setBusy(true)
		setError(null)
		try {
			await decideSection({
				data: { reviewId: r.reviewId, sectionId: props.sectionId, decision, note },
			})
			await workspace.refreshState()
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e))
		} finally {
			setBusy(false)
		}
	}
	return (
		<Show when={review() ? change() : null}>
			{(c) => (
				<ToolPanelSection title="Review decision">
					<Show
						when={c().decision}
						fallback={
							<p class="ocp-muted">
								Changed after the review was requested, so this review does not cover it. Ask for
								review again to include it.
							</p>
						}
					>
						{(pinned) => (
							<>
								<Show
									when={pinned().decision}
									fallback={<p class="ocp-muted">Waiting for a decision.</p>}
								>
									{(decision) => (
										<p>
											<Chip tone={decision() === 'approved' ? 'live' : 'accent'}>
												{decision() === 'approved' ? 'Approved' : 'Changes asked for'}
											</Chip>
											<Show when={pinned().note}>
												{(note) => <span class="ocp-muted"> {note()}</span>}
											</Show>
										</p>
									)}
								</Show>
								<Show when={canDecide()}>
									<DecisionStrip
										busy={busy()}
										onDecide={(decision, note) => void decide(decision, note)}
									/>
								</Show>
							</>
						)}
					</Show>
					<Show when={error()}>
						{(text) => (
							<p class="ocp-margin-error" role="alert">
								{text()}
							</p>
						)}
					</Show>
					<Show when={workspace.mode() === 'review'}>
						<Button variant="text" onClick={() => workspace.goToChange(1)}>
							Next change to read (J)
						</Button>
					</Show>
				</ToolPanelSection>
			)}
		</Show>
	)
}

function DecisionStrip(props: {
	busy: boolean
	onDecide: (decision: 'approved' | 'changes_requested', note: string | null) => void
}) {
	let note: HTMLTextAreaElement | undefined
	const written = () => note?.value.trim() || null
	return (
		<div class="ocp-decision">
			<Field label="A note for the drafter (optional)">
				<TextArea
					ref={(el) => {
						note = el
					}}
					rows={2}
				/>
			</Field>
			<ToolPanelActions>
				<Button
					variant="solid"
					colorBase="success"
					disabled={props.busy}
					onClick={() => props.onDecide('approved', written())}
				>
					Approve
				</Button>
				<Button
					variant="outline"
					colorBase="warning"
					disabled={props.busy}
					onClick={() => props.onDecide('changes_requested', written())}
				>
					Ask for changes
				</Button>
			</ToolPanelActions>
		</div>
	)
}

/** A core section's suggestions from the pathways that share it, for the central team:
 *  what they asked, and the answer, beside the text it is about. */
function SectionSuggestions(props: { coreSectionId: string }) {
	const workspace = useContext(DocumentContext)
	const [version, setVersion] = createSignal(0)
	const all = createMemo(() => {
		version()
		return suggestionsForCore({ data: { documentId: workspace.documentId } })
	})
	const here = () => all().filter((s) => s.coreSectionId === props.coreSectionId)
	const open = () => here().filter((s) => !s.resolvedAt).length
	return (
		<Loading fallback={null}>
			<Show when={here().length > 0}>
				<ToolPanelSection
					title="Suggestions from pathways"
					meta={open() > 0 ? `${open()} open` : 'all resolved'}
				>
					<For each={here()}>
						{(suggestion) => (
							<SuggestionCard
								suggestion={suggestion}
								onChanged={async () => {
									setVersion((v) => v + 1)
								}}
							/>
						)}
					</For>
				</ToolPanelSection>
			</Show>
		</Loading>
	)
}
