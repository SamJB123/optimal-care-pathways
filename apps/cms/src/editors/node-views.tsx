/**
 * The editor's node views for the template's blocks: the SAME Solid components the
 * read-only renderer uses (content/blocks.tsx), mounted by ui-solid's Solid node view
 * over the content schema's specs. Each view hands the component the node's attributes
 * (live), an attribute setter (the done tick, a resource's link) and ProseMirror's
 * content element as its child, so the node's children edit inside the component
 * exactly where the renderer draws them — with nothing between the block's element and
 * the content but that one element, which takes no space of its own.
 */

import {
	defineSolidNodeView,
	type NodeViewDOMSpec,
	type SolidNodeViewProps,
} from '@aicolab/ui-solid/prosekit-solid'
import { union } from '@prosekit/core'
import type { EditorView } from '@prosekit/pm/view'
import type { JSX } from '@solidjs/web'
import { type Component, createEffect, createSignal, useContext } from 'solid-js'
import type { BlockTarget } from '#/content/block-refs.ts'
import {
	BannerBlock,
	type BlockProps,
	BoxBlock,
	CarePointBlock,
	CitationInline,
	ColumnBlock,
	ColumnsBlock,
	DerivedContext,
	FootnoteInline,
	GuidanceBlock,
	type GuidanceMode,
	GuidanceModeContext,
	isSpacerColumn,
	PathwayMapBlock,
	ResourceBlock,
	ResourceListBlock,
	SectionRefInline,
	type TextAlign,
	TimeframeBlock,
	TimeframeSnapshotBlock,
	textAlignOf,
	VariantBlock,
	VariantsBlock,
} from '#/content/blocks.tsx'
import type { DerivedView } from '#/content/derived.ts'
import { ShownBlock } from '#/content/render.tsx'
import {
	type BannerAttrs,
	type BoxAttrs,
	boxAttrsOf,
	citationAsSet,
	type GuidanceAttrs,
	guidanceAttrsOf,
	type JsonNode,
	type ResourceAttrs,
} from '#/content/schema.ts'
import { shownBlock } from '#/server/update-fns.ts'
import { LAYERING_META } from './layering.ts'

/** Every node view is its own Solid root (ProseMirror owns the mount), so the page's
 *  context does not reach it: the derived view is handed in and provided around each. */
type Provide = <P extends object>(component: Component<P>) => Component<P>

const providing =
	(derived: () => DerivedView, guidance: GuidanceMode): Provide =>
	(Inner) =>
	(props) => (
		<DerivedContext value={derived}>
			<GuidanceModeContext value={guidance}>
				<Inner {...props} />
			</GuidanceModeContext>
		</DerivedContext>
	)

/** ProseMirror's content element: a div for block content, a span for inline content,
 *  classed so it takes no space of its own (section.css). */
const contentElement =
	(tag: 'div' | 'span', options: { presentation?: boolean } = {}): NodeViewDOMSpec =>
	() => {
		const element = document.createElement(tag)
		element.className = 'ocp-node-content'
		// Where the block is a list, its content element stands between the list and its
		// items: it is layout only, so assistive technology reads the items as the list's.
		if (options.presentation) element.setAttribute('role', 'presentation')
		return element
	}

/** A block component as a node view: attrs live, the content element as its child. */
function viewOf<Attrs extends object>(
	Block: Component<BlockProps<Attrs>>,
): Component<SolidNodeViewProps<Attrs>> {
	return (props) => (
		<Block attrs={props.attrs} edit={{ setAttrs: (patch) => props.setAttrs(patch) }}>
			{props.content}
		</Block>
	)
}

const none = () => ({})

/** Keep one alternative of a `variants` group: its blocks take the place of the whole
 *  group, in one transaction (so one undo brings the others back). In a pathway's shared
 *  section the group is core's: the other alternatives are left out instead (decision
 *  161), each restorable, and the section reads as the one kept. */
export function keepVariant(view: EditorView, getPos: () => number | undefined): void {
	// A viewer's editor is read-only: the button is hidden (section.css), and a call that
	// gets through does nothing.
	if (!view.editable) return
	const pos = getPos()
	if (pos === undefined) return
	const variant = view.state.doc.nodeAt(pos)
	const $pos = view.state.doc.resolve(pos)
	if (variant?.type.name !== 'variant' || $pos.parent.type.name !== 'variants') return
	if ($pos.parent.attrs.layer === 'core') {
		const tr = view.state.tr.setMeta(LAYERING_META, true)
		const start = $pos.start()
		$pos.parent.forEach((sibling, offset) => {
			const layer = start + offset === pos ? 'core' : 'omitted'
			if (sibling.attrs.layer !== layer)
				tr.setNodeMarkup(start + offset, undefined, { ...sibling.attrs, layer })
		})
		view.dispatch(tr.scrollIntoView())
		view.focus()
		return
	}
	view.dispatch(
		view.state.tr.replaceWith($pos.before(), $pos.after(), variant.content).scrollIntoView(),
	)
	view.focus()
}

const asAttrs =
	<T,>(read: (attrs: Record<string, unknown>) => T) =>
	(node: { attrs: Record<string, unknown> }) =>
		read(node.attrs)

const str = (value: unknown, fallback = ''): string =>
	typeof value === 'string' ? value : fallback

/**
 * A block shown by reference (L-8), while drafting: from the page's derived view, or, for a
 * reference just inserted (the page loaded before it), read from the document by its id.
 */
function ReferencedInEditor(props: { refId: string }) {
	const derived = useContext(DerivedContext)
	const [read, setRead] = createSignal<{ ref: string; target: BlockTarget | null } | null>(null)
	const known = () => derived().blocks?.[props.refId]
	createEffect(
		() => (known() ? null : { ref: props.refId, documentId: derived().documentId }),
		(want) => {
			if (!want?.documentId || !want.ref) return
			void shownBlock({ data: { documentId: want.documentId, blockId: want.ref } })
				.then((target) => setRead({ ref: want.ref, target }))
				.catch(() => setRead({ ref: want.ref, target: null }))
		},
	)
	const fetched = () => {
		const r = read()
		return r && r.ref === props.refId ? r : null
	}
	return (
		<ShownBlock
			target={known() ?? fetched()?.target}
			loading={!known() && fetched() === null && !!derived().documentId}
		/>
	)
}

/** A block's id and layer on its view's element, as the schema writes them for every
 *  other block: what the margin lights a block by, and how a pathway's own blocks are told
 *  from core's while it edits a shared section (decision 161). */
const blockDomAttrs = (node: { attrs: Record<string, unknown> }) => ({
	'data-block-id': typeof node.attrs.blockId === 'string' ? node.attrs.blockId : null,
	'data-layer': typeof node.attrs.layer === 'string' ? node.attrs.layer : null,
})

export function defineTemplateNodeViews(derived: () => DerivedView, guidance: GuidanceMode) {
	const provide = providing(derived, guidance)
	return union(
		defineSolidNodeView<BoxAttrs>({
			name: 'box',
			domAttrs: blockDomAttrs,
			hasContent: true,
			readAttrs: asAttrs(boxAttrsOf),
			component: provide(viewOf(BoxBlock)),
			contentAs: contentElement('div'),
		}),
		defineSolidNodeView<BannerAttrs>({
			name: 'banner',
			domAttrs: blockDomAttrs,
			hasContent: true,
			readAttrs: asAttrs((a) => ({ tone: a.tone === 'sub' ? 'sub' : 'band' })),
			component: provide(viewOf(BannerBlock)),
			contentAs: contentElement('span'),
		}),
		defineSolidNodeView<GuidanceAttrs>({
			name: 'guidance',
			domAttrs: blockDomAttrs,
			hasContent: true,
			readAttrs: asAttrs(guidanceAttrsOf),
			component: provide(viewOf(GuidanceBlock)),
			contentAs: contentElement('div'),
		}),
		defineSolidNodeView<Record<string, never>>({
			name: 'timeframe',
			domAttrs: blockDomAttrs,
			hasContent: true,
			readAttrs: none,
			component: provide(viewOf(TimeframeBlock)),
			contentAs: contentElement('div'),
		}),
		defineSolidNodeView<{ textAlign: TextAlign | null }>({
			name: 'carePoint',
			domAttrs: blockDomAttrs,
			hasContent: true,
			readAttrs: asAttrs((a) => ({ textAlign: textAlignOf(a.textAlign) })),
			component: provide(viewOf(CarePointBlock)),
			contentAs: contentElement('span'),
		}),
		defineSolidNodeView<Record<string, never>>({
			name: 'variants',
			domAttrs: blockDomAttrs,
			hasContent: true,
			readAttrs: none,
			component: provide(viewOf(VariantsBlock)),
			contentAs: contentElement('div'),
		}),
		defineSolidNodeView<Record<string, never>>({
			name: 'variant',
			domAttrs: blockDomAttrs,
			hasContent: true,
			readAttrs: none,
			component: provide((props) => (
				<VariantBlock
					attrs={props.attrs}
					edit={{
						setAttrs: (patch) => props.setAttrs(patch),
						keep: () => keepVariant(props.view, props.getPos),
					}}
				>
					{props.content}
				</VariantBlock>
			)),
			contentAs: contentElement('div'),
		}),
		defineSolidNodeView<Record<string, never>>({
			name: 'columns',
			domAttrs: blockDomAttrs,
			hasContent: true,
			readAttrs: none,
			component: provide(viewOf(ColumnsBlock)),
			contentAs: contentElement('div'),
		}),
		defineSolidNodeView<Record<string, never>>({
			name: 'column',
			// The view's element is the layout's item here: a spacer column marked on it.
			domAttrs: (node) => ({
				...blockDomAttrs(node),
				'data-empty': isSpacerColumn(node.toJSON() as JsonNode) ? '' : null,
			}),
			hasContent: true,
			readAttrs: none,
			component: provide(viewOf(ColumnBlock)),
			contentAs: contentElement('div'),
		}),
		defineSolidNodeView<Record<string, never>>({
			name: 'resourceList',
			domAttrs: blockDomAttrs,
			hasContent: true,
			readAttrs: none,
			component: provide(viewOf(ResourceListBlock)),
			contentAs: contentElement('div', { presentation: true }),
		}),
		defineSolidNodeView<ResourceAttrs>({
			name: 'resource',
			domAttrs: blockDomAttrs,
			hasContent: true,
			readAttrs: asAttrs((a) => ({
				title: str(a.title),
				url: str(a.url),
				urlSlot: a.urlSlot === true,
				afterTitle: str(a.afterTitle),
			})),
			component: provide(viewOf(ResourceBlock)),
			// The row the component draws is the list item; the node view's own element is
			// layout only around it.
			as: () => {
				const element = document.createElement('div')
				element.setAttribute('role', 'presentation')
				return element
			},
			contentAs: contentElement('div'),
		}),
		defineSolidNodeView<Record<string, never>>({
			name: 'timeframeSnapshot',
			domAttrs: blockDomAttrs,
			hasContent: false,
			readAttrs: none,
			component: provide(() => <TimeframeSnapshotBlock />),
		}),
		defineSolidNodeView<Record<string, never>>({
			name: 'pathwayMap',
			domAttrs: blockDomAttrs,
			hasContent: false,
			readAttrs: none,
			component: provide(() => <PathwayMapBlock />),
		}),
		defineSolidNodeView<{ ref: string }>({
			name: 'blockRef',
			domAttrs: blockDomAttrs,
			hasContent: false,
			readAttrs: asAttrs((a) => ({ ref: str(a.ref) })),
			component: provide((props) => <ReferencedInEditor refId={props.attrs.ref} />),
		}),
		defineSolidNodeView<{ referenceId: string; asSet: string | null; lettered: boolean }>({
			name: 'citation',
			hasContent: false,
			readAttrs: asAttrs((a) => ({
				referenceId: str(a.referenceId),
				asSet: citationAsSet(a),
				lettered: !!a.letter,
			})),
			component: provide((props) => (
				<CitationInline
					referenceId={props.attrs.referenceId}
					asSet={props.attrs.asSet}
					lettered={props.attrs.lettered}
				/>
			)),
			as: 'span',
		}),
		defineSolidNodeView<{ key: string; address: string; form: 'number' | 'label' }>({
			name: 'sectionRef',
			hasContent: false,
			readAttrs: asAttrs((a) => ({
				key: str(a.key),
				address: str(a.address),
				form: a.form === 'number' ? 'number' : 'label',
			})),
			component: provide((props) => (
				<SectionRefInline
					sectionKey={props.attrs.key}
					address={props.attrs.address}
					form={props.attrs.form}
				/>
			)),
			as: 'span',
		}),
		defineSolidNodeView<{ text: string }>({
			name: 'footnote',
			hasContent: false,
			readAttrs: asAttrs((a) => ({ text: str(a.text) })),
			component: provide((props) => <FootnoteInline text={props.attrs.text} />),
			as: 'span',
		}),
	)
}

export type TemplateNodeViewsExtension = ReturnType<typeof defineTemplateNodeViews>
export type { JSX }
