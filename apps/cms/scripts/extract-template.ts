/**
 * Stage one of the template pipeline: a template's Word file → the extracted document
 * model, and the figures it embeds (decision 159).
 *
 *   pnpm template:extract cancer-template      (or principles, population-template, all)
 *   → template/<issue>/extracted/<key>.model.json
 *   → public/template-figures/<key>/<media file>   (image30.png, image15.svg, …)
 *
 * Both outputs are committed: the model is the seed's input, the figures are what the
 * image nodes reference. A Windows metafile is not written: no browser shows one, and the
 * mapper leaves it out. Re-running on the same file reproduces both.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { readOptionsFor } from '../src/template/extract/leftovers.ts'
import type { Block, ExtractedDocument, Section } from '../src/template/extract/model.ts'
import { readDocx } from '../src/template/extract/read-docx.ts'
import {
	TEMPLATE_ISSUE,
	TEMPLATES,
	type TemplateInfo,
	templateByKey,
} from '../src/template/templates.ts'

const arg = process.argv[2]
if (!arg) {
	console.error(
		`usage: tsx scripts/extract-template.ts <${[...TEMPLATES.map((t) => t.key), 'all'].join('|')}>`,
	)
	process.exit(2)
}
const appDir = join(import.meta.dirname, '..')
const dataDir = join(appDir, 'template', TEMPLATE_ISSUE)

const summary = (m: ExtractedDocument): string => {
	const counts = {
		sections: 0,
		paragraphs: 0,
		lists: 0,
		listItems: 0,
		tables: 0,
		cells: 0,
		figures: 0,
	}
	const countBlocks = (blocks: Block[]) => {
		for (const b of blocks) {
			if (b.kind === 'paragraph') counts.paragraphs++
			else if (b.kind === 'list') {
				counts.lists++
				for (const item of b.items) {
					counts.listItems++
					countBlocks(item.blocks)
				}
			} else if (b.kind === 'table') {
				counts.tables++
				for (const row of b.rows)
					for (const cell of row.cells) {
						counts.cells++
						countBlocks(cell.blocks)
					}
			} else counts.figures++
		}
	}
	const countSections = (sections: Section[]) => {
		for (const s of sections) {
			counts.sections++
			countBlocks(s.blocks)
			countSections(s.children)
		}
	}
	countBlocks(m.front)
	countSections(m.sections)
	return `${m.source}: ${counts.sections} sections, ${counts.paragraphs} paragraphs, ${counts.lists} lists (${counts.listItems} items), ${counts.tables} tables (${counts.cells} cells), ${counts.figures} figures, ${m.footnotes.length} footnotes, ${m.endnotes.length} endnotes, ${m.warnings.length} warnings`
}

const extract = (template: TemplateInfo) => {
	const source = join(dataDir, 'source', template.sourceFile)
	const { model, media } = readDocx(
		new Uint8Array(readFileSync(source)),
		template.sourceFile,
		readOptionsFor(template.key),
	)

	const outDir = join(dataDir, 'extracted')
	mkdirSync(outDir, { recursive: true })
	const target = join(outDir, `${template.key}.model.json`)
	writeFileSync(target, `${JSON.stringify(model, null, '\t')}\n`)
	console.log(summary(model))
	for (const w of model.warnings) console.log(`  ${w.message}`)
	console.log(`→ ${target}`)

	const figuresDir = join(appDir, 'public', 'template-figures', template.key)
	mkdirSync(figuresDir, { recursive: true })
	let written = 0
	for (const [path, bytes] of media) {
		if (/\.(emf|wmf)$/i.test(path)) continue
		writeFileSync(join(figuresDir, basename(path)), bytes)
		written++
	}
	console.log(`${written} figures → ${figuresDir}`)
}

for (const template of arg === 'all' ? TEMPLATES : [templateByKey(arg)]) extract(template)
