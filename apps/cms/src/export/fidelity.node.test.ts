/**
 * The round trip's comparison (fidelity.ts) on its own: a template's model against itself
 * differs in nothing, and each kind of difference planted in a copy is reported once,
 * under the Word id of the paragraph or row it is in.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { readOptionsFor } from '#/template/extract/leftovers.ts'
import type {
	Block,
	ExtractedDocument,
	Paragraph,
	Section,
	Table,
} from '#/template/extract/model.ts'
import { readDocx } from '#/template/extract/read-docx.ts'
import { TEMPLATE_ISSUE, templateByKey } from '#/template/templates.ts'
import { compareModels } from './fidelity.ts'

const read = (key: string): ExtractedDocument => {
	const template = templateByKey(key)
	const file = join(
		import.meta.dirname,
		'..',
		'..',
		'template',
		TEMPLATE_ISSUE,
		'source',
		template.sourceFile,
	)
	return readDocx(new Uint8Array(readFileSync(file)), template.sourceFile, readOptionsFor(key))
		.model
}

let cancer: ExtractedDocument
beforeAll(() => {
	cancer = read('cancer-template')
}, 60_000)

/** Every paragraph and table of a model, by Word id. */
function index(model: ExtractedDocument) {
	const paragraphs = new Map<string, { paragraph: Paragraph; siblings: Block[] }>()
	const tables: Table[] = []
	const visit = (blocks: Block[]) => {
		for (const b of blocks) {
			if (b.kind === 'paragraph' && b.paraId)
				paragraphs.set(b.paraId, { paragraph: b, siblings: blocks })
			else if (b.kind === 'list') for (const item of b.items) visit(item.blocks)
			else if (b.kind === 'table') {
				tables.push(b)
				for (const row of b.rows) for (const cell of row.cells) visit(cell.blocks)
			}
		}
	}
	const sections = (list: Section[]) => {
		for (const s of list) {
			visit(s.blocks)
			sections(s.children)
		}
	}
	sections(model.sections)
	return { paragraphs, tables }
}

describe('the round trip’s comparison', () => {
	it('finds nothing between a template and itself', () => {
		for (const key of ['cancer-template', 'population-template', 'principles'])
			expect(compareModels(read(key), read(key)), key).toEqual([])
	})

	it('reports each planted difference under the paragraph or row it is in', () => {
		const copy = structuredClone(cancer)
		const { paragraphs, tables } = index(copy)
		const at = (id: string) => {
			const found = paragraphs.get(id)
			if (!found) throw new Error(`no paragraph ${id}`)
			return found
		}
		// 1.1.1: words changed, a run unbolded, a style changed, a paragraph removed.
		const words = at('74382B06').paragraph
		const first = words.runs[0]
		if (first) first.text = `${first.text}(edited) `
		const bold = at('1C9C5D10').paragraph.runs[0]
		if (bold) bold.bold = false
		at('456B4882').paragraph.style = 'Body'
		const removed = at('20C4F990')
		removed.siblings.splice(removed.siblings.indexOf(removed.paragraph), 1)
		// A row's span changed.
		const row = tables.flatMap((t) => t.rows).find((r) => r.paraId === '6A522390')
		const cell = row?.cells[0]
		if (cell) cell.colSpan = 1
		// An endnote's words.
		const endnote = copy.endnotes[0]?.runs[1]
		if (endnote) endnote.text = 'Changed.'

		const found = compareModels(cancer, copy).map((d) => `${d.id} ${d.kind}`)
		expect(found).toEqual(
			expect.arrayContaining([
				'74382B06 text',
				'1C9C5D10 format: bold',
				'456B4882 style',
				'20C4F990 missing',
				'6A522390 row',
				// By its Word id, never its number.
				'endnote 721C8CEA endnote',
			]),
		)
		// Nothing else: the planted differences alone (and the order of nothing changed).
		expect(found).toHaveLength(6)
	})
})
