/** Select any number of published population pathways, in the order to read them. */
import { Link } from '@tanstack/solid-router'
import { createSignal, For, Show } from 'solid-js'
import { composedLink, guideLink, publishedLink } from '#/lib/links.ts'

export function ReadWith(props: {
	cancer: string
	populations: { slug: string; title: string }[]
	selected?: string[]
	guide?: boolean
	step?: number
	section?: string
}) {
	const [chosen, setChosen] = createSignal<string[]>(props.selected ?? [])
	const link = () =>
		chosen().length
			? composedLink(props.cancer, chosen(), {
					guide: props.guide,
					step: props.step,
					section: props.section,
				})
			: props.guide
				? guideLink(props.cancer)
				: publishedLink(props.cancer)
	return (
		<Show
			when={props.populations.length > 1}
			fallback={
				<Show when={!props.selected && props.populations[0]}>
					{(p) => (
						<p class="ocp-imprint-note">
							Read with{' '}
							<Link {...composedLink(props.cancer, [p().slug], { guide: props.guide })}>
								{p().title}
								{props.guide ? '’s guide' : ''}
							</Link>
						</p>
					)}
				</Show>
			}
		>
			<details class="ocp-imprint-note ocp-read-with">
				<summary>
					{props.selected ? 'Change population pathways' : 'Read with population pathways'}
				</summary>
				<fieldset>
					<legend>Choose one or more, in reading order</legend>
					<For each={props.populations}>
						{(p) => (
							<label>
								<input
									type="checkbox"
									checked={chosen().includes(p.slug)}
									onChange={(event) =>
										setChosen(
											event.currentTarget.checked
												? [...chosen(), p.slug]
												: chosen().filter((slug) => slug !== p.slug),
										)
									}
								/>
								{p.title}
							</label>
						)}
					</For>
				</fieldset>
				<Show when={chosen().length || props.selected}>
					<Link {...link()}>{chosen().length ? 'Read together' : 'Read cancer pathway alone'}</Link>
				</Show>
			</details>
		</Show>
	)
}
