/**
 * The section map between two revisions of a template (T-3; decisions 12, 174, 175). When a
 * new revision arrives (the post-CAPS one is next), each of its sections either continues a
 * section of the revision before — keeping that section's stable key, so every pathway's
 * section, every cross-reference and every API caller's key follows it — or is new; each
 * section of the revision before either continues or is removed. The map is proposed from
 * Word's metadata (a heading's Word paragraph id, which a revised Word file keeps), reviewed,
 * corrected where Word's ids say nothing (a heading retyped, a section split), and committed
 * with a why per row (src/template/revisions/<kind>-<from>-to-<to>.ts). The migration that
 * moves the core documents (T-4) refuses to run while any section is unmapped.
 */

export interface MapSection {
	address: string
	title: string | null
	/** The heading's Word paragraph id (`sections.source`). */
	source: string | null
}

export interface SectionMapRow {
	/** The new revision's section, by its address there. */
	to: string
	/** The earlier revision's section it continues, by its stable key; null: new. */
	key: string | null
	/** How: its heading's Word id is the earlier section's ('word-id'), a reviewer decided
	 *  ('decided'), or nothing earlier is it ('new'). */
	how: 'word-id' | 'decided' | 'new'
	/** Why, in words a reviewer reads. */
	why: string
}

export interface SectionMap {
	kind: string
	from: string
	to: string
	rows: readonly SectionMapRow[]
	/** The earlier revision's sections that no section continues, each with why. */
	removed: readonly { key: string; address: string; why: string }[]
}

/** The map Word's ids give, for a reviewer to correct and commit. */
export function proposeSectionMap(input: {
	kind: string
	from: { templateId: string; sections: readonly (MapSection & { key: string })[] }
	to: { templateId: string; sections: readonly MapSection[] }
}): SectionMap {
	const bySource = new Map(
		input.from.sections.flatMap((s) => (s.source ? [[s.source, s] as const] : [])),
	)
	const used = new Set<string>()
	const rows: SectionMapRow[] = input.to.sections.map((s) => {
		const earlier = s.source ? bySource.get(s.source) : undefined
		if (earlier && !used.has(earlier.key)) {
			used.add(earlier.key)
			const moved = earlier.address !== s.address
			const retitled = (earlier.title ?? '') !== (s.title ?? '')
			return {
				to: s.address,
				key: earlier.key,
				how: 'word-id',
				why: `Its heading is Word paragraph ${s.source}, as ${earlier.address} was${
					moved ? `; now ${s.address}` : ''
				}${retitled ? `; retitled from “${earlier.title ?? ''}”` : ''}.`,
			}
		}
		return {
			to: s.address,
			key: null,
			how: 'new',
			why: 'No heading of the earlier revision has its Word paragraph id.',
		}
	})
	const removed = input.from.sections
		.filter((s) => !used.has(s.key))
		.map((s) => ({
			key: s.key,
			address: s.address,
			why: 'No heading of this revision has its Word paragraph id.',
		}))
	return { kind: input.kind, from: input.from.templateId, to: input.to.templateId, rows, removed }
}

/**
 * What stops a map from being applied: a section of the new revision with no row, a row for
 * no section, a key continued twice or both continued and removed, an earlier section
 * neither continued nor removed, or a row without its why. Empty: the map is whole.
 */
export function sectionMapProblems(
	map: SectionMap,
	revisions: {
		from: readonly { key: string; address: string }[]
		to: readonly { address: string }[]
	},
): string[] {
	const problems: string[] = []
	const rowOf = new Map<string, SectionMapRow>()
	for (const row of map.rows) {
		if (rowOf.has(row.to)) problems.push(`${row.to} is mapped twice.`)
		rowOf.set(row.to, row)
		if (row.why.trim() === '') problems.push(`${row.to} has no why.`)
	}
	for (const s of revisions.to)
		if (!rowOf.has(s.address)) problems.push(`${s.address} of ${map.to} is not mapped.`)
	const addresses = new Set(revisions.to.map((s) => s.address))
	for (const row of map.rows)
		if (!addresses.has(row.to)) problems.push(`${row.to} is not a section of ${map.to}.`)
	const continued = new Map<string, number>()
	for (const row of map.rows) if (row.key) continued.set(row.key, (continued.get(row.key) ?? 0) + 1)
	for (const [key, n] of continued) if (n > 1) problems.push(`${key} is continued ${n} times.`)
	const removed = new Set(map.removed.map((r) => r.key))
	for (const r of map.removed) {
		if (continued.has(r.key))
			problems.push(`${r.address} (${r.key}) is both continued and removed.`)
		if (r.why.trim() === '') problems.push(`${r.address} (${r.key}) is removed without a why.`)
	}
	for (const s of revisions.from)
		if (!continued.has(s.key) && !removed.has(s.key))
			problems.push(`${s.address} of ${map.from} is neither continued nor removed.`)
	return problems
}

/** The key a new revision's section carries: the earlier section's it continues, else one
 *  of its own for this revision (`mint`). */
export function keyFromMap(
	map: SectionMap | null | undefined,
	address: string,
	mint: () => string,
): string {
	const row = map?.rows.find((r) => r.to === address)
	return row?.key ?? mint()
}
