/**
 * Central migration rules (U-4, decision 194): decisions Cancer Australia takes once that
 * every pathway's migration applies. A rule names a passage by the heading the editions print
 * it under and either its opening words (the passage is left out) or the exact sentences left
 * out of it, and applies to every edition that prints it. The central team keeps them in the
 * CMS (`migration_rules`, its admin view); these are the ones the marked-up editions record,
 * seeded there, and the ones a migration outside the worker (the seed, the tests) applies.
 */

import type { JsonNode } from '#/content/schema.ts'
import { normalWords, sentencesOf } from './sentences.ts'

export interface MigrationRule {
	id: string
	/** The heading as the editions print it, without its number. */
	heading: string
	/** The passage's opening words, where the whole passage is left out. */
	opens?: string | null
	/** The sentences left out, where only they are. */
	sentences?: readonly string[] | null
	why: string
	decidedBy: string
	decidedOn?: string | null
	recordedIn?: string | null
}

export const SEEDED_RULES: readonly MigrationRule[] = [
	{
		id: 'rule-atsi-referral',
		heading: 'Initial referral',
		opens:
			'Aboriginal and Torres Strait Islander patients will need a culturally appropriate referral',
		why: 'Population-based content: the optimal care pathway for Aboriginal and Torres Strait Islander people says it ("Agreed with CA not to include as this is population-based content").',
		decidedBy: 'Cancer Australia, with its supplier',
		decidedOn: '2026-10',
		recordedIn: 'The colorectal migration (marked-up edition, p.34)',
	},
	{
		id: 'rule-non-complex-mdm',
		heading: 'Timing for multidisciplinary team planning',
		sentences: [
			'Some patients with non-complex cancers may not be discussed by a multidisciplinary team; instead the team may have treatment plan protocols that will be applied if the patient’s case (cancer) meets the criteria.',
			'If patients are not discussed at an MDM, they should at least be named on the agenda for noting.',
		],
		why: 'Patients with non-complex cancers not discussed by a multidisciplinary team: "removed from all OCPs on advice from the CEO".',
		decidedBy: 'Cancer Australia, on advice from its CEO',
		decidedOn: '2026-10',
		recordedIn: 'The colorectal migration (marked-up edition, p.38)',
	},
	{
		id: 'rule-rrr-systemic-therapy',
		heading: 'Training and experience required of the appropriate specialists',
		opens: 'In a setting where no medical oncologist is locally available',
		why: 'Systemic therapy delivered where no medical oncologist is local: covered by the optimal care pathway for people living in rural and remote areas ("Not included - covered by RRR OCP").',
		decidedBy: 'Cancer Australia, with its supplier',
		decidedOn: '2026-10',
		recordedIn: 'The colorectal migration (marked-up edition, p.47)',
	},
]

/** What a rule does to a passage: leaves it out, or leaves these sentences out of it. */
export type RuleEffect =
	| { rule: MigrationRule; whole: true }
	| { rule: MigrationRule; whole: false; sentences: string[] }

/**
 * The rule a passage falls under, by its printed heading (number aside) and its words, or
 * null. A rule's sentences leave the passage whole where they are all of it.
 */
export function ruleFor(
	rules: readonly MigrationRule[],
	heading: string,
	text: string,
): RuleEffect | null {
	const at = normalWords(heading)
	const words = normalWords(text)
	for (const rule of rules) {
		if (normalWords(rule.heading) !== at) continue
		if (rule.opens && words.startsWith(normalWords(rule.opens))) return { rule, whole: true }
		const found = (rule.sentences ?? []).filter((s) => words.includes(normalWords(s)))
		if (found.length === 0) continue
		const left = sentencesOf(text).filter(
			(s) => !found.some((f) => normalWords(f) === normalWords(s)),
		)
		return left.length === 0 ? { rule, whole: true } : { rule, whole: false, sentences: found }
	}
	return null
}

/**
 * A block without the sentences named: each cut from the text where it stands (with the space
 * after it), the marks on what remains kept. A sentence the block's text holds only across a
 * citation or a mark is cut the same way, by its place in the block's characters.
 */
export function withoutSentences(node: JsonNode, sentences: readonly string[]): JsonNode {
	if (!node.content) return node
	const isTextblock = node.content.every(
		(c) =>
			c.type === 'text' ||
			c.type === 'citation' ||
			c.type === 'hardBreak' ||
			c.type === 'footnote' ||
			c.type === 'sectionRef',
	)
	if (!isTextblock)
		return { ...node, content: node.content.map((c) => withoutSentences(c, sentences)) }
	let content = node.content
	for (const sentence of sentences) {
		const text = content.map((c) => (c.type === 'text' ? (c.text ?? '') : '')).join('')
		const at = text.indexOf(sentence)
		if (at < 0) continue
		let end = at + sentence.length
		while (text[end] === ' ') end++
		content = cut(content, at, end)
	}
	return { ...node, content }
}

/** Inline content with characters `from`–`to` of its text removed. */
function cut(content: readonly JsonNode[], from: number, to: number): JsonNode[] {
	const out: JsonNode[] = []
	let seen = 0
	for (const n of content) {
		if (n.type !== 'text') {
			if (!(seen > from && seen < to)) out.push(n)
			continue
		}
		const text = n.text ?? ''
		const start = seen
		const end = seen + text.length
		seen = end
		const keep = text.slice(0, Math.max(0, from - start)) + text.slice(Math.max(0, to - start))
		if (end <= from || start >= to) out.push(n)
		else if (keep) out.push({ ...n, text: keep })
	}
	return out
}
