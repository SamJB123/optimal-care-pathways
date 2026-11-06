/**
 * What waits in each step of the overview's map (lifecycle/workspace.ts `stepAttention`):
 * the same signal on a core and a pathway. A step counts its changes as the review stands
 * (waiting on it while open, sent back once decided, every change with no review) and its
 * open threads, and on a core the pathways' suggestions on it. Template notes and
 * placeholders count for nothing.
 */

import { describe, expect, it } from 'vitest'
import type { DocumentState } from '#/server/lifecycle.ts'
import { stepAttention } from './workspace.ts'

// Two steps: Step 1 (address "1") with a subsection, Step 2 (address "2").
const sections = [
	{ id: 's1', parentId: null, address: '1' },
	{ id: 's1a', parentId: 's1', address: '1/a' },
	{ id: 's2', parentId: null, address: '2' },
]
type Decision = 'approved' | 'changes_requested' | null
const change = (part: string, decision: Decision | 'uncovered') => ({
	part,
	change: {
		decision:
			decision === 'uncovered' ? null : { decision, note: null, decidedBy: null, decidedAt: null },
	} as DocumentState['changes'][number],
})
const review = (decision: Decision) => ({ decision }) as NonNullable<DocumentState['review']>
const thread = (sectionId: string, extra: { replyTo?: string; resolvedAt?: number } = {}) => ({
	sectionId,
	kind: 'comment' as const,
	replyTo: extra.replyTo ?? null,
	resolvedAt: extra.resolvedAt ?? null,
})

describe('the map’s step attention', () => {
	it('with a review open: the undecided changes it covers, and those made since', () => {
		const out = stepAttention({
			sections,
			changes: [
				change('1', null),
				change('1', 'approved'),
				change('1', 'uncovered'),
				change('2', 'approved'),
			],
			review: review(null),
			edition: 'none',
			comments: [],
		})
		expect(out.get('1')).toEqual({
			count: 2,
			lines: ['1 change waiting on review', '1 change since the review was asked for'],
		})
		// Every change in Step 2 is decided: nothing waits there.
		expect(out.has('2')).toBe(false)
	})

	it('once decided: only what was sent back; an approved review leaves nothing waiting', () => {
		const changes = [change('1', 'changes_requested'), change('1', 'approved')]
		const sentBack = stepAttention({
			sections,
			changes,
			review: review('changes_requested'),
			edition: 'published',
			comments: [],
		})
		expect(sentBack.get('1')).toEqual({ count: 1, lines: ['1 change sent back for changes'] })
		const approved = stepAttention({
			sections,
			changes: [change('1', 'approved')],
			review: review('approved'),
			edition: 'published',
			comments: [],
		})
		expect(approved.size).toBe(0)
	})

	it('with no review: every change, worded by the edition it is measured from', () => {
		const changes = [change('1', 'uncovered'), change('1', 'uncovered'), change('2', 'uncovered')]
		const words = (edition: 'published' | 'printed' | 'none') =>
			stepAttention({ sections, changes, review: null, edition, comments: [] }).get('1')?.lines
		expect(words('published')).toEqual(['2 changes since the published edition'])
		expect(words('printed')).toEqual(['2 sections to review for the next edition'])
		expect(words('none')).toEqual(['2 sections to review for the first edition'])
	})

	it('counts open threads by their first comment, in the step their section is in', () => {
		const out = stepAttention({
			sections,
			changes: [],
			review: null,
			edition: 'published',
			comments: [
				thread('s1a'),
				{ ...thread('s1a'), kind: 'suggestion' },
				// A reply, and a resolved thread: nothing more waits.
				thread('s1a', { replyTo: 'c1' }),
				thread('s2', { resolvedAt: 1 }),
			],
		})
		expect(out.get('1')).toEqual({ count: 2, lines: ['1 open comment', '1 open suggestion'] })
		expect(out.has('2')).toBe(false)
	})

	it('on a core: the pathways’ open suggestions on a step’s sections', () => {
		const out = stepAttention({
			sections,
			changes: [],
			review: null,
			edition: 'published',
			comments: [],
			pathwaySuggestions: { s1a: 2, s2: 1 },
		})
		expect(out.get('1')).toEqual({ count: 2, lines: ['2 suggestions from pathways to answer'] })
		expect(out.get('2')).toEqual({ count: 1, lines: ['1 suggestion from a pathway to answer'] })
	})
})
