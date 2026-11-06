/**
 * The central migration rules as the central team keeps them (U-4, decision 194), on /admin:
 * each rule with who decided, when, why and where it is recorded, and what it has left out
 * of the updates started so far; a rule added, or retired (and restored). Every migration
 * after applies the rules standing then (start.ts reads them); a retired rule applies to none
 * after. An update already started keeps what its migration did: its passages are the team's.
 */

import { asc, eq, isNotNull } from 'drizzle-orm'
import { schema } from '#/db/index.ts'
import { documentName } from '#/lib/labels.ts'
import { OCP_NAMESPACE, ROLE_LADDER, type Role } from '#/lib/roles.ts'
import { type Lifecycle, refuse } from '#/server/lifecycle.ts'

export interface RuleRow {
	id: string
	heading: string
	opens: string | null
	sentences: string[] | null
	why: string
	decidedBy: string
	decidedOn: string | null
	recordedIn: string | null
	createdAt: number | null
	retiredAt: number | null
	/** What it has left out so far, in the updates started: passages, by pathway. */
	leftOut: { name: string; passages: number }[]
}

/** The caller's role in the central organisation, or null. */
async function centralRole(lc: Lifecycle, userId: string): Promise<Role | null> {
	const central = await lc.centralOrgId()
	if (!central) return null
	const membership = await lc.auth.getOrgMembershipById(userId, central, OCP_NAMESPACE)
	return ROLE_LADDER.find((r) => r === membership?.role) ?? null
}

const atLeast = (role: Role | null, floor: Role) =>
	role !== null && ROLE_LADDER.indexOf(role) >= ROLE_LADDER.indexOf(floor)

export async function centralRules(
	lc: Lifecycle,
	userId: string,
): Promise<{ rules: RuleRow[]; may: boolean }> {
	const role = await centralRole(lc, userId)
	if (role === null) refuse('Only the central team keeps the migration rules.')
	const rules = await lc.d
		.select()
		.from(schema.migrationRules)
		.orderBy(asc(schema.migrationRules.heading))
	const applied = await lc.d
		.select({
			ruleId: schema.migrationPassages.ruleId,
			kind: schema.documents.kind,
			audience: schema.documents.audience,
			subject: schema.documents.subject,
			slug: schema.documents.slug,
		})
		.from(schema.migrationPassages)
		.innerJoin(schema.documents, eq(schema.documents.id, schema.migrationPassages.documentId))
		.where(isNotNull(schema.migrationPassages.ruleId))
	const leftOut = new Map<string, Map<string, number>>()
	for (const a of applied) {
		if (!a.ruleId) continue
		const byName = leftOut.get(a.ruleId) ?? new Map<string, number>()
		const name = documentName(a)
		byName.set(name, (byName.get(name) ?? 0) + 1)
		leftOut.set(a.ruleId, byName)
	}
	return {
		may: atLeast(role, 'member'),
		rules: rules.map((r) => ({
			id: r.id,
			heading: r.heading,
			opens: r.opens,
			sentences: r.sentences ?? null,
			why: r.why,
			decidedBy: r.decidedBy,
			decidedOn: r.decidedOn,
			recordedIn: r.recordedIn,
			createdAt: r.createdAt?.getTime() ?? null,
			retiredAt: r.retiredAt?.getTime() ?? null,
			leftOut: [...(leftOut.get(r.id) ?? new Map())]
				.map(([name, passages]) => ({ name, passages }))
				.sort((a, b) => a.name.localeCompare(b.name)),
		})),
	}
}

export interface RuleInput {
	heading: string
	opens: string | null
	sentences: string[] | null
	why: string
	decidedBy: string
	decidedOn: string | null
	recordedIn: string | null
	userId: string
}

/** A rule recorded once for every later migration (decision 194). */
export async function addRule(lc: Lifecycle, input: RuleInput): Promise<{ id: string }> {
	if (!atLeast(await centralRole(lc, input.userId), 'member'))
		refuse('Only a drafter or above in the central team may record a migration rule.')
	const heading = input.heading.replace(/\s+/g, ' ').trim()
	if (!heading) refuse('Name the heading the editions print the passage under.')
	// The editions number their headings differently; a rule names the heading's words.
	if (/^\d/.test(heading))
		refuse('Write the heading as the editions print it, without its number ("Initial referral").')
	const opens = input.opens?.replace(/\s+/g, ' ').trim() || null
	const sentences = (input.sentences ?? [])
		.map((s) => s.replace(/\s+/g, ' ').trim())
		.filter(Boolean)
	if ((opens ? 1 : 0) + (sentences.length > 0 ? 1 : 0) !== 1)
		refuse(
			'Say what it leaves out: the whole passage, by its opening words, or its sentences, each as printed.',
		)
	const why = input.why.trim()
	const decidedBy = input.decidedBy.trim()
	if (!why) refuse('Say why: the decision, as it was taken.')
	if (!decidedBy) refuse('Say who decided it.')
	const id = `rule-${crypto.randomUUID()}`
	await lc.d.insert(schema.migrationRules).values({
		id,
		heading,
		opens,
		sentences: sentences.length > 0 ? sentences : null,
		why,
		decidedBy,
		decidedOn: input.decidedOn?.trim() || null,
		recordedIn: input.recordedIn?.trim() || null,
		createdBy: input.userId,
	})
	return { id }
}

/** A rule retired (no migration after applies it), or restored. */
export async function retireRule(
	lc: Lifecycle,
	input: { ruleId: string; retired: boolean; userId: string },
): Promise<void> {
	if (!atLeast(await centralRole(lc, input.userId), 'member'))
		refuse('Only a drafter or above in the central team may retire a migration rule.')
	const updated = await lc.d
		.update(schema.migrationRules)
		.set({ retiredAt: input.retired ? new Date() : null })
		.where(eq(schema.migrationRules.id, input.ruleId))
		.returning({ id: schema.migrationRules.id })
	if (updated.length === 0) refuse('That rule is not recorded.')
}
