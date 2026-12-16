/**
 * What can be shown once within a heading. Typesetting, Word ids and the different
 * templates' block ids aren't content. A different destination, citation, checklist
 * instruction or table layout is content, even when the printed words are the same.
 */
import { citationAsSet, type JsonNode } from '#/content/schema.ts'
import type { NumberedReference } from './published.ts'

// The two Word files package some identical figures under different URLs. Only alias
// pairs checked byte for byte against public/template-figures in compose.node.test.ts.
const figures = new Map<string, string>()
function sameFile(prefix: string, population: string, cancer = population) {
	figures.set(
		`/template-figures/${prefix}population-template/image${population}`,
		`/template-figures/${prefix}cancer-template/image${cancer}`,
	)
}
for (const name of ['1.jpg', '2.emf.svg', '4.svg', '6.svg', '8.svg', '10.svg']) {
	sameFile('', name)
	sameFile('qrg-', name)
}
for (const n of [11, 12, 13]) sameFile('', `${n}.png`)
for (const n of [15, 17, 19, 21, 23, 25, 27, 29, 42]) sameFile('', `${n}.svg`)
for (const n of [12, 14, 16, 18, 22, 24]) sameFile('qrg-', `${n}.svg`)
for (const [pop, cancer] of [
	[36, 34],
	[39, 36],
	[41, 38],
	[44, 40],
	[46, 44],
] as const)
	sameFile('', `${pop}.svg`, `${cancer}.svg`)
sameFile('', '37.png', '30.png')

export function figureIdentity(src: unknown): string {
	return typeof src === 'string' ? (figures.get(src) ?? src) : ''
}

/**
 * Word can give the same endnote a new id wherever it is cited. Share a
 * number only when the text, links and formatted entry are identical. The
 * source document and its ids stay intact outside the combined reading.
 */
export function referenceAliases(
	refs: readonly Pick<NumberedReference, 'id' | 'citation' | 'url' | 'label' | 'content'>[],
) {
	const first = new Map<string, string>()
	const aliases = new Map<string, string>()
	for (const ref of refs) {
		if (!ref.citation.trim() || ref.citation === '(reference missing)') continue
		const key = JSON.stringify([ref.citation, ref.url, ref.label, ref.content])
		const id = first.get(key)
		if (id) aliases.set(ref.id, id)
		else first.set(key, ref.id)
	}
	return aliases
}

/** Rewrite only the combined view, and only paths that contain an alias. */
export function sharedCitations(node: JsonNode, aliases: ReadonlyMap<string, string>): JsonNode {
	if (!aliases.size) return node
	if (node.type === 'citation' && !citationAsSet(node.attrs)) {
		const id = aliases.get(String(node.attrs?.referenceId))
		if (id) return { ...node, attrs: { ...node.attrs, referenceId: id } }
	}
	if (!node.content?.length) return node
	const content = node.content.map((child) => sharedCitations(child, aliases))
	return content.some((child, i) => child !== node.content?.[i]) ? { ...node, content } : node
}

// Folding case or superscripts is fine for a search index, but it can
// change the meaning of a unit or an abbreviation in a published reading.
const written = (text: string) =>
	text
		.normalize('NFC')
		.replace(/[‘’]/g, "'")
		.replace(/[“”]/g, '"')
		.replace(/\s+/g, ' ')
		.replace(/ (?=[.,;:!?)\]])/g, '')
		.replace(/(?<=[([]) /g, '')
		.trim()

/** No match for an empty paragraph, a derived view, or another wordless placeholder.
 * A figure with a known source can match that very figure. The steps map is
 * derived once for the reading, so two placeholders denote that same map. */
export function blockIdentity(
	node: JsonNode,
	references: ReadonlyMap<string, string>,
	sections: ReadonlyMap<string, string>,
	numbers?: ReadonlyMap<string, string | null>,
): string | null {
	const details: unknown[] = []
	let hasContent = node.type === 'pathwayMap'
	// Formatting can split a word across text nodes. Only flush the run at
	// a structural boundary or a meaningful inline marker, so that a citation
	// on an earlier sentence cannot match one at the end of the paragraph.
	let words = ''
	const flush = () => {
		const text = written(words)
		if (text) {
			details.push(['text', text])
			hasContent = true
		}
		words = ''
	}
	const address = (a?: Record<string, unknown>) => sections.get(String(a?.key)) ?? a?.address
	function visit(n: JsonNode) {
		const a = n.attrs ?? {}
		if (n.type === 'hardBreak') {
			words += ' '
			return
		}
		if (n.type !== 'text') flush()
		switch (n.type) {
			case 'text': {
				// One edition can link the whole phrase “Section 4.2 for details”
				// where another inserts a numbered reference. Compare the same
				// words around the same target. Keep block links and stale numbers.
				const link = n.marks?.length === 1 ? n.marks[0] : undefined
				if (link?.type === 'sectionLink' && !link.attrs?.block) {
					const target = address(link.attrs)
					const parts = /^(section\s+)(\d+(?:\.\d+)*)(\b\D*)$/i.exec(n.text ?? '')
					if (parts && typeof target === 'string' && numbers?.get(target) === parts[2]) {
						words += parts[1]
						flush()
						details.push(['sectionRef', target, 'number'])
						words += parts[3]
						return
					}
				}
				const marks: unknown[] = []
				for (const m of n.marks ?? []) {
					if (m.type === 'link' || m.type === 'pathwayLink')
						marks.push([m.type, m.attrs?.href, m.attrs?.address, m.attrs?.key])
					if (m.type === 'superscript' || m.type === 'subscript') marks.push(m.type)
					if (m.type === 'term') marks.push(['term', m.attrs?.term])
					if (m.type === 'placeholder') marks.push(['placeholder', m.attrs?.label])
					if (m.type === 'sectionLink')
						marks.push(['sectionLink', address(m.attrs), m.attrs?.block])
				}
				if (marks.length) {
					flush()
					details.push(['marks', marks])
				}
				words += n.text ?? ''
				if (marks.length) flush()
				break
			}
			case 'citation': {
				const id = String(a.referenceId)
				details.push([
					'citation',
					a.letter ? 'letter' : a.authorDate ? 'author-date' : 'number',
					citationAsSet(a) ?? references.get(id) ?? id,
				])
				break
			}
			case 'footnote':
				details.push(['footnote', a.text, a.content])
				break
			case 'sectionRef':
				details.push(['sectionRef', address(a), a.form])
				break
			case 'resource':
				details.push([
					'resource',
					a.title,
					a.url,
					a.block,
					a.afterTitle,
					sections.get(String(a.key)) ?? a.key,
				])
				hasContent ||= !!a.title || !!a.url
				break
			case 'image':
				details.push(['image', figureIdentity(a.src), a.alt ?? ''])
				hasContent ||= !!a.src
				break
			case 'list':
				details.push(['list', a.kind, a.order, a.negated, a.checked, figureIdentity(a.icon)])
				break
			case 'tableCell':
			case 'tableHeaderCell':
				details.push([n.type, a.colspan ?? 1, a.rowspan ?? 1])
				break
			case 'box':
				details.push(['box', a.kind])
				break
			default:
				details.push(n.type)
		}
		for (const child of n.content ?? []) visit(child)
		if (n.content?.length) {
			flush()
			details.push('/')
		}
	}
	visit(node)
	flush()
	return hasContent ? JSON.stringify(details) : null
}
