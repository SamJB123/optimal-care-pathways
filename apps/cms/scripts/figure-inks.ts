/**
 * Prints src/content/figure-inks.css: the template figures drawn in a dark ink only, read from
 * each SVG's own colours (src/content/figure-inks.ts), which the night scheme lifts.
 *
 *   pnpm exec tsx scripts/figure-inks.ts > src/content/figure-inks.css
 *
 * Run it after extracting a template's figures (scripts/extract-template.ts); the node test
 * figure-inks.node.test.ts fails while the stylesheet and the figures disagree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { darkInkFigures, figureInksCss } from '../src/content/figure-inks.ts'

const root = join(import.meta.dirname, '..', 'public', 'template-figures')
const read = (key: string, name: string) => readFileSync(join(root, key, name), 'utf8')
const figures = readdirSync(root).flatMap((key) =>
	readdirSync(join(root, key))
		.filter((name) => name.endsWith('.svg'))
		.map((name) => ({ src: `/template-figures/${key}/${name}`, svg: read(key, name) })),
)
process.stdout.write(figureInksCss(darkInkFigures(figures)))
