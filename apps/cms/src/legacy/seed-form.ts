/**
 * A pathway section as the seed writes it (scripts/seed-legacy.ts), and so as the round trip
 * reads it (export/round-trip.ts): its body in the schema's normal form (every attribute's
 * default written), as the editor holds it, so a section's first open in its room changes
 * nothing; a shared section's placed blocks in the same form, each on its own (an added
 * table row cannot stand in a body). Pure.
 */

import type { Layers } from '#/content/layers.ts'
import { type JsonNode, normalBody, normalNode } from '#/content/schema.ts'

export function seedForm<S extends { bodyJson?: JsonNode | null; layersJson?: Layers | null }>(
	s: S,
): S {
	const layers = s.layersJson
	return {
		...s,
		bodyJson: s.bodyJson ? normalBody(s.bodyJson) : null,
		layersJson: layers
			? {
					...layers,
					copies: layers.copies.map((c) => ({ ...c, node: normalNode(c.node) })),
					inserts: layers.inserts.map((i) => ({ ...i, nodes: i.nodes.map(normalNode) })),
				}
			: null,
	}
}
