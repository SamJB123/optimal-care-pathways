/**
 * /d/{documentId}/draft.docx — the document's draft as a Word file, every section but its
 * quick reference guide (server/draft-docx.ts; the guide is draft-guide.docx).
 */

import { createFileRoute } from '@tanstack/solid-router'
import { serveDraftDocx } from '#/server/draft-docx.ts'

export const Route = createFileRoute('/d/$documentId/draft.docx')({
	server: {
		handlers: {
			GET: ({ request, params }) => serveDraftDocx(request, params.documentId, 'document'),
		},
	},
})
