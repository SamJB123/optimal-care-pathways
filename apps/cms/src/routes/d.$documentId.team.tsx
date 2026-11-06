/**
 * A document's team, on the workspace's stage: who works on the document and in what
 * role, and — for the lead, the reviewers and the central team — the ways to bring people
 * in and to change who does what (components/TeamPanel.tsx). A pathway's team also has its
 * review capacities (decision 191): who may clear clinical and data-team review, and who is
 * an OCP developer, given by its lead or the central team.
 */

import { displayNameOf } from '@aicolab/better-auth/cloudflare/shared/user-tag'
import { toast } from '@aicolab/ui-solid'
import { createFileRoute, useNavigate, useRouter } from '@tanstack/solid-router'
import { createSignal, For, Show } from 'solid-js'
import { TeamPanel } from '#/components/TeamPanel.tsx'
import type { Capacity } from '#/db/schema.ts'
import { documentTeam } from '#/server/team-fns.ts'
import { setCapacity, teamCapacities } from '#/server/update-fns.ts'

export const Route = createFileRoute('/d/$documentId/team')({
	loader: async ({ params }) => {
		const [view, capacities] = await Promise.all([
			documentTeam({ data: { documentId: params.documentId } }),
			teamCapacities({ data: { documentId: params.documentId } }).catch(() => null),
		])
		return { ...view, capacities }
	},
	component: TeamPage,
})

const CAPACITIES: { id: Capacity; label: string; hint: string }[] = [
	{ id: 'clinical', label: 'Clinical reviewer', hint: 'clears clinical review' },
	{ id: 'data', label: 'Data team', hint: 'clears data-team review' },
	{ id: 'developer', label: 'OCP developer', hint: 'clears developer review' },
]

function TeamPage() {
	const view = Route.useLoaderData()
	const navigate = useNavigate()
	const router = useRouter()
	const params = Route.useParams()
	const [busy, setBusy] = createSignal(false)
	const holds = (userId: string, capacity: Capacity) =>
		view().capacities?.byUser[userId]?.includes(capacity) ?? false
	const toggle = async (userId: string, capacity: Capacity, on: boolean) => {
		setBusy(true)
		try {
			await setCapacity({ data: { documentId: params().documentId, userId, capacity, on } })
			await router.invalidate()
		} catch (e) {
			toast.error(e instanceof Error ? e.message : 'The capacity could not be changed.')
		} finally {
			setBusy(false)
		}
	}
	return (
		<div class="ocp-part ocp-team-page">
			<header class="ocp-team-head">
				<p class="ocp-team-kicker">People</p>
				<h1>Team</h1>
			</header>
			<TeamPanel
				team={view().team}
				standing={view().standing}
				members={view().members}
				onLeft={() => void navigate({ to: '/' })}
			/>
			<Show when={!view().team.central && view().capacities}>
				{(capacities) => (
					<section class="ocp-team-capacities" aria-labelledby="ocp-team-capacities">
						<h2 id="ocp-team-capacities">Review capacities</h2>
						<p class="ocp-team-note">
							Who may clear a block’s clinical or data-team review, and who reviews as an OCP
							developer (any reviewer may also clear developer review). An open clinical review
							holds the pathway back from publishing.{' '}
							{capacities().may
								? 'As the team’s lead or the central team, you give them.'
								: 'The team’s lead or the central team gives them.'}
						</p>
						<table class="ocp-team-capacity-table">
							<thead>
								<tr>
									<th scope="col">Member</th>
									<For each={CAPACITIES}>
										{(c) => (
											<th scope="col" title={c.hint}>
												{c.label}
											</th>
										)}
									</For>
								</tr>
							</thead>
							<tbody>
								<For each={view().members}>
									{(m) => (
										<tr>
											<th scope="row">{displayNameOf({ id: m.userId, name: m.name })}</th>
											<For each={CAPACITIES}>
												{(c) => (
													<td>
														<input
															type="checkbox"
															aria-label={`${displayNameOf({ id: m.userId, name: m.name })}: ${c.label}`}
															checked={holds(m.userId, c.id)}
															disabled={!capacities().may || busy()}
															onChange={(e) => void toggle(m.userId, c.id, e.currentTarget.checked)}
														/>
													</td>
												)}
											</For>
										</tr>
									)}
								</For>
							</tbody>
						</table>
					</section>
				)}
			</Show>
		</div>
	)
}
