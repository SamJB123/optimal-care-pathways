/**
 * Stage one of the template pipeline: a template's Word file → the extracted document
 * model, and the figures it embeds (decision 159).
 *
 *   pnpm template:extract cancer-template      (or principles, population-template, all)
 *   → template/<issue>/extracted/<key>.model.json
 *   → public/template-figures/<key>/<media file>   (image30.png, image15.svg, …)
 *
 * Both outputs are committed: the model is the seed's input, the figures are what the
 * image nodes reference. A Windows metafile, which no browser shows, is written as the SVG
 * LibreOffice draws from it ("image2.emf.svg"); the export writes the metafile itself.
 * Re-running on the same file reproduces both.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { readOptionsFor } from '../src/template/extract/leftovers.ts'
import type { Block, ExtractedDocument, Section } from '../src/template/extract/model.ts'
import { readDocx } from '../src/template/extract/read-docx.ts'
import {
	guideTemplate,
	isMetafile,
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
		if (isMetafile(path)) {
			metafileDisplay(bytes, join(figuresDir, `${basename(path)}.svg`))
			written++
			continue
		}
		writeFileSync(join(figuresDir, basename(path)), bytes)
		written++
	}
	console.log(`${written} figures → ${figuresDir}`)
}

/**
 * A Windows metafile's display copy (no browser shows a metafile): the SVG LibreOffice draws
 * from it, cut to the drawing's own bounding box as LibreOffice records it (it places the
 * drawing on a page). Without LibreOffice the copy already committed stands; there being
 * none, extraction stops rather than leave a figure unshown.
 */
function metafileDisplay(bytes: Uint8Array, target: string) {
	const work = mkdtempSync(join(tmpdir(), 'ocp-metafile-'))
	try {
		const source = join(work, `figure${/\.wmf\.svg$/i.test(target) ? '.wmf' : '.emf'}`)
		writeFileSync(source, bytes)
		try {
			execFileSync('soffice', ['--headless', '--convert-to', 'svg', '--outdir', work, source], {
				stdio: 'ignore',
			})
		} catch {
			if (existsSync(target)) {
				console.log(`  LibreOffice not found: kept the committed ${basename(target)}`)
				return
			}
			throw new Error(`${basename(target)}: drawing a metafile needs LibreOffice (soffice)`)
		}
		const svg = readFileSync(join(work, 'figure.svg'), 'utf8')
		const box =
			/<rect class="BoundingBox"[^>]*\bx="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/.exec(
				svg,
			)
		if (!box) throw new Error(`${basename(target)}: LibreOffice recorded no bounding box`)
		const [, x, y, w, h] = box
		const cut = svg.replace(/<svg\b[^>]*?\bwidth="[^"]*" height="[^"]*" viewBox="[^"]*"/, (open) =>
			open
				.replace(/\bwidth="[^"]*"/, `width="${Number(w) / 100}mm"`)
				.replace(/\bheight="[^"]*"/, `height="${Number(h) / 100}mm"`)
				.replace(/\bviewBox="[^"]*"/, `viewBox="${x} ${y} ${w} ${h}"`),
		)
		if (cut === svg) throw new Error(`${basename(target)}: the SVG's frame was not where expected`)
		writeFileSync(target, cut)
	} finally {
		rmSync(work, { recursive: true, force: true })
	}
}

// A template with its quick reference guide (Q-1): the guide is extracted beside it, under
// its own key; a guide's key alone extracts the guide.
const guides = TEMPLATES.flatMap((t) => {
	const guide = guideTemplate(t)
	return guide ? [guide] : []
})
const chosen =
	arg === 'all'
		? [...TEMPLATES, ...guides]
		: [
				...guides.filter((g) => g.key === arg),
				...TEMPLATES.filter((t) => t.key === arg).flatMap((t) => {
					const guide = guideTemplate(t)
					return guide ? [t, guide] : [t]
				}),
			]
if (chosen.length === 0) templateByKey(arg)
for (const template of chosen) extract(template)
