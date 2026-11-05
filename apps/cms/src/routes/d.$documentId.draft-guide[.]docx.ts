/**
 * /d/{documentId}/draft-guide.docx — the document's quick reference guide (its QRG part) as a
 * Word file of its own, written onto the guide's own template (server/draft-docx.ts, Q-1).
 */

import { createFileRoute } from '@tanstack/solid-router'
import { serveDraftDocx } from '#/server/draft-docx.ts'

export const Route = createFileRoute('/d/$documentId/draft-guide.docx')({
	server: {
		handlers: {
			GET: ({ request, params }) => serveDraftDocx(request, params.documentId, 'guide'),
		},
	},
})
