/**
 * The central migration rules on /admin (U-4, decision 194): decisions Cancer Australia takes
 * once that every later migration applies. Each names the heading the editions print a
 * passage under, and either the passage's opening words (the whole passage is left out) or
 * the sentences left out of it, with who decided, when, why and where it is recorded, and
 * what it has left out of the updates started so far. The central team records a rule, and
 * retires one (no migration after applies it) or restores it.
 */

import { Button, Field, Segmented, TextArea, TextInput } from '@aicolab/ui-solid'
import { createSignal, For, Show } from 'solid-js'
import { addRule, retireRule } from '#/server/update-fns.ts'
import type { RuleRow } from '#/update/rules-admin.ts'
import './migration-rules.css'

type Kind = 'opens' | 'sentences'

export function MigrationRules(props: {
	rules: RuleRow[]
	may: boolean
	onChanged: () => Promise<void> | void
}) {
	const [busy, setBusy] = createSignal(false)
	const [error, setError] = createSignal<string | null>(null)
	const [adding, setAdding] = createSignal(false)
	const [kind, setKind] = createSignal<Kind>('opens')
	const [heading, setHeading] = createSignal('')
	const [opens, setOpens] = createSignal('')
	const [sentences, setSentences] = createSignal('')
	const [why, setWhy] = createSignal('')
	const [decidedBy, setDecidedBy] = createSignal('')
	const [decidedOn, setDecidedOn] = createSignal('')
	const [recordedIn, setRecordedIn] = createSignal('')

	const act = async (go: () => Promise<unknown>) => {
		setBusy(true)
		setError(null)
		try {
			await go()
			await props.onChanged()
			return true
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e))
			return false
		} finally {
			setBusy(false)
		}
	}
	const record = async () => {
		const done = await act(() =>
			addRule({
				data: {
					heading: heading(),
					opens: kind() === 'opens' ? opens() : null,
					sentences: kind() === 'sentences' ? sentences().split('\n') : null,
					why: why(),
					decidedBy: decidedBy(),
					decidedOn: decidedOn() || null,
					recordedIn: recordedIn() || null,
				},
			}),
		)
		if (done) {
			for (const set of [
				setHeading,
				setOpens,
				setSentences,
				setWhy,
				setDecidedBy,
				setDecidedOn,
				setRecordedIn,
			])
				set('')
			setAdding(false)
		}
	}
	const standing = () => props.rules.filter((r) => r.retiredAt === null)
	const retired = () => props.rules.filter((r) => r.retiredAt !== null)

	return (
		<div class="ocp-rules">
			<p class="ocp-muted">
				Decisions taken once for every pathway’s migration: a passage the editions print under a
				heading, left out of every update that starts after, with who decided, when and why. An
				update already started keeps what its migration did; its team places its passages.
			</p>
			<Show when={error()}>
				{(m) => (
					<p class="ocp-rules-error" role="alert">
						{m()}
					</p>
				)}
			</Show>
			<ol class="ocp-rules-list">
				<For each={standing()}>
					{(r) => <RuleItem rule={r} may={props.may} busy={busy()} act={act} />}
				</For>
			</ol>
			<Show when={retired().length > 0}>
				<h3>Retired</h3>
				<ol class="ocp-rules-list" data-retired>
					<For each={retired()}>
						{(r) => <RuleItem rule={r} may={props.may} busy={busy()} act={act} />}
					</For>
				</ol>
			</Show>
			<Show when={props.may}>
				<Show
					when={adding()}
					fallback={
						<Button variant="outline" onClick={() => setAdding(true)}>
							Record a rule
						</Button>
					}
				>
					<form
						class="ocp-rules-form"
						onSubmit={(e) => {
							e.preventDefault()
							void record()
						}}
					>
						<h3>Record a rule</h3>
						<Field
							label="The heading the editions print it under"
							hint="Its words, without its number: “Initial referral”."
						>
							<TextInput value={heading()} onInput={(e) => setHeading(e.currentTarget.value)} />
						</Field>
						<Segmented
							label="What it leaves out"
							options={[
								{ id: 'opens' as Kind, label: 'The whole passage' },
								{ id: 'sentences' as Kind, label: 'Sentences of it' },
							]}
							value={kind()}
							onChange={(k) => setKind(k)}
						/>
						<Show
							when={kind() === 'opens'}
							fallback={
								<Field
									label="The sentences, each as printed"
									hint="One a line, word for word. The rest of the passage migrates."
								>
									<TextArea
										rows={4}
										value={sentences()}
										onInput={(e) => setSentences(e.currentTarget.value)}
									/>
								</Field>
							}
						>
							<Field
								label="The passage’s opening words, as printed"
								hint="Every passage under that heading opening with these words is left out."
							>
								<TextInput value={opens()} onInput={(e) => setOpens(e.currentTarget.value)} />
							</Field>
						</Show>
						<Field label="Why" hint="The decision, as it was taken.">
							<TextArea rows={2} value={why()} onInput={(e) => setWhy(e.currentTarget.value)} />
						</Field>
						<div class="ocp-rules-row">
							<Field label="Decided by">
								<TextInput
									value={decidedBy()}
									onInput={(e) => setDecidedBy(e.currentTarget.value)}
								/>
							</Field>
							<Field label="When" hint="As recorded: “2026-10”.">
								<TextInput
									value={decidedOn()}
									onInput={(e) => setDecidedOn(e.currentTarget.value)}
								/>
							</Field>
						</div>
						<Field label="Where it is recorded (optional)">
							<TextInput
								value={recordedIn()}
								onInput={(e) => setRecordedIn(e.currentTarget.value)}
							/>
						</Field>
						<div class="ocp-rules-actions">
							<Button variant="solid" type="submit" disabled={busy()}>
								Record it
							</Button>
							<Button variant="text" type="button" onClick={() => setAdding(false)}>
								Cancel
							</Button>
						</div>
					</form>
				</Show>
			</Show>
		</div>
	)
}

function RuleItem(props: {
	rule: RuleRow
	may: boolean
	busy: boolean
	act: (go: () => Promise<unknown>) => Promise<boolean>
}) {
	const r = () => props.rule
	return (
		<li>
			<p class="ocp-rules-heading">Under “{r().heading}”</p>
			<Show
				when={r().opens}
				fallback={
					<div>
						<p class="ocp-muted">Leaves out these sentences of the passage:</p>
						<For each={r().sentences ?? []}>{(s) => <blockquote>{s}</blockquote>}</For>
					</div>
				}
			>
				{(o) => (
					<div>
						<p class="ocp-muted">Leaves out the passage that opens:</p>
						<blockquote>{o()}…</blockquote>
					</div>
				)}
			</Show>
			<p>{r().why}</p>
			<p class="ocp-muted">
				{[
					`Decided by ${r().decidedBy}`,
					r().decidedOn,
					r().recordedIn ? `recorded in ${r().recordedIn}` : null,
				]
					.filter(Boolean)
					.join(' · ')}
			</p>
			<p class="ocp-rules-applied">
				<Show
					when={r().leftOut.length > 0}
					fallback={<span class="ocp-muted">Not yet applied in an update started.</span>}
				>
					Left out so far:{' '}
					{r()
						.leftOut.map((l) => `${l.name} (${l.passages} passage${l.passages === 1 ? '' : 's'})`)
						.join(', ')}
				</Show>
			</p>
			<Show when={props.may}>
				<Button
					variant="outline"
					disabled={props.busy}
					onClick={() =>
						void props.act(() =>
							retireRule({ data: { ruleId: r().id, retired: r().retiredAt === null } }),
						)
					}
				>
					{r().retiredAt === null ? 'Retire' : 'Restore'}
				</Button>
			</Show>
		</li>
	)
}
