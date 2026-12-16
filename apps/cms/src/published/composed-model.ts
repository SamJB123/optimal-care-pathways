/** The reading frame for a set of editions. Keep each source's section keys
 * for links, even where both headings are printed as one. */
import {
	displayRows,
	hasBody,
	type PathwayNames,
	readingMap,
	sectionRuns,
	subtreeAddresses,
} from '#/api/compose-display.ts'
import { guideStepOf } from '#/api/published.ts'
import type { composedReading } from '#/api/server-fns.ts'
import {
	citationNumbers,
	citedBody,
	type DerivedView,
	sectionLabels,
	stepNumberOfAddress,
	timeframeRows,
} from '#/content/derived.ts'
import type { JsonNode } from '#/content/schema.ts'
import { blockIdsIn, linkedBlocks } from '#/content/typed-links.ts'
import { familyStyle } from '#/lib/family.ts'
import { documentName } from '#/lib/labels.ts'
import { glossaryView } from '#/template/glossary.ts'
import { holdsReferences } from '#/template/references-part.ts'
import { depthOf, spineEntry } from './ReadingDocument.tsx'

export type Reading = Awaited<ReturnType<typeof composedReading>>
export type Section = Reading['sections'][number]
type Block = Section['blocks'][number]
export type Model = ReturnType<typeof composedModel>

export const earlierAnchor = (s: Section) => `${s.from}-${s.address}`.replace(/[^a-z0-9]+/gi, '-')

/** A guide's outline can have an empty leaf where its only block was a
 * template prompt. A heading with children still belongs to their tabs. */
function guideContributors(sections: Section[]) {
	const byAddress = new Map<string, Set<string>>()
	const at = (address: string) => {
		let sources = byAddress.get(address)
		if (!sources) {
			sources = new Set()
			byAddress.set(address, sources)
		}
		return sources
	}
	for (const s of [...sections].reverse()) {
		const sources = at(s.address)
		for (const h of s.headings) if (h.titleCitations.length) sources.add(h.from)
		for (const group of s.groups) {
			if (!s.blocks.slice(group.start, group.start + group.count).some((b) => hasBody(b.node)))
				continue
			for (const slug of group.pathways) sources.add(slug)
		}
		if (s.parentAddress) for (const slug of sources) at(s.parentAddress).add(slug)
	}
	return byAddress
}

/** Preserve lists and other contiguous blocks in one renderer. Only split
 * where a reader's note belongs, immediately after the block it qualifies. */
export function passages(blocks: Block[], names: PathwayNames, only?: string) {
	const parts: { body: JsonNode; notes: Block['notes'] }[] = []
	let content: JsonNode[] = []
	for (const b of blocks) {
		if (b.node) content.push(displayRows(b.node, b.rowGroups, names, only))
		if (b.notes.length) {
			parts.push({ body: { type: 'doc', content }, notes: b.notes })
			content = []
		}
	}
	if (content.length) parts.push({ body: { type: 'doc', content }, notes: [] })
	return parts
}

/**
 * Scope and similar sections have a different introduction and their own
 * subheadings per pathway. Where all the children belong to just one source
 * each, read them under their own introduction. A shared child always stays
 * in the main outline, where its two contributions can be read together.
 */
function ownSubsections(sections: Section[]) {
	const children = new Map<string, Section[]>()
	for (const s of sections) {
		if (!s.parentAddress) continue
		const siblings = children.get(s.parentAddress) ?? []
		siblings.push(s)
		children.set(s.parentAddress, siblings)
	}
	const nested = new Set<Section>()
	const under = new Map<Section, Section[]>()
	for (const parent of sections) {
		const parts = children.get(parent.address)
		if (
			!parts ||
			parent.headings.length < 2 ||
			parts.some((s) => s.headings.length !== 1 || children.has(s.address))
		)
			continue
		const runs = sectionRuns(parent)
		if (
			runs.length !== parent.headings.length ||
			!runs.every((r, i) => r.pathways.length === 1 && r.pathways[0] === parent.headings[i]?.from)
		)
			continue
		if (!parts.every((s) => parent.headings.some((h) => h.from === s.from))) continue
		under.set(parent, parts)
		for (const part of parts) nested.add(part)
	}
	return { under, nested }
}

export function composedModel(r: Reading, step?: number, focus?: string) {
	const documents = [r.cancer, ...r.populations]
	const selected = r.populations.map((p) => p.slug)
	const names = new Map(documents.map((d) => [d.slug, documentName(d)]))
	const styles = new Map(documents.map((d) => [d.slug, familyStyle(r.accents[d.slug])]))
	const stepOf = r.guide ? guideStepOf : stepNumberOfAddress
	const covers = new Map<string, Section>()
	const within = focus && subtreeAddresses(r.sections, focus)
	const contributors = r.guide ? guideContributors(r.sections) : null
	const sections = r.sections.filter((s) => {
		if (step && stepOf(s.address) !== step) return false
		if (within && !within.has(s.address)) return false
		if (contributors && stepOf(s.address) && !contributors.get(s.address)?.size) return false
		// On a pathway cover the title alone is already in the imprint.
		if (
			!s.parentAddress &&
			!s.printedNumber &&
			s.headings.length > 0 &&
			!s.titleCitations.length &&
			!s.blocks.some((b) => hasBody(b.node) || b.notes.length) &&
			!r.sections.some((child) => child.parentAddress === s.address) &&
			s.headings.every(
				(h) =>
					!h.printedNumber &&
					h.title?.trim().toLowerCase() ===
						documents
							.find((d) => d.slug === h.from)
							?.title.trim()
							.toLowerCase(),
			)
		) {
			covers.set(s.from, s)
			return false
		}
		return true
	})
	const { under, nested } = ownSubsections(r.guide ? [] : sections)
	const chapters: { root: Section; step: number | null; sections: Section[] }[] = []
	const parents = new Map<string, string | null>()
	for (const s of sections) {
		const n = stepOf(s.address)
		const parent = s.parentAddress
		const isRoot =
			!parent || !parents.has(parent) || (r.guide && n !== null && !guideStepOf(parent))
		parents.set(s.address, isRoot ? null : parent)
		if (nested.has(s)) continue
		const previous = chapters.at(-1)
		if (isRoot || !previous) chapters.push({ root: s, step: n, sections: [s] })
		else previous.sections.push(s)
	}
	const bodies = r.sections.map((s) => ({
		...s,
		stepNumber: stepOf(s.address),
		body: { type: 'doc', content: s.blocks.flatMap((b) => b.node ?? []) } as JsonNode,
	}))
	const glossary = glossaryView(bodies)
	const visible = new Set(sections.map((s) => s.address))
	const focused = step || focus ? bodies.filter((s) => visible.has(s.address)) : null
	const derived: DerivedView = {
		...(focused && {
			partial: {
				visible: [...visible, ...focused.flatMap((s) => [...blockIdsIn(s.body)])],
				complete: r.guide ? '?guide=true' : '?',
			},
		}),
		referenceNumbers: Object.fromEntries(r.references.map((x) => [x.id, x.number])),
		referenceLabels: Object.fromEntries(
			r.references.flatMap((x) => (x.label ? [[x.id, x.label]] : [])),
		),
		// The snapshot belongs to the cancer pathway. Keep the population's
		// distinct timeframes under its own headings, outside that snapshot.
		timeframes: timeframeRows(
			bodies.map((s) => ({
				...s,
				body: {
					type: 'doc',
					content: s.blocks.flatMap((b) => (b.from === r.cancer.slug && b.node ? [b.node] : [])),
				},
			})),
		),
		map: readingMap(bodies),
		sections: sectionLabels(
			r.sections.flatMap((s) => [...s.headings.map((h) => ({ ...h, address: s.address })), s]),
		),
		pathway: r.cancer.slug,
		principles: r.principles,
		glossary: glossary.glossary,
		anchors: [...linkedBlocks(bodies.map((s) => s.body)), ...glossary.anchors],
	}
	const cited = focused && citationNumbers(focused.map((s) => citedBody(s.titleCitations, s.body)))
	const references = cited ? r.references.filter((ref) => cited[ref.id]) : r.references
	const listPart = sections.find((s) => !s.parentAddress && holdsReferences(s.key))?.address
	const listAtEnd = !listPart && references.length > 0
	const nav = chapters.map(({ root }) => {
		const entry = spineEntry(root, stepOf)
		if (focus && root.printedNumber && root.parentAddress) entry.mark = root.printedNumber
		if (root.headings.some((h) => h.title !== root.title)) {
			if (root.address === 'x-edition' || root.address.endsWith('/x-edition'))
				entry.label = 'Edition details'
			if (root.address === 'quick-reference-guide/cover') entry.label = 'Guide covers'
			if (root.address === 'quick-reference-guide') entry.label = 'About the guides'
		}
		return entry
	})
	if (listAtEnd) nav.push({ href: '#references', mark: '¶', label: 'References' })
	return {
		documents,
		selected,
		contributors,
		names,
		styles,
		covers,
		chapters,
		derived,
		references,
		listPart,
		listAtEnd,
		nav,
		under,
		nested,
		depth: (s: Section) => depthOf(s.address, parents),
	}
}
