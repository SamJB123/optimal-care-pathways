/** A template pen box is a place to write. It may also contain the
 * pathway's actual answer (including timeframes drawn from the full text).
 * Only a reader sees this projection. Review, publish checks and the stored
 * bodies must still see every open choice, placeholder and instruction. */
import { inlineText, walkNodes } from './derived.ts'
import { sameWords } from './layers.ts'
import type { SectionNote } from './notes.ts'
import { blockingPlaceholders, isSubjectPlaceholder, publishBody } from './publish.ts'
import { emptyBody, type JsonNode } from './schema.ts'

type TemplateBox = { box: JsonNode; instructions: Set<string>; listPrompts: Set<string> }
export type TemplateBoxes = Map<string, TemplateBox>
const pen = (n: JsonNode) => n.type === 'box' && n.attrs?.kind === 'developer'

/** Index only identified boxes from this edition's own template. */
export function indexBoxes(
	boxes: TemplateBoxes,
	body: JsonNode | null,
	notes: readonly SectionNote[],
) {
	if (!body) return
	const instructions = new Set(notes.flatMap((n) => (!n.inline && n.anchor ? [n.anchor] : [])))
	// A final lead-in in Word can run straight into the instruction, with
	// no colon. Require the list request *after* this exact subject field.
	const listAfter = new Set(
		notes.flatMap((n) =>
			!n.inline &&
			n.anchor &&
			n.at === 'after' &&
			n.content.some((p) => /^list\b/i.test(inlineText(p)))
				? [n.anchor]
				: [],
		),
	)
	walkNodes(body, (box) => {
		const id = box.attrs?.blockId
		if (!pen(box) || typeof id !== 'string') return
		const listPrompts = new Set<string>()
		for (const p of box.content ?? []) {
			const anchor = p.attrs?.blockId
			if (typeof anchor !== 'string' || !listAfter.has(anchor)) continue
			if (
				p.content?.some((n) =>
					n.marks?.some(
						(m) =>
							m.type === 'placeholder' && isSubjectPlaceholder(String(m.attrs?.label ?? n.text)),
					),
				)
			)
				listPrompts.add(anchor)
		}
		boxes.set(id, { box, instructions, listPrompts })
	})
}

/** A bare lead-in in an unfilled pen box, e.g. a request for a list.
 * Require both an attached author note and the unchanged template box.
 * Never guess from colour, punctuation or medical wording alone. */
function emptyPrompt(node: JsonNode, { instructions, listPrompts }: TemplateBox) {
	const id = node.attrs?.blockId
	const instructed = typeof id === 'string' && instructions.has(id)
	if (node.type === 'variants') return instructed
	if (node.type !== 'paragraph' || !node.content?.every((n) => n.type === 'text')) return false
	if (blockingPlaceholders(node) > 0) return true
	const line = inlineText(node)
	return instructed && (line.endsWith(':') || (listPrompts.has(id) && /\p{L}$/u.test(line)))
}

function unchangedPrompt(box: JsonNode, base: TemplateBox, subject: string) {
	// Do not separate a lead-in from a checklist, table or other answer.
	const children = box.content ?? []
	if (!children.every((n) => n.type === 'paragraph' || n.type === 'variants')) return false
	if (!children.some((n) => base.instructions.has(String(n.attrs?.blockId)))) return false
	const original = publishBody({ type: 'doc', content: [base.box] }, subject)?.content?.[0]
	return !!original && sameWords(original, box, subject)
}

export function readerBoxes(
	body: JsonNode | null,
	subject: string,
	boxes: TemplateBoxes,
): JsonNode | null {
	if (!body) return null
	function visit(node: JsonNode, top = false): JsonNode {
		if (pen(node)) {
			// A plain box retains its id, accessibility and any authored rows.
			const attrs = { ...node.attrs, kind: 'plain', icon: '' }
			const base = top && boxes.get(String(node.attrs?.blockId))
			let content = node.content ?? []
			if (base && unchangedPrompt(node, base, subject))
				content = content.filter((child) => !emptyPrompt(child, base))
			return { ...node, attrs, content: content.map((c) => visit(c)) }
		}
		if (!node.content) return node
		const content = node.content.map((c) => visit(c, node.type === 'doc'))
		return content.some((child, i) => child !== node.content?.[i]) ? { ...node, content } : node
	}
	const result = visit(body)
	if (result === body || !result.content) return result
	// The guide's writing boxes are top-level. Keep the document schema
	// valid when a prompt was the only thing beneath this heading.
	const content = result.content.filter((n) => n.type !== 'box' || n.content?.length)
	return content.length ? { ...result, content } : emptyBody()
}
