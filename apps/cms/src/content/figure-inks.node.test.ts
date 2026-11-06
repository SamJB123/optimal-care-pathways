/**
 * The template figures night lifts (content/figure-inks.ts): an SVG's colours read as it
 * renders (its <style> class over the fill attribute, a group's fill passed down, black when
 * none is set), dark ink only when every colour is dark; and figure-inks.css lists exactly
 * the figures on disk drawn so.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { darkInkFigures, drawnInDarkInk, figureInksCss, svgInks } from './figure-inks.ts'

const svg = (body: string, style = '') =>
	`<svg viewBox="0 0 96 96" xmlns="http://www.w3.org/2000/svg">${style ? `<style>${style}</style>` : ''}${body}</svg>`

describe('an SVG’s inks', () => {
	it('reads a class’s fill over the attribute, as the icon renders', () => {
		// Word's icons: the attribute says one blue, the class's rule paints the navy.
		const icon = svg(
			'<path d="M0 0" class="MsftOfcResponsive_Fill_0f1e64" fill="#3172C4"/>',
			'.MsftOfcResponsive_Fill_0f1e64 { fill:#0F1E64; }',
		)
		expect(svgInks(icon)).toEqual(['#0f1e64'])
		expect(drawnInDarkInk(icon)).toBe(true)
	})

	it('paints black where nothing is set, and a group’s fill passes down', () => {
		expect(svgInks(svg('<circle cx="1" cy="1" r="1"/>'))).toEqual(['#000000'])
		expect(
			svgInks(svg('<g fill="#7030A0"><path d="M0 0"/></g><path d="M1 1" fill="none"/>')),
		).toEqual(['#7030a0'])
	})

	it('leaves a light or mixed icon, and a picture, as drawn', () => {
		const white = svg('<path d="M0 0" class="Bg" fill="#FFFFFF"/>', '.Bg { fill:#FFFFFF; }')
		expect(drawnInDarkInk(white)).toBe(false)
		expect(
			drawnInDarkInk(svg('<path d="M0 0" fill="#0F1E64"/><path d="M1 1" fill="#FFFFFF"/>')),
		).toBe(false)
		expect(svgInks(svg('<image href="data:image/png;base64,AAAA"/>'))).toBeNull()
		expect(drawnInDarkInk(svg('<image href="data:image/png;base64,AAAA"/>'))).toBe(false)
	})
})

describe('figure-inks.css', () => {
	it('lists exactly the template figures drawn in a dark ink only', () => {
		const root = join(import.meta.dirname, '..', '..', 'public', 'template-figures')
		const figures = readdirSync(root).flatMap((key) =>
			readdirSync(join(root, key))
				.filter((name) => name.endsWith('.svg'))
				.map((name) => ({
					src: `/template-figures/${key}/${name}`,
					svg: readFileSync(join(root, key, name), 'utf8'),
				})),
		)
		const dark = darkInkFigures(figures)
		// The Office icons in navy, grey and purple; never the white ones made for a panel.
		expect(dark).toContain('/template-figures/cancer-template/image4.svg')
		expect(dark).not.toContain('/template-figures/cancer-template/image38.svg')
		const css = readFileSync(join(import.meta.dirname, 'figure-inks.css'), 'utf8')
		// Out of step: pnpm exec tsx scripts/figure-inks.ts > src/content/figure-inks.css
		expect(css).toBe(figureInksCss(dark))
	})
})
