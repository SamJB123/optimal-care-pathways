/**
 * The numbered reference list of a published page (the pathway and its quick reference
 * guide): each entry as the list prints it, numbered as the text cites it. A reference read
 * from Word prints as Word sets it (V-8): its links on the words that carry them, italics,
 * raised text. Any other: a citation that prints its address ("… viewed 15 May 2020,
 * <https://…>") has that address as the link; one that prints none has its link after it.
 */

import { For, Show } from 'solid-js'
import { hrefOf, type ListedReference, printedAddress } from './reference-text.ts'
import { Inline } from './render.tsx'

export { hrefOf, type ListedReference, printedAddress } from './reference-text.ts'

export function ReferenceList(props: { references: ListedReference[] }) {
	return (
		<ol class="ocp-reference-list">
			<For each={props.references}>
				{(reference) => (
					<li value={reference.number}>
						<Show
							when={reference.content}
							fallback={
								<Show
									when={printedAddress(reference.citation)}
									fallback={
										<>
											{reference.citation}
											<Show when={reference.url}>
												{(url) => (
													<>
														{' '}
														<a href={url()}>{url()}</a>
													</>
												)}
											</Show>
										</>
									}
								>
									{(split) => (
										<>
											{split().before}
											{'<'}
											<a href={reference.url ?? hrefOf(split().address)}>{split().address}</a>
											{'>'}
											{split().after}
										</>
									)}
								</Show>
							}
						>
							{(content) => <Inline nodes={content()} />}
						</Show>
					</li>
				)}
			</For>
		</ol>
	)
}
