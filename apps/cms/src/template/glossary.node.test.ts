/**
 * The glossary as content (V-5) against the seeds and the printed editions: each core entry is
 * printed word for word by ten or more editions (195); the cancer and population cores hold
 * the Glossary, core's entries, before the References; every reviewed term link marks its term
 * in the Word paragraph it names (196); and a term reads as a link to its entry, its
 * definition beside it, where the glossary defines it.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { emptyDerived } from '#/content/derived.ts'
import { renderBodyHtml } from '#/content/render-html.tsx'
import type { JsonNode } from '#/content/schema.ts'
import { seededCores } from '#/ingest/redrafts.ts'
import { deterministicId } from '../../scripts/ids.ts'
import {
	CORE_GLOSSARY,
	GLOSSARY_KEYS,
	glossaryEntriesOf,
	glossaryView,
	TERM_LINKS,
	TERMS_TO_WRITE,
	termKey,
} from './glossary.ts'
import { holdsReferences } from './references-part.ts'

const appDir = join(import.meta.dirname, '..', '..')

/** Every paragraph's words in a read model, at any depth. */
function paragraphsOf(model: unknown): string[] {
	const out: string[] = []
	const visit = (n: unknown) => {
		if (Array.isArray(n)) return n.forEach(visit)
		if (!n || typeof n !== 'object') return
		const runs = (n as { runs?: { text?: string }[] }).runs
		if (Array.isArray(runs))
			out.push(
				runs
					.map((r) => r.text ?? '')
					.join('')
					.replace(/\s+/g, ' '),
			)
		for (const v of Object.values(n)) if (typeof v === 'object') visit(v)
	}
	visit(model)
	return out
}

describe('the glossary as content (V-5)', () => {
	const { cores } = seededCores(deterministicId)

	it('takes as core the definitions ten or more printed editions give word for word', () => {
		const dir = join(appDir, 'legacy', 'extracted')
		const editions = readdirSync(dir)
			.filter((f) => f.endsWith('.model.json'))
			.map((f) => paragraphsOf(JSON.parse(readFileSync(join(dir, f), 'utf8'))).join('\n'))
		expect(editions.length).toBe(35)
		for (const entry of CORE_GLOSSARY) {
			const printing = editions.filter((text) => text.includes(entry.definition)).length
			expect(printing, entry.term).toBeGreaterThanOrEqual(10)
		}
	})

	it('stands in the cancer and population cores, core’s entries, before the References', () => {
		for (const kind of ['cancer', 'population'] as const) {
			const sections = cores.get(kind)?.sections ?? []
			const glossary = sections.find((s) => s.key === GLOSSARY_KEYS[kind])
			const references = sections.find((s) => s.parentId === null && holdsReferences(s.key))
			expect(glossary?.title).toBe('Glossary')
			expect(glossary?.pathwayOwnership).toBe('shared')
			expect((glossary?.orderIndex ?? 0) < (references?.orderIndex ?? 0)).toBe(true)
			expect(glossaryEntriesOf(glossary?.bodyJson).map((e) => [e.term, e.definition])).toEqual(
				CORE_GLOSSARY.map((e) => [e.term, e.definition]),
			)
		}
	})

	it('marks every reviewed term in the Word paragraph its link names', () => {
		const marked = new Map<string, Set<string>>()
		for (const kind of ['cancer', 'population'] as const) {
			const visit = (n: JsonNode, para: string | null) => {
				const here = String(n.attrs?.source ?? '').split(' ')[0] || para
				if (n.type === 'text')
					for (const m of n.marks ?? [])
						if (m.type === 'term') {
							const key = `${kind}-template ${here ?? ''}`
							marked.set(key, (marked.get(key) ?? new Set()).add(String(m.attrs?.term)))
						}
				for (const c of n.content ?? []) visit(c, here)
			}
			for (const s of cores.get(kind)?.sections ?? []) visit(s.bodyJson, null)
		}
		for (const link of TERM_LINKS)
			expect(
				marked.get(`${link.template} ${link.para}`)?.has(termKey(link.term)),
				`${link.para} ${link.term}`,
			).toBe(true)
		// The terms no core entry defines, for the central team to write.
		expect(TERMS_TO_WRITE).toContain('cascade testing')
		expect(TERMS_TO_WRITE).not.toContain('targeted therapy')
	})

	it('reads a term as a link to its entry, its definition beside it', () => {
		const glossary = cores.get('cancer')?.sections.find((s) => s.key === GLOSSARY_KEYS.cancer)
		const view = glossaryView([{ key: GLOSSARY_KEYS.cancer, body: glossary?.bodyJson ?? null }])
		const target = view.glossary['targeted therapy']
		expect(target?.blockId).toMatch(/^blk_/)
		const html = renderBodyHtml(
			{
				type: 'doc',
				content: [
					{
						type: 'paragraph',
						content: [
							{
								type: 'text',
								text: 'Targeted therapy',
								marks: [{ type: 'term', attrs: { term: 'targeted therapy' } }],
							},
							{ type: 'text', text: ' and ' },
							{
								type: 'text',
								text: 'cascade testing',
								marks: [{ type: 'term', attrs: { term: 'cascade testing' } }],
							},
						],
					},
				],
			},
			{ ...emptyDerived(), glossary: view.glossary, anchors: view.anchors },
		)
		expect(html).toContain(`href="#${target?.blockId}"`)
		expect(html).toContain('title="a medicine that blocks the growth and spread of cancer')
		// No entry yet: the words, not a link.
		expect(html).toMatch(
			/<span data-ocp="term" data-term="cascade testing">cascade testing<\/span>/,
		)
	})
})
