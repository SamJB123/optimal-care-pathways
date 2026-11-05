/**
 * A reference's printed words, edited as words with their formatting (V-8): one line of the
 * content schema's inline nodes — italic journal titles, a raised "nd", links on the words
 * that carry them. A reference read from Word opens as Word set it, so an edit keeps what
 * it does not change; the list prints these words and the export writes them, Word's
 * formatting carried onto every word that is still Word's (181).
 */

import {
	createEditor,
	defineBaseCommands,
	defineBaseKeymap,
	defineDefaultState,
	defineHistory,
	defineKeymap,
	definePlugin,
	defineUpdateHandler,
	union,
} from '@prosekit/core'
import { defineBoldCommands, defineBoldKeymap } from '@prosekit/extensions/bold'
import { defineItalicCommands, defineItalicKeymap } from '@prosekit/extensions/italic'
import { defineLinkCommands } from '@prosekit/extensions/link'
import { defineSubscriptCommands } from '@prosekit/extensions/subscript'
import { defineSuperscriptCommands } from '@prosekit/extensions/superscript'
import { Plugin } from '@prosekit/pm/state'
import { createSignal, onSettled, Show, untrack } from 'solid-js'
import { defineContentSchema, type JsonNode } from '#/content/schema.ts'

/** The words of the editor's paragraphs, as one line. */
const wordsOf = (doc: { content?: JsonNode[] }): JsonNode[] =>
	(doc.content ?? []).flatMap((p, i) => [
		...(i > 0 ? [{ type: 'text', text: ' ' } as JsonNode] : []),
		...(p.content ?? []),
	])

export function CitationEditor(props: {
	/** The words it opens on. */
	initial: JsonNode[]
	onChange: (words: JsonNode[]) => void
	/** What the words are, for assistive technology. */
	label: string
}) {
	const initial = untrack(() => props.initial)
	const label = untrack(() => props.label)
	const editor = createEditor({
		extension: union(
			defineContentSchema(),
			// The editable text named for assistive technology, as a one-line text box.
			definePlugin(
				new Plugin({
					props: {
						attributes: { role: 'textbox', 'aria-multiline': 'false', 'aria-label': label },
					},
				}),
			),
			defineBaseKeymap(),
			defineBaseCommands(),
			defineHistory(),
			defineBoldCommands(),
			defineBoldKeymap(),
			defineItalicCommands(),
			defineItalicKeymap(),
			defineSuperscriptCommands(),
			defineSubscriptCommands(),
			defineLinkCommands(),
			// A reference is one line of words: no new paragraph.
			defineKeymap({ Enter: () => true, 'Shift-Enter': () => true }),
			defineDefaultState({
				defaultContent: {
					type: 'doc',
					content: [{ type: 'paragraph', ...(initial.length > 0 ? { content: initial } : {}) }],
				},
			}),
			defineUpdateHandler(() =>
				props.onChange(wordsOf(editor.getDocJSON() as { content?: JsonNode[] })),
			),
		),
	})
	const [linking, setLinking] = createSignal(false)
	const [href, setHref] = createSignal('')

	/** The address of the link the caret is in, if it is in one. */
	const linkHere = (): string => {
		const { $from } = editor.view.state.selection
		const mark = $from.marks().find((m) => m.type.name === 'link')
		return typeof mark?.attrs.href === 'string' ? mark.attrs.href : ''
	}
	const run = (command: () => unknown) => {
		command()
		editor.focus()
	}
	// The editor keeps its selection while a tool is pressed.
	const keepSelection = (e: MouseEvent) => e.preventDefault()

	let host!: HTMLDivElement
	onSettled(() => {
		editor.mount(host)
		return () => editor.mount(null)
	})

	return (
		<div class="ocp-citation-editor">
			<div class="ocp-citation-tools" role="toolbar" aria-label={`${props.label}: formatting`}>
				<button
					type="button"
					onMouseDown={keepSelection}
					onClick={() => run(() => editor.commands.toggleItalic())}
				>
					<em>Italic</em>
				</button>
				<button
					type="button"
					onMouseDown={keepSelection}
					onClick={() => run(() => editor.commands.toggleBold())}
				>
					<strong>Bold</strong>
				</button>
				<button
					type="button"
					onMouseDown={keepSelection}
					onClick={() => run(() => editor.commands.toggleSuperscript())}
				>
					Raised
				</button>
				<button
					type="button"
					onMouseDown={keepSelection}
					onClick={() => {
						setHref(linkHere())
						setLinking(true)
					}}
				>
					Link…
				</button>
				<button
					type="button"
					onMouseDown={keepSelection}
					onClick={() =>
						run(() => {
							editor.commands.expandLink()
							editor.commands.removeLink()
						})
					}
				>
					Remove link
				</button>
			</div>
			<div ref={host} class="ocp-citation-text" />
			<Show when={linking()}>
				<div class="ocp-citation-link">
					<input
						type="url"
						placeholder="https://"
						aria-label="The link's address"
						value={href()}
						onInput={(e) => setHref(e.currentTarget.value)}
					/>
					<button
						type="button"
						onMouseDown={keepSelection}
						onClick={() => {
							const url = href().trim()
							if (url) run(() => editor.commands.addLink({ href: url }))
							setLinking(false)
						}}
					>
						Link the selected words
					</button>
					<button type="button" onClick={() => setLinking(false)}>
						Cancel
					</button>
				</div>
			</Show>
		</div>
	)
}
