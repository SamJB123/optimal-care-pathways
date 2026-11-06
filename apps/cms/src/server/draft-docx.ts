/**
 * A document's draft as a Word file, for any member of the document (viewer and up): the
 * draft routes (routes/d.$documentId.draft[.]docx.ts, d.$documentId.draft-guide[.]docx.ts).
 * It holds what publishing now would freeze: the room is folded first so the latest typing
 * is in, then each live section's publishable body in outline order (export/docx.ts writes
 * the file). Nothing is written: the edition number is the open draft's, or the one it would
 * open as.
 *
 * Two files, as Cancer Australia keeps them (Q-1, decision 187): the document, every section
 * but its QRG part, written onto its template (decision 173: its template's Word file, or its
 * kind's when the document's template is not one of the current issue's, a pathway migrated
 * from a legacy edition), built into the worker and never served (decision 180,
 * export/template-files.ts); a pathway drafted in Word onto that Word file
 * (`documents.word_file`, in the FILES bucket), the template behind it, each block written as
 * its own paragraph was (181). And its quick reference guide, the QRG part, written onto the
 * guide's own Word file, whose Word ids are its own. Images are read where the page reads
 * them: an uploaded one (/files/…) from the FILES bucket, the template's own figures from the
 * site's static files (the ASSETS binding).
 */

import { desc, eq } from 'drizzle-orm'
import { principleAddresses } from '#/api/principle-addresses.ts'
import { referencesFor } from '#/api/published.ts'
import { type Db, schema } from '#/db/index.ts'
import { draftDocx } from '#/export/docx.ts'
import { draftExport, type ExportFile } from '#/export/draft-export.ts'
import { openTemplate, withFallback } from '#/export/template-base.ts'
import { templateFile } from '#/export/template-files.ts'
import { citationView } from '#/server/citation-style.ts'
import {
	documentOf,
	foldRoom,
	LifecycleRefusal,
	resolveSections,
	roleOn,
} from '#/server/lifecycle.ts'
import { lifecycleOf } from '#/server/lifecycle-env.ts'
import { mediaUrl, TEMPLATES } from '#/template/templates.ts'

const FILES_PREFIX = '/files/'

const plain = (status: number, text: string) =>
	new Response(text, {
		status,
		headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
	})

export async function serveDraftDocx(
	request: Request,
	documentId: string,
	file: ExportFile,
): Promise<Response> {
	// biome-ignore lint/correctness/noUnresolvedImports: provided by the Workers runtime
	const { env } = await import('cloudflare:workers')
	const cookie = request.headers.get('cookie') ?? ''
	const userId = cookie ? ((await env.AUTH.verifySession(cookie)).user?.id ?? null) : null
	if (!userId) return plain(403, 'Sign in to download the draft.')
	const lc = await lifecycleOf()
	let document: typeof schema.documents.$inferSelect
	try {
		document = await documentOf(lc, documentId)
	} catch (error) {
		if (error instanceof LifecycleRefusal) return plain(404, 'Document not found.')
		throw error
	}
	if (!(await roleOn(lc, userId, document)))
		return plain(403, 'You are not a member of this document.')

	// The template the file is written onto: the document's, else its kind's.
	const template =
		TEMPLATES.find((t) => t.templateId === document.templateId) ??
		TEMPLATES.find((t) => t.kind === document.audience)
	if (!template) return plain(500, `No template for a ${document.audience} document.`)
	if (file === 'guide' && !template.guide)
		return plain(404, `A ${document.audience} document has no quick reference guide.`)

	await foldRoom(lc, document.id)
	// What publish freezes: the publishable bodies of the live sections, numbered (headings'
	// own citations first) and snapshotted over those alone (export/draft-export.ts).
	const { sections, derived, cited } = draftExport(
		await resolveSections(lc, document.id),
		document.kind,
		file,
	)
	// The file prints the document's citation style (V-8), as the page and the edition do, and
	// its links to a Principle go where the Principles have it now (P-5).
	Object.assign(
		derived,
		await citationView(lc.d, document.templateId, Object.keys(derived.referenceNumbers)),
		{ principles: await principleAddresses(lc.d) },
	)
	const [references, editionNo, user] = await Promise.all([
		referencesFor(lc.d, cited),
		draftEdition(lc.d, document.id),
		lc.auth.getUserById(userId),
	])

	const origin = new URL(request.url).origin
	const loadImage = async (src: string): Promise<Uint8Array | null> => {
		const url = new URL(src, origin)
		if (url.origin !== origin) return null
		if (url.pathname.startsWith(FILES_PREFIX)) {
			const object = await env.FILES.get(
				decodeURIComponent(url.pathname.slice(FILES_PREFIX.length)),
			)
			return object ? new Uint8Array(await object.arrayBuffer()) : null
		}
		// The template's figures are the site's own static files: read through the assets
		// binding, never a request back to this hostname.
		const response = await env.ASSETS.fetch(new Request(url))
		return response.ok ? new Uint8Array(await response.arrayBuffer()) : null
	}

	// The document onto its template; a pathway drafted in Word onto that Word file, the
	// template behind it (decisions 181, 187). The guide onto the guide's own Word file, and a
	// guide redrafted in Word onto that file, the guide template behind it (Q-3).
	const key = file === 'guide' && template.guide ? template.guide.key : template.key
	const templateBase = await openTemplate(templateFile(key))
	const ownKey = file === 'guide' ? document.guideWordFile : document.wordFile
	const ownFile = ownKey ? await env.FILES.get(ownKey) : null
	if (ownKey && !ownFile)
		return plain(
			500,
			`The Word file ${document.title}${file === 'guide' ? '’s guide' : ''} was drafted in is not in the store.`,
		)
	const base = ownFile
		? withFallback(await openTemplate(new Uint8Array(await ownFile.arrayBuffer())), templateBase)
		: templateBase

	const bytes = await draftDocx({
		title: document.title,
		editionNo,
		exportedAt: Date.now(),
		exportedBy: user?.name || user?.email || 'a member',
		origin: lc.origin,
		sections,
		derived,
		references,
		loadImage,
		template: base,
		templateFigures: mediaUrl(key, ''),
	})
	const name = file === 'guide' ? 'quick-reference-guide-draft' : 'draft'
	return new Response(bytes, {
		headers: {
			'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
			'content-disposition': `attachment; filename="${document.slug}-${name}-edition-${editionNo}.docx"`,
			'cache-control': 'private, no-store',
		},
	})
}

/** The draft's version number: the open draft's, else the next after the latest. */
async function draftEdition(d: Db, documentId: string): Promise<number> {
	const latest = (
		await d
			.select({ versionNo: schema.versions.versionNo, status: schema.versions.status })
			.from(schema.versions)
			.where(eq(schema.versions.documentId, documentId))
			.orderBy(desc(schema.versions.versionNo))
			.limit(1)
	)[0]
	if (!latest) return 1
	return latest.status === 'draft' ? latest.versionNo : latest.versionNo + 1
}
