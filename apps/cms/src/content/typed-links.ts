/**
 * Typed links (P-5). A link to a section of the Principles carries that section's stable key
 * beside the address it was written with; a cross-reference within a document (`sectionLink`)
 * carries its section's key, and may name a block of it to land on. Every rendering finds the
 * target by its key as the document stands (a reading's derived view), so a renumbered or
 * retitled section keeps every link to it; the address written is what a rendering without
 * the view falls back to. Publishing is held back while a typed link names a section or block
 * no longer there (`brokenLinks`).
 */

import { publishedSectionHref } from '#/lib/hrefs.ts'
import type { DerivedView, SectionLabels } from './derived.ts'
import type { JsonMark, JsonNode } from './schema.ts'

/** The Principles' sections by key, as their published edition has them, and the page they
 *  are read on. */
export interface PrincipleAddresses {
	slug: string
	byKey: Record<string, string>
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

/** Leave links within this part local. The complete reading uses the same
 * path and a different query, so this also works at a partner slug. */
export function readingHref(href: string, { partial }: Pick<DerivedView, 'partial'>): string {
	return partial && href.startsWith('#') && !partial.visible.includes(href.slice(1))
		? partial.complete + href
		: href
}

/** Where a link goes: a Principle's section by its key as the Principles stand, else the
 *  address it was written with. */
export function linkHref(
	mark: JsonMark,
	principles: PrincipleAddresses | null | undefined,
): string {
	const key = str(mark.attrs?.key)
	const address = key && principles ? principles.byKey[key] : undefined
	return address && principles
		? publishedSectionHref(principles.slug, address)
		: str(mark.attrs?.href)
}

/** Where a cross-reference goes: its section by key as the document stands (else as
 *  written), at its block when it names one. */
export function sectionLinkTarget(
	mark: JsonMark,
	sections: SectionLabels | null | undefined,
): { address: string; href: string } {
	const key = str(mark.attrs?.key)
	const address = (key && sections?.byKey[key]) || str(mark.attrs?.address)
	const block = str(mark.attrs?.block)
	return { address, href: `#${block || address}` }
}

/** Where a See also or Find out more entry goes: a typed one (P-5) to its section by key as
 *  this document or the Principles stand (a `#…` url is this document's), at its block;
 *  any other where its url says. */
export function resourceHref(
	attrs: Record<string, unknown> | undefined,
	derived: {
		sections?: SectionLabels | null
		principles?: PrincipleAddresses | null
	},
): string {
	const url = str(attrs?.url)
	const key = str(attrs?.key)
	if (!key) return url
	if (url.startsWith('#')) {
		const block = str(attrs?.block)
		return `#${block || derived.sections?.byKey[key] || url.slice(1)}`
	}
	const address = derived.principles?.byKey[key]
	return address && derived.principles
		? publishedSectionHref(derived.principles.slug, address)
		: url
}

export interface TypedLink {
	kind: 'principle' | 'section'
	key: string
	block: string | null
	/** The words the link is on. */
	words: string
}

function visit(node: JsonNode, out: TypedLink[]): void {
	if (node.type === 'resource') {
		const key = str(node.attrs?.key)
		if (key)
			out.push({
				kind: str(node.attrs?.url).startsWith('#') ? 'section' : 'principle',
				key,
				block: str(node.attrs?.block) || null,
				words: str(node.attrs?.title),
			})
	}
	if (node.type === 'text') {
		for (const mark of node.marks ?? []) {
			const key = str(mark.attrs?.key)
			if (!key) continue
			if (mark.type === 'link')
				out.push({ kind: 'principle', key, block: null, words: node.text ?? '' })
			else if (mark.type === 'sectionLink')
				out.push({
					kind: 'section',
					key,
					block: str(mark.attrs?.block) || null,
					words: node.text ?? '',
				})
		}
		return
	}
	for (const child of node.content ?? []) visit(child, out)
}

/** A body's typed links, in reading order (one per run of words a link is on). */
export function typedLinksIn(body: JsonNode | null | undefined): TypedLink[] {
	const out: TypedLink[] = []
	if (body) visit(body, out)
	return out
}

/** The blocks the bodies' cross-references land on: where a reading draws an anchor. */
export function linkedBlocks(bodies: readonly (JsonNode | null | undefined)[]): string[] {
	const out = new Set<string>()
	for (const body of bodies)
		for (const link of typedLinksIn(body)) if (link.block) out.add(link.block)
	return [...out]
}

/** Every block id in a body, at any depth. */
export function blockIdsIn(body: JsonNode | null | undefined): Set<string> {
	const out = new Set<string>()
	const walk = (node: JsonNode) => {
		const id = node.attrs?.blockId
		if (typeof id === 'string') out.add(id)
		for (const child of node.content ?? []) walk(child)
	}
	if (body) walk(body)
	return out
}

/**
 * The typed links of a body whose target is gone: a cross-reference whose section (by key)
 * the document no longer shows, or whose block that section no longer holds; a link to a
 * section of the Principles they no longer have. `principles` null: the Principles are not
 * in the system, and their links are not checked.
 */
export function brokenLinks(
	body: JsonNode | null | undefined,
	targets: {
		/** The document's live sections by key, each with the block ids its body holds. */
		sections: ReadonlyMap<string, ReadonlySet<string>>
		principles: ReadonlySet<string> | null
	},
): TypedLink[] {
	return typedLinksIn(body).filter((link) => {
		if (link.kind === 'principle')
			return targets.principles !== null && !targets.principles.has(link.key)
		const blocks = targets.sections.get(link.key)
		return !blocks || (link.block !== null && !blocks.has(link.block))
	})
}
