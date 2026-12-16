/** Presentation shared by the consolidated page and the partner's rendered formats.
 * JSON carries source ranges separately so the labels are never part of its clinical text. */
import { pathwayMapView, stepNumberOfAddress } from '#/content/derived.ts'
import type { JsonNode } from '#/content/schema.ts'
import { templateByKey } from '#/template/templates.ts'
import type { ComposedSection, SourceGroup } from './compose.ts'

/** The outline is parent-first. Follow the actual parent links, including
 * unnumbered care points and headings supplied by only one pathway. */
export function subtreeAddresses(
	sections: readonly { address: string; parentAddress: string | null }[],
	root: string,
) {
	const found = new Set<string>()
	for (const { address, parentAddress } of sections) {
		if (address === root || (parentAddress && found.has(parentAddress))) found.add(address)
	}
	return found
}

// Both pathway templates use the same topology. Draw one public map from
// the actual combined steps. Its links stay inside the published reading.
export function readingMap(
	sections: {
		address: string
		parentAddress: string | null
		title: string | null
		printedNumber: string | null
		body: JsonNode | null
	}[],
) {
	const topology = templateByKey('cancer-template').map
	if (!topology || !sections.some((s) => s.body?.content?.some((n) => n.type === 'pathwayMap')))
		return null
	return pathwayMapView({
		documentId: null,
		topology,
		principles: null,
		sections: sections.map((s) => ({
			...s,
			id: s.address,
			parentId: s.parentAddress,
			updatedAt: null,
			stepNumber: stepNumberOfAddress(s.address),
		})),
	})
}

export type PathwayNames = ReadonlyMap<string, string>

export const sourceLabel = (pathways: string[], names: PathwayNames) =>
	pathways.length === names.size ? '' : pathways.map((slug) => names.get(slug) ?? slug).join(' · ')

const labelText = (text: string): JsonNode => ({ type: 'text', text, marks: [{ type: 'bold' }] })
const paragraph = (text: string): JsonNode => ({ type: 'paragraph', content: [labelText(text)] })

// When shared items resume after a different row, put the name inside
// that item. A band over it would make all the later rows look like its own.
function namedRow(row: JsonNode, label: string): JsonNode {
	if (row.type === 'paragraph')
		return {
			...row,
			content: [labelText(label), { type: 'text', text: ' · ' }, ...(row.content ?? [])],
		}
	if (row.type === 'resourceList')
		return { type: 'box', attrs: { kind: 'callout' }, content: [paragraph(label), row] }
	const [first, ...rest] = row.content ?? []
	if (row.type === 'tableRow' && first)
		return {
			...row,
			content: [{ ...first, content: [paragraph(label), ...(first.content ?? [])] }, ...rest],
		}
	return { ...row, content: [paragraph(label), ...(row.content ?? [])] }
}

/** Show row sources within a table or titled list. On a guide tab use only
 * that pathway's rows. A label on the box already covers its common rows. */
export function displayRows(
	node: JsonNode,
	groups: readonly SourceGroup[] | undefined,
	names: PathwayNames,
	only?: string,
): JsonNode {
	if (!groups) return node
	const rows = node.content ?? []
	const content: JsonNode[] = []
	const sources = new Set(groups.flatMap((g) => g.pathways))
	const common = (g: SourceGroup) => g.pathways.length === sources.size
	const lastShared = groups.findLast((g) => common(g) && rows[g.start]?.type !== 'banner')
	for (const group of groups) {
		if (only && !group.pathways.includes(only)) continue
		const label = only || common(group) ? '' : sourceLabel(group.pathways, names)
		const items = rows.slice(group.start, group.start + group.count)
		if (label && lastShared && group.start < lastShared.start) {
			content.push(...items.map((item) => namedRow(item, label)))
			continue
		}
		if (label) {
			if (node.type === 'table') {
				const colspan =
					rows[0]?.content?.reduce((n, cell) => n + Number(cell.attrs?.colspan ?? 1), 0) ?? 1
				content.push({
					type: 'tableRow',
					content: [{ type: 'tableHeaderCell', attrs: { colspan }, content: [paragraph(label)] }],
				})
			} else content.push({ type: 'banner', attrs: { tone: 'sub' }, content: [labelText(label)] })
		}
		content.push(...items)
	}
	// A single guide has no source breaks. Put its resources back in one list.
	if (only && content[1]?.type === 'resourceList' && content.length > 2) {
		const [heading, first, ...rest] = content
		if (heading && first && rest.every((r) => r.type === 'resourceList')) {
			const resources = [first, ...rest].flatMap((r) => r.content ?? [])
			return { ...node, content: [heading, { ...first, content: resources }] }
		}
	}
	return { ...node, content }
}

export const hasBody = (node: JsonNode | null) =>
	!!node && !(node.type === 'paragraph' && !node.content?.length)

interface Heading {
	from: string
	printedNumber: string | null
	title: string | null
	titleCitations?: string[]
}

interface Run<B> {
	pathways: string[]
	heading?: Heading
	blocks: B[]
}

/** Start with an unlabelled heading if the opening is shared. Where the
 * pathways open separately, repeat the heading under each name. A shared
 * ending, such as a resources box, still appears just once. Keep a distinct
 * title even if that pathway contributed no text beneath it. */
export function sectionRuns<B extends { node: JsonNode | null }>(
	section: { headings: Heading[]; groups: SourceGroup[]; blocks: B[] },
	singleHeading = false,
): Run<B>[] {
	const runs: Run<B>[] = []
	for (const { start, count, pathways } of section.groups) {
		const blocks = section.blocks.slice(start, start + count).filter((b) => hasBody(b.node))
		if (blocks.length) runs.push({ pathways, blocks })
	}
	const { headings } = section
	const first = headings[0]
	if (!first) return runs
	const same = headings.every(
		(h) => h.printedNumber === first.printedNumber && h.title === first.title,
	)
	const all = headings.map((h) => h.from)
	const firstRun = runs[0]
	if (
		same &&
		(singleHeading ||
			!firstRun ||
			firstRun.pathways.length === all.length ||
			!headings.every((h) => runs.find((r) => r.pathways.includes(h.from))?.pathways.length === 1))
	) {
		const heading = {
			...first,
			titleCitations: [...new Set(headings.flatMap((h) => h.titleCitations ?? []))],
		}
		if (firstRun?.pathways.length === all.length) firstRun.heading = heading
		else runs.unshift({ pathways: all, heading, blocks: [] })
	} else {
		const pending = new Map(headings.map((h) => [h.from, h]))
		const labelled: Run<B>[] = []
		for (const run of runs) {
			for (const slug of run.pathways) {
				const heading = pending.get(slug)
				if (!heading) continue
				if (run.pathways.length === 1) run.heading = heading
				else labelled.push({ pathways: [slug], heading, blocks: [] })
				pending.delete(slug)
			}
			labelled.push(run)
		}
		for (const [slug, heading] of pending) labelled.push({ pathways: [slug], heading, blocks: [] })
		return labelled
	}
	return runs
}

/** The standalone HTML and Markdown must still identify the source above its text.
 * The caller already supplies the section's main heading separately. */
export function labelledBody(section: ComposedSection, names: PathwayNames): JsonNode {
	const content: JsonNode[] = []
	for (const run of sectionRuns(section)) {
		const label = sourceLabel(run.pathways, names)
		if (label) content.push(paragraph(label))
		if (
			run.heading &&
			(run.heading.title !== section.section.title ||
				run.heading.printedNumber !== section.section.printedNumber)
		)
			content.push(
				paragraph([run.heading.printedNumber, run.heading.title].filter(Boolean).join(' ')),
			)
		for (const block of run.blocks) content.push(displayRows(block.node, block.rowGroups, names))
	}
	return { type: 'doc', content }
}
