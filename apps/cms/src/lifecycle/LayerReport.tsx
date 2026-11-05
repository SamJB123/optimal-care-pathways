/**
 * What a pathway did inside the sections it shares with core (L-4, decisions 161–163), as
 * the review request and the proof sheet list it: per section, the core blocks it left out,
 * its own copies and fills shown against core's words, and its additions, each flagged
 * where it stands outside the places the template asks the pathway to write — a likely
 * template change for the central team.
 */

import { For, Show } from 'solid-js'
import type { StructureReport } from '#/server/lifecycle.ts'
import './layer-report.css'

const ownCopies = (s: StructureReport['layers'][number]): number =>
	s.copies.filter((c) => c.kind === 'copy').length

export function LayerReportList(props: { layers: StructureReport['layers'] }) {
	return (
		<Show when={props.layers.length > 0}>
			<section class="ocp-request-layers">
				<h3>In sections shared with core ({props.layers.length})</h3>
				<For each={props.layers}>
					{(s) => (
						<details>
							<summary>
								{s.title ?? s.address}
								<span class="ocp-muted">
									{' '}
									{[
										s.omitted.length > 0 ? `⊘ ${s.omitted.length} left out` : '',
										// The marks as the spine counts them (decision 186): an own copy is
										// a departure from shared content (◐), a fill the pathway's writing (●).
										ownCopies(s) > 0
											? `◐ ${ownCopies(s)} own ${ownCopies(s) === 1 ? 'copy' : 'copies'}`
											: '',
										s.copies.length - ownCopies(s) > 0
											? `● ${s.copies.length - ownCopies(s)} filled`
											: '',
										s.inserts.length > 0 ? `● ${s.inserts.length} added` : '',
									]
										.filter(Boolean)
										.join(' · ')}
								</span>
							</summary>
							<ul>
								<For each={s.omitted}>{(w) => <li class="ocp-request-omitted">{w}</li>}</For>
								<For each={s.copies}>
									{(c) => (
										<li>
											<strong>{c.kind === 'fill' ? 'Filled' : 'Own copy'}:</strong> {c.words}
											<br />
											<span class="ocp-muted">Core: {c.core}</span>
										</li>
									)}
								</For>
								<For each={s.inserts}>
									{(i) => (
										<li>
											<strong>Added:</strong> {i.words}
											<Show when={!i.invited}>
												<span class="ocp-request-flag"> outside the template’s places</span>
											</Show>
										</li>
									)}
								</For>
							</ul>
						</details>
					)}
				</For>
			</section>
		</Show>
	)
}
