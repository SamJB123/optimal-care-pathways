/**
 * The templates' Word files, built into the worker (decision 180): the export writes onto
 * Cancer Australia's .docx, which is confidential and is never served from any path.
 *
 * Each file is imported with Vite's `?url&inline`, which turns any file into a base64
 * `data:` URL inside the module that imports it, in the worker build (the Cloudflare
 * plugin's bundle) as in the tests: the bytes travel in the worker's own code, not in its
 * static assets. A new template issue changes these imports in the deploy that reseeds it.
 */

import cancer from '../../template/2026-10/source/cancer-template.docx?url&inline'
import population from '../../template/2026-10/source/population-template.docx?url&inline'
import principles from '../../template/2026-10/source/principles.docx?url&inline'
import cancerGuide from '../../template/2026-10/source/qrg-cancer-template.docx?url&inline'
import populationGuide from '../../template/2026-10/source/qrg-population-template.docx?url&inline'

/** Each template's Word file as its `data:` URL, by template key (templates.ts), its quick
 *  reference guide's too: the QRG part is written with the guide's own paragraphs (Q-1). */
const FILES: Readonly<Record<string, string>> = {
	'cancer-template': cancer,
	'population-template': population,
	principles,
	'qrg-cancer-template': cancerGuide,
	'qrg-population-template': populationGuide,
}

/** A template's Word file's bytes, by its key. */
export function templateFile(key: string): Uint8Array {
	const url = FILES[key]
	if (!url) throw new Error(`no Word file is built in for the template '${key}'`)
	const base64 = url.slice(url.indexOf(',') + 1)
	const binary = atob(base64)
	const bytes = new Uint8Array(binary.length)
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
	return bytes
}
