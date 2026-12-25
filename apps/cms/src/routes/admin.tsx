/**
 * /admin — the deployment's administration (decision S11): the doors a fresh or re-seeded
 * deployment needs (set up the central organisation; finalise the legacy imports), the
 * register of every document's family colour, the central team, and the core templates.
 * Each door says in one sentence what is waiting and reports what it did in place.
 */

import { Button } from '@aicolab/ui-solid'
import { createFileRoute, Link, useRouter } from '@tanstack/solid-router'
import { createMemo, createSignal, For, Show } from 'solid-js'
import { AccentEditor } from '#/components/AccentEditor.tsx'
import { Masthead } from '#/components/Masthead.tsx'
import { MigrationRules } from '#/components/MigrationRules.tsx'
import { TeamPanel } from '#/components/TeamPanel.tsx'
import { familyStyle } from '#/lib/family.ts'
import {
	draftDocxHref,
	draftGuideDocxHref,
	fidelityLink,
	homeLink,
	publishedLink,
	suggestionsLink,
	workspaceLink,
} from '#/lib/links.ts'
import { requireSession } from '#/lib/require-session.ts'
import { adminSnapshot } from '#/server/admin.ts'
import { bootstrapCentral } from '#/server/documents.ts'
import { finaliseLegacyImports } from '#/server/legacy-fns.ts'
import { centralTeam } from '#/server/team-fns.ts'
import { centralRules } from '#/server/update-fns.ts'
import { TERMS_TO_WRITE } from '#/template/glossary.ts'
import './admin.css'

export const Route = createFileRoute('/admin')({
	beforeLoad: requireSession,
	loader: async () => {
		const admin = await adminSnapshot()
		// The central team and its migration rules are the central organisation's own: shown
		// to its members only.
		const [team, rules] = admin.central
			? await Promise.all([centralTeam(), centralRules()])
			: [null, null]
		return { admin, team, rules }
	},
	component: AdminPage,
})

function AdminPage() {
	const data = Route.useLoaderData()
	const router = useRouter()
	const [busy, setBusy] = createSignal(false)
	const [report, setReport] = createSignal<{ tone: 'done' | 'error'; text: string } | null>(null)

	const run = async (door: () => Promise<string>) => {
		setBusy(true)
		setReport(null)
		try {
			setReport({ tone: 'done', text: await door() })
			await router.invalidate()
		} catch (error) {
			setReport({ tone: 'error', text: error instanceof Error ? error.message : String(error) })
		} finally {
			setBusy(false)
		}
	}

	const cores = createMemo(() => data().admin.documents.filter((doc) => doc.kind === 'core'))
	/** The register, as the atlas groups it: the core templates, then each kind of pathway. */
	const colourGroups = createMemo(() => {
		const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
		const docs = data().admin.documents
		return [
			{
				label: 'Core templates',
				documents: docs.filter((doc) => doc.kind === 'core').toSorted(byName),
			},
			{
				label: 'Cancer-specific pathways',
				documents: docs
					.filter((doc) => doc.kind === 'pathway' && doc.audience === 'cancer')
					.toSorted(byName),
			},
			{
				label: 'Population pathways',
				documents: docs
					.filter((doc) => doc.kind === 'pathway' && doc.audience === 'population')
					.toSorted(byName),
			},
		].filter((group) => group.documents.length > 0)
	})

	const setUp = () =>
		run(async () => {
			const result = await bootstrapCentral()
			return `The central organisation is set up and owns ${result.adoptedCoreDocuments} core documents.${result.lead ? ' You are its lead.' : ''}`
		})

	const finalise = () =>
		run(async () => {
			const result = await finaliseLegacyImports()
			const made = `${result.finalised.length} organisation${result.finalised.length === 1 ? '' : 's'} created, ${result.rendered} published sections rendered, ${result.indexed} edition${result.indexed === 1 ? '' : 's'} added to the public search index.`
			if (result.errors.length > 0)
				throw new Error(`${made} Not finalised: ${result.errors.join('; ')}.`)
			return made
		})

	return (
		<>
			<Masthead
				crumbs={[{ label: 'Pathways', link: homeLink() }, { label: 'Administration' }]}
				central={data().admin.central}
			/>
			<main class="ocp-admin">
				<h1>Administration</h1>
				<Show when={report()}>
					{(r) => (
						<p
							class="ocp-admin-report"
							data-tone={r().tone}
							role={r().tone === 'error' ? 'alert' : 'status'}
						>
							{r().text}
						</p>
					)}
				</Show>

				<section class="ocp-admin-section" aria-labelledby="ocp-admin-deployment">
					<h2 id="ocp-admin-deployment">This deployment</h2>
					<Show
						when={
							data().admin.setUp ||
							data().admin.leadless ||
							data().admin.pending.length > 0 ||
							data().admin.unsearched > 0
						}
						fallback={
							<p class="ocp-muted">
								Nothing is waiting: the central organisation owns the core templates and every
								import is finalised.
							</p>
						}
					>
						<Show when={data().admin.setUp}>
							<div class="ocp-admin-door">
								<p>
									The core templates have no owner yet. Setting up creates (or finds) the central
									organisation, makes you its lead, and hands it the core templates. Only an
									administrator listed for this deployment can do this.
								</p>
								<Button variant="solid" disabled={busy()} onClick={() => void setUp()}>
									Set up the central organisation
								</Button>
							</div>
						</Show>
						<Show when={!data().admin.setUp && data().admin.leadless}>
							<div class="ocp-admin-door">
								<p>
									The central organisation has no lead, so nobody can review the core templates or
									manage its team. An administrator listed for this deployment can take the lead.
								</p>
								<Button variant="solid" disabled={busy()} onClick={() => void setUp()}>
									Take the lead of the central organisation
								</Button>
							</div>
						</Show>
						<Show when={data().admin.pending.length > 0}>
							<div class="ocp-admin-door">
								<p>
									{data().admin.pending.length} imported{' '}
									{data().admin.pending.length === 1 ? 'pathway has' : 'pathways have'} a printed
									edition and a draft migrated from it, but no organisation. Finalising creates each
									organisation with you as its lead. Nothing is published: each printed edition
									stays the record until its pathway publishes its next edition.
								</p>
								<ul class="ocp-admin-pending">
									<For each={data().admin.pending}>{(p) => <li>{p.name}</li>}</For>
								</ul>
								<Button variant="solid" disabled={busy()} onClick={() => void finalise()}>
									Finalise legacy imports
								</Button>
							</div>
						</Show>
						<Show when={data().admin.pending.length === 0 && data().admin.unsearched > 0}>
							<div class="ocp-admin-door">
								<p>
									{data().admin.unsearched} printed{' '}
									{data().admin.unsearched === 1 ? 'edition is' : 'editions are'} served by the API
									but not found by its search yet. Adding them indexes each edition’s sections;
									nothing is published or changed.
								</p>
								<Button variant="solid" disabled={busy()} onClick={() => void finalise()}>
									Add printed editions to search
								</Button>
							</div>
						</Show>
					</Show>
				</section>

				<Show when={data().team}>
					{(view) => (
						<section class="ocp-admin-section" aria-labelledby="ocp-admin-team">
							<h2 id="ocp-admin-team">The central team</h2>
							<p class="ocp-muted">
								Cancer Australia reviews and publishes every pathway, and writes the core templates.
								Here, a reviewer decides reviews of the core templates and a drafter edits them. A
								pathway's own team is on that pathway's Team page.
							</p>
							<TeamPanel
								team={view().team}
								standing={view().standing}
								members={view().members}
								onLeft={() => void router.invalidate()}
							/>
						</section>
					)}
				</Show>

				{/* The terms the templates link that core's glossary does not define yet (V-5;
				    decision 195): for the central team to write in the cores' Glossary. */}
				<Show when={data().admin.central}>
					<section class="ocp-admin-section" aria-labelledby="ocp-admin-terms">
						<h2 id="ocp-admin-terms">Glossary terms to write</h2>
						<p class="ocp-muted">
							The templates link these {TERMS_TO_WRITE.length} terms, which core’s glossary does not
							define yet. Each reads as plain words until an entry defines it in a core document’s
							Glossary.
						</p>
						<p>{TERMS_TO_WRITE.join(' · ')}</p>
					</section>
				</Show>
				<Show when={data().admin.central}>
					<section class="ocp-admin-section" aria-labelledby="ocp-admin-cores">
						<h2 id="ocp-admin-cores">The core templates</h2>
						<ul class="ocp-admin-cores">
							<For each={cores()}>
								{(core) => (
									<li style={familyStyle(core.accent)}>
										<Link class="ocp-admin-core-name" {...workspaceLink(core.id)}>
											{core.name}
										</Link>
										<span class="ocp-admin-core-links">
											<Show
												when={core.published}
												fallback={<span class="ocp-muted">Not yet published</span>}
											>
												<Link {...publishedLink(core.slug)}>The published page</Link>
											</Show>
											<Link {...suggestionsLink(core.id)}>Suggestions from pathways</Link>
											<Link {...fidelityLink(core.id)}>Against the template source</Link>
											{/* As its template, instructions, prompts and placeholders included, for
											    Cancer Australia's Word process (X-2). */}
											<a href={draftDocxHref(core.id)}>The template as Word</a>
											<Show when={core.audience !== 'principles'}>
												<a href={draftGuideDocxHref(core.id)}>Its quick reference guide as Word</a>
											</Show>
										</span>
									</li>
								)}
							</For>
						</ul>
					</section>

					<Show when={data().rules}>
						{(rules) => (
							<section class="ocp-admin-section" aria-labelledby="ocp-admin-rules">
								<h2 id="ocp-admin-rules">Migration rules</h2>
								<MigrationRules
									rules={rules().rules}
									may={rules().may}
									onChanged={() => router.invalidate()}
								/>
							</section>
						)}
					</Show>

					<section class="ocp-admin-section" aria-labelledby="ocp-admin-colours">
						<h2 id="ocp-admin-colours">Family colours</h2>
						<p class="ocp-muted">
							Each document’s colour, read from its print: the atlas row, the spine, the published
							page’s steps and links. A colour is set at the lightness its text needs on each
							ground; the fill keeps the print’s own.
						</p>
						<For each={colourGroups()}>
							{(group) => (
								<div class="ocp-admin-colour-group">
									<h3>{group.label}</h3>
									<ul class="ocp-admin-colours">
										<For each={group.documents}>
											{(doc) => (
												<li>
													<Link
														class="ocp-admin-colour-name"
														{...workspaceLink(doc.id)}
														style={familyStyle(doc.accent)}
													>
														{doc.name}
													</Link>
													<AccentEditor
														documentId={doc.id}
														name={doc.name}
														accent={doc.accent}
														printAccent={doc.printAccent}
														onSaved={() => router.invalidate()}
													/>
												</li>
											)}
										</For>
									</ul>
								</div>
							)}
						</For>
					</section>
				</Show>
			</main>
		</>
	)
}
