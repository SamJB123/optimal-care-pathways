/**
 * The template authors' "<hyperlink to be added>" notes, resolved in the seed. Each note
 * marks a link the authors meant; the words just before it say where to. A note becomes a
 * mark on those words and the note's text goes:
 *
 *   a Principle ("Supportive care (Principle)", "Equity <Link to Principle>")
 *       → a link to that Principle's section of the Principles document
 *         (`/p/principles#supportive-care`) carrying the section's stable key, which the
 *         link follows wherever the Principles put it (P-5), or a cross-reference inside the
 *         Principles document itself;
 *   a topic in a Principle in a population pathway's own words ("Elder abuse – in Equity
 *   (Principle)")
 *       → the pathway's own considerations for that Principle, at the block that is the
 *         topic, where the pathway has written them (P-5); else the Principle's section;
 *   the Principles document, a named pathway ("Optimal care pathway for older people with
 *   cancer") → a link to its published page (`/p/{slug}`);
 *   a step or a numbered section of a pathway ("Step 4 Treatment (Pathway step)",
 *   "(Pathway step 1)", "4.3 Treatment overview (Pathway step)", "section 6.5", "See
 *   Step 2 for details")
 *       → a `sectionRef` in place of the printed number (and title): it carries the
 *         section's stable key and prints the number and title as the section stands,
 *         so a renumbering moves every reference with it (decision 174). A core section
 *         is read by every pathway that shares it, and each pathway's section carries the
 *         same key, so the reference resolves in whichever document shows it. Where the
 *         printed number names another section than the printed title, and the title
 *         names exactly one, the title wins and the occurrence records the correction.
 *
 * Anything else stays exactly as printed, and the occurrence says why. A See also entry
 * whose only address was the note (the mapper leaves its url empty) takes the address its
 * title names by the same rules. Pure over the JSON; the seed and the resolution list
 * (scripts/hyperlink-resolutions.ts) run the same code.
 */

import type { JsonMark, JsonNode, SectionRefForm } from '#/content/schema.ts'
import type { TemplateKind } from '#/db/schema.ts'
import { libraryHref, publishedHref, publishedSectionHref } from '#/lib/hrefs.ts'
import { PRINCIPLE_PANELS } from '../principle-panels.ts'
import type { SeedResult } from '../rows.ts'
import { templateByKey } from '../templates.ts'

/** The note as the templates print it, however Word spaced its brackets. */
const NOTE = /<\s*hyperlink to be added\s*>/gi

export const hasHyperlinkNote = (text: string): boolean =>
	/<\s*hyperlink to be added\s*>/i.test(text)

/** The eight Principles, by the headings the Principles document gives them. */
export const PRINCIPLES = [
	'Equity',
	'Person-centred care',
	'Safe and quality care',
	'Multidisciplinary care',
	'Supportive care',
	'Navigation and care coordination',
	'Communication',
	'Research and clinical trials',
] as const

export interface TargetSection {
	address: string
	title: string | null
	/** The section's stable key (`sections.key`), which a cross-reference carries. */
	key?: string | null
	/** The section's textblocks, by id, with their words and whether they are its drafters'
	 *  own (not the template's paragraph as the template has it): what a link to a topic in
	 *  the section lands on (P-5). */
	blocks?: readonly { id: string; words: string; own: boolean }[]
}

/** What a note can point at beyond the document it sits in. */
export interface HyperlinkTargets {
	/** The Principles document: its slug (read at `/p/{slug}`) and its sections. */
	principles: { slug: string; sections: readonly TargetSection[] }
	/** The pathways, by the subject their title names. */
	pathways: readonly { slug: string; subject: string }[]
	/** Where a link into "the reader's pathway" goes when the page is read alone: the
	 *  cancer template (decision 178). */
	readingDefault: { slug: string }
}

/** The document a note sits in: a step's cross-reference must find its step here. */
export interface ShowingDocument {
	kind: TemplateKind
	sections: readonly TargetSection[]
}

export type HyperlinkTarget =
	/** `key`: a section of the Principles by its stable key (P-5), which the link follows. */
	| { kind: 'link'; href: string; name: string; key?: string | null }
	| {
			kind: 'section'
			address: string
			name: string
			key?: string | null
			/** A block of the section the link lands on (P-5). */
			block?: string | null
			/** Set where the printed number named another section than the printed title,
			 *  and the title won: what was printed, and why the title's section. */
			corrected?: string
	  }
	/** A section of the reader's own pathway, from a document every pathway shares
	 *  (decision 178); `href` is where it goes read alone. */
	| { kind: 'pathway'; address: string; href: string; name: string }
	/** An entry's address that each pathway supplies with the words it fills in. */
	| { kind: 'slot'; name: string }

export type HyperlinkRule =
	| 'principle'
	| 'own'
	| 'document'
	| 'pathway'
	| 'step'
	| 'section'
	| 'decided'
	| 'library'
	| 'reading'
	| 'slot'

export type HyperlinkResolution =
	| { outcome: 'resolved'; rule: HyperlinkRule; words: string; target: HyperlinkTarget }
	| { outcome: 'left'; reason: string }

/** One note as the resolution list shows it: the sentence around it and what became of it. */
export interface HyperlinkOccurrence {
	text: string
	resolution: HyperlinkResolution
}

interface Context {
	doc: ShowingDocument
	targets: HyperlinkTargets
	/** The words are a pathway's drafters' own, not the template's. */
	typed: boolean
}

type Groups = Record<string, string | undefined>

interface Rule {
	rule: HyperlinkRule
	/** The documents the rule applies in; every document when absent. */
	kinds?: readonly TemplateKind[]
	/** Matched against the words before the note (since the block began or the note
	 *  before); the `words` group is the span the link goes on. Needs the `d` flag. */
	pattern: RegExp
	/** Spans of the words before the note that go with the note (the brackets of
	 *  "<Cancer-specific OCPs>"). */
	strip?: (match: RegExpExecArray) => [number, number][]
	/** Null: the words are not this rule's after all, and the rules after it are tried. */
	target: (groups: Groups, context: Context) => HyperlinkTarget | { reason: string } | null
	/** A cross-reference by number: the span of the words that a `sectionRef` replaces,
	 *  printing the target's number (and title) as they stand, and which it prints. The
	 *  rest of the words stay as printed ("(Pathway step)"). */
	ref?: (match: RegExpExecArray) => { span: [number, number]; form: SectionRefForm } | null
}

/** "for details", "for further detail": what follows a bare number, not a title. */
const FOR_DETAILS = /^\s*for\s+(?:further\s+)?details?\b\s*$/i

/** A section rule's span: the number and the printed title when there is one ("6.9
 *  Advance Care Planning"), else the number alone ("section 6.5"). */
const numberedRef = (m: RegExpExecArray) => {
	const number = m.indices?.groups?.number
	const title = m.indices?.groups?.title
	if (!number) return null
	const printed = m.groups?.title ?? ''
	return /\S/.test(printed) && !FOR_DETAILS.test(printed) && title
		? { span: [number[0], title[1]] as [number, number], form: 'label' as const }
		: { span: number, form: 'number' as const }
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const NAMES = PRINCIPLES.map(escapeRegExp).join('|')

/** A title's words, for comparing a printed title with a section's: lower case, hyphens
 *  and punctuation as spaces ("End-of-life" = "End of life"). */
const wordsOf = (value: string): string[] =>
	value
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, ' ')
		.split(' ')
		.filter(Boolean)

function principleTarget(
	name: string | undefined,
	{ doc, targets }: Context,
): HyperlinkTarget | { reason: string } {
	const wanted = (name ?? '').trim().toLowerCase()
	const canonical = PRINCIPLES.find((p) => p.toLowerCase() === wanted)
	// A Principle is a top-level section of the Principles document.
	const section = targets.principles.sections.find(
		(s) => !s.address.includes('/') && s.title?.toLowerCase() === wanted,
	)
	if (!canonical || !section)
		return { reason: `The Principles document has no section “${name ?? ''}”.` }
	if (doc.kind === 'principles')
		return {
			kind: 'section',
			address: section.address,
			name: `${canonical} (Principle)`,
			key: section.key ?? null,
		}
	return {
		kind: 'link',
		href: `${publishedHref(targets.principles.slug)}#${section.address}`,
		name: `${canonical} (Principle)`,
		key: section.key ?? null,
	}
}

/** A title's or a block's words as compared: lower case, any dash as a hyphen, spaces as one. */
const comparable = (value: string): string =>
	value.toLowerCase().replace(/[‐-―]/g, '-').replace(/\s+/g, ' ').trim()

/**
 * A topic "in" a Principle, in a population pathway's own words ("Elder abuse – in Equity
 * (Principle)"): the pathway's own considerations for that principle (P-4's section, by the
 * population template's key) where the pathway's own words there treat the topic, at the
 * block whose words are the topic's when there is one. The older-people redraft's topics
 * (elder abuse, ageism, geriatric domains, the 4Ms) are its own considerations', which the
 * Principles never treat. A topic its own section does not treat ("Safety netting: in Safe
 * and quality care", as the template words it) is the Principle's (null: the rules after
 * this are tried).
 */
function ownPrincipleTarget(
	topic: string | undefined,
	name: string | undefined,
	{ doc, typed }: Context,
): HyperlinkTarget | null {
	if (!typed || doc.kind !== 'population') return null
	const wanted = (name ?? '').trim().toLowerCase()
	const panel = PRINCIPLE_PANELS.find((p) => p.principle.toLowerCase() === wanted)
	const section = panel ? doc.sections.find((s) => s.key === panel.population) : undefined
	const subject = comparable(topic ?? '')
	const own = (section?.blocks ?? []).filter((b) => b.own && b.words.trim() !== '')
	if (
		!panel ||
		!section ||
		subject === '' ||
		!own.some((b) => comparable(b.words).includes(subject))
	)
		return null
	const block = own.find((b) => comparable(b.words) === subject)
	return {
		kind: 'section',
		address: section.address,
		name: `${block ? `${(topic ?? '').trim()} in ` : ''}this pathway’s ${panel.principle} considerations`,
		key: section.key ?? null,
		block: block?.id ?? null,
	}
}

function pathwayTarget(
	subject: string | undefined,
	{ targets }: Context,
): HyperlinkTarget | { reason: string } {
	const wanted = (subject ?? '').trim().toLowerCase()
	const found = targets.pathways.find(
		(p) =>
			p.subject.toLowerCase() === wanted || `people with ${p.subject.toLowerCase()}` === wanted,
	)
	if (!found) return { reason: `No pathway has the subject “${subject ?? ''}”.` }
	return {
		kind: 'link',
		href: publishedHref(found.slug),
		name: `Optimal care pathway for ${found.subject}`,
	}
}

/**
 * A section of the showing document by address, when the title printed with it (if any)
 * is the section's: every printed word is in the section's title.
 *
 * Where the number and the title disagree, the number is the drafts' slip when the title
 * is, word for word, the title of exactly one section of the same kind: a numbering that
 * moved under a reference written before it ("6.9 Advance Care Planning" once Key
 * definitions became 6.1, "Step 6: End-of-life care"). The title wins, and the target
 * says what was printed. Anything less certain is left as printed.
 */
function sectionTarget(
	address: string | undefined,
	printedWords: string | undefined,
	{ doc }: Context,
): HyperlinkTarget | { reason: string } {
	const step = !/\./.test(address ?? '')
	const labelOf = (a: string) => (step ? `Step ${a}` : `Section ${a}`)
	const label = labelOf(address ?? '')
	const printed = FOR_DETAILS.test(printedWords ?? '') ? '' : (printedWords ?? '')
	const words = wordsOf(printed)
	const section = doc.sections.find((s) => s.address === address)
	const fits = (s: TargetSection) => {
		const have = new Set(wordsOf(s.title ?? ''))
		return words.every((w) => have.has(w))
	}
	const target = (s: TargetSection, corrected?: string): HyperlinkTarget => ({
		kind: 'section',
		address: s.address,
		name: `${labelOf(s.address)}: ${s.title ?? ''}`,
		key: s.key ?? null,
		...(corrected ? { corrected } : {}),
	})
	if (section && fits(section)) return target(section)
	if (words.length > 0) {
		const sameKind = (a: string) => (step ? /^\d+$/.test(a) : /^\d+(?:\.\d+)+$/.test(a))
		const same = (s: TargetSection) => wordsOf(s.title ?? '').join(' ') === words.join(' ')
		const named = doc.sections.filter((s) => sameKind(s.address) && same(s))
		const [only] = named
		if (named.length === 1 && only)
			return target(
				only,
				`printed as ${label}${section ? `, which is “${section.title ?? ''}”` : ''}; “${only.title ?? ''}” is ${labelOf(only.address)}`,
			)
	}
	if (!section) return { reason: `This document has no ${label.toLowerCase()}.` }
	return {
		reason: `${label} of this document is “${section.title ?? ''}”; the words name something else.`,
	}
}

/**
 * Words that name a section, though not by its heading, decided one by one (decision 178;
 * each is also a template issue for Cancer Australia). `in` is the document the section
 * is in: the one the note sits in, or the Principles. A decided reference prints the
 * section's number and title as they stand.
 */
const DECIDED: readonly {
	kinds: readonly TemplateKind[]
	words: string
	in: 'self' | 'principles'
	address: string
	ref?: boolean
}[] = [
	{
		kinds: ['cancer', 'population'],
		words: 'Patient-reported outcome and experience measures (in Safe and quality care Principle)',
		in: 'principles',
		address: 'safe-and-quality-care/patient-reported-outcome-and-experience-measures',
	},
	{
		kinds: ['principles'],
		words: 'Patient-reported outcome measures (in Safe and Quality Care)',
		in: 'principles',
		address: 'safe-and-quality-care/patient-reported-outcome-and-experience-measures',
	},
	{
		kinds: ['cancer', 'population'],
		words: 'Supportive care following completion of active treatment',
		in: 'self',
		address: '5/supportive-care',
	},
	{
		kinds: ['cancer', 'population'],
		words: 'Section 5.3 Plans following completion of active treatment',
		in: 'self',
		address: '5.3',
		ref: true,
	},
	{
		kinds: ['cancer'],
		words: 'Step 6: Management of residual, recurrent or metastatic disease',
		in: 'self',
		address: '6',
		ref: true,
	},
	{
		kinds: ['cancer'],
		words: 'Considerations for health and wellbeing highlighted in Step 5',
		in: 'self',
		address: '5.2',
	},
	{ kinds: ['population'], words: 'Voluntary assisted dying', in: 'self', address: '7.3' },
]

function decidedTarget(
	decided: (typeof DECIDED)[number],
	{ doc, targets }: Context,
): HyperlinkTarget | { reason: string } {
	if (decided.in === 'principles') {
		const s = targets.principles.sections.find((x) => x.address === decided.address)
		if (!s) return { reason: `The Principles document has no section ${decided.address}.` }
		if (doc.kind === 'principles')
			return { kind: 'section', address: s.address, name: s.title ?? s.address }
		return {
			kind: 'link',
			href: publishedSectionHref(targets.principles.slug, s.address),
			name: `${s.title ?? s.address} (Principles for Optimal Cancer Care)`,
		}
	}
	const s = doc.sections.find((x) => x.address === decided.address)
	if (!s) return { reason: `This document has no section ${decided.address}.` }
	const label = /\./.test(s.address) ? s.address : `Step ${s.address}`
	return {
		kind: 'section',
		address: s.address,
		name: `${label}: ${s.title ?? ''}`,
		key: s.key ?? null,
	}
}

const DECIDED_RULES: readonly Rule[] = DECIDED.map(
	(d): Rule => ({
		rule: 'decided',
		kinds: d.kinds,
		pattern: new RegExp(`(?<words>${escapeRegExp(d.words)})\\.?\\s*$`, 'di'),
		target: (_, c) => decidedTarget(d, c),
		...(d.ref
			? {
					// A step's whole words print as it stands; a numbered section's number on.
					ref: (m: RegExpExecArray) => {
						const words = m.indices?.groups?.words
						if (!words) return null
						const digit = /\./.test(d.address) ? (m.groups?.words ?? '').search(/\d/) : 0
						return { span: [words[0] + Math.max(0, digit), words[1]], form: 'label' as const }
					},
				}
			: {}),
	}),
)

/** From the Principles, which every pathway shares: a section of the reader's own pathway
 *  (decision 178), decided by its words, and where it goes read alone. */
const READING: readonly { words: string; address: string }[] = [
	{ words: 'Advance care planning (Pathway step 6)', address: '6.8' },
]

const READING_RULES: readonly Rule[] = READING.map(
	(r): Rule => ({
		rule: 'reading',
		kinds: ['principles'],
		pattern: new RegExp(`^\\s*(?<words>${escapeRegExp(r.words)})\\s*$`, 'di'),
		target: (_, { targets }) => ({
			kind: 'pathway',
			address: r.address,
			href: publishedSectionHref(targets.readingDefault.slug, r.address),
			name: `${r.words}: section ${r.address} of the reader's pathway`,
		}),
	}),
)

/** The rules, first match wins. A rule that matches but finds no target leaves the note
 *  with its reason; later rules are not tried. */
const RULES: readonly Rule[] = [
	...DECIDED_RULES,
	...READING_RULES,
	{
		// A topic in a Principle, in a population pathway's own words: "Elder abuse – in Equity
		// (Principle)", "Age-inclusive language in Communication (Principle)". The pathway's own
		// considerations for it, where it has written them (P-5); else the Principle's.
		rule: 'own',
		kinds: ['population'],
		pattern: new RegExp(
			`^\\s*(?<words>(?<topic>[^()<>]+?)\\s*(?:[-‐-―]+|:)?\\s*\\bin\\s+(?<name>${NAMES})\\s*\\(Principle\\))\\s*$`,
			'id',
		),
		target: (g, c) => ownPrincipleTarget(g.topic, g.name, c),
	},
	{
		// "Equity <Link to Principle>": the pathway templates' list of the Principles, where
		// the authors' second note asks for the same link and goes with the first.
		rule: 'principle',
		pattern: new RegExp(`(?<words>\\b(?:${NAMES}))\\s*<\\s*Link to Principle\\s*>\\s*$`, 'id'),
		target: (g, c) => principleTarget(g.words, c),
	},
	{
		// A See also entry naming a Principle: "Supportive care (Principle)", "Safety
		// netting: in Safe and quality care (Principle)", "Person-centred care (Principle):
		// Informed consent". The whole entry is the link's words.
		rule: 'principle',
		pattern: new RegExp(
			`^\\s*(?<words>[^()<>]*?(?<name>${NAMES})\\s*\\(Principle\\)(?::[^()<>]*?)?)\\s*$`,
			'id',
		),
		target: (g, c) => principleTarget(g.name, c),
	},
	{
		// A Principle named in a sentence: "…are listed in the Supportive care principle".
		rule: 'principle',
		pattern: new RegExp(`(?<words>\\b(?<name>${NAMES}) principle)\\s*$`, 'id'),
		target: (g, c) => principleTarget(g.name, c),
	},
	{
		// The Principles document by its title: "…underpinned by the Principles for Optimal
		// Cancer Care". Its published page.
		rule: 'document',
		pattern: /(?<words>\bPrinciples for Optimal Cancer Care)\.?\s*$/d,
		target: (_, { targets }) => ({
			kind: 'link',
			href: publishedHref(targets.principles.slug),
			name: 'Principles for Optimal Cancer Care',
		}),
	},
	{
		// A pathway by its title: "Optimal care pathway for older people with cancer". Its
		// published page, found by the subject the catalogue gives it.
		rule: 'pathway',
		pattern: /^\s*(?<words>Optimal care pathway for (?<subject>[^<>]+?))\s*$/di,
		target: (g, c) => pathwayTarget(g.subject, c),
	},
	{
		// A step by its number and title: "Step 6: Managing recurrent, residual or
		// metastatic disease (Pathway step)". Step n of the showing document, when the title
		// printed is step n's; the step the title names when the number slipped ("Step 6:
		// End-of-life care" is Step 7). The number and title print as the step stands.
		rule: 'step',
		pattern: /^\s*(?<words>Step\s+(?<number>\d+):?\s*(?<title>[^()<>]*?)\s*\(Pathway step\))\s*$/di,
		target: (g, c) => sectionTarget(g.number, g.title, c),
		ref: (m) => {
			const words = m.indices?.groups?.words
			const number = m.indices?.groups?.number
			const title = m.indices?.groups?.title
			if (!words || !number) return null
			const end = title && /\S/.test(m.groups?.title ?? '') ? title[1] : number[1]
			return { span: [words[0], end], form: 'label' }
		},
	},
	{
		// A topic with its step's number: "Communication about genetic risk (Pathway step 1)".
		// Step n of the showing document; the number prints as the step stands.
		rule: 'step',
		pattern: /^\s*(?<words>[^()<>]+?\s*\(Pathway step (?<number>\d+)\))\s*$/di,
		target: (g, c) => sectionTarget(g.number, '', c),
		ref: (m) => {
			const number = m.indices?.groups?.number
			return number ? { span: number, form: 'number' } : null
		},
	},
	{
		// A step by its number alone: "See Step 2 for details", "See Step 6 for further
		// detail". The number prints as the step stands.
		rule: 'step',
		pattern: /(?<words>\bStep\s+(?<number>\d+))\s+for\s+(?:further\s+)?details?\.?\s*$/di,
		target: (g, c) => sectionTarget(g.number, '', c),
		ref: (m) => {
			const number = m.indices?.groups?.number
			return number ? { span: number, form: 'number' } : null
		},
	},
	{
		// A numbered section of a step: "3.2 Genetic or genomic testing (Pathway step)",
		// "see Section 1.1.3 Genetic testing inherited (germline) cancer risk", "listed in
		// section 6.5.", "See Section 4.2 for details". That section of the showing
		// document, when the title agrees, or the one the title names when the number
		// slipped; the number (and title) print as the section stands.
		rule: 'section',
		pattern:
			/(?<words>\b(?:section\s+)?(?<number>\d+(?:\.\d+)+)(?<title>[^<>]*?)(?:\s*\(Pathway step\))?)\.?\s*$/di,
		target: (g, c) => sectionTarget(g.number, g.title, c),
		ref: numberedRef,
	},
	{
		// Other OCPs as a kind (decision 178): "Population-based OCPs", "<Cancer-specific
		// OCPs>", "Population-based OCP(s) contain … expertise", "Cancer-specific OCP
		// consumer resources". The CMS's own library of published pathways of that kind;
		// a bracketed name loses its brackets with the note.
		rule: 'library',
		pattern:
			/(?<lt><\s*)?(?<words>\b(?<kind>Population-based|Cancer-specific) OCP(?:\(s\)|s)?(?: consumer resources)?)(?<gt>\s*>)?(?:\s+contain\b[^<>]*)?\s*$/di,
		target: (g) => {
			const kind = /^population/i.test(g.kind ?? '') ? 'population' : 'cancer'
			return {
				kind: 'link',
				href: libraryHref(kind),
				name: kind === 'population' ? 'Population-based OCPs' : 'Cancer-specific OCPs',
			}
		},
		strip: (m) =>
			[m.indices?.groups?.lt, m.indices?.groups?.gt].filter(
				(span): span is [number, number] => span !== undefined,
			),
	},
]

interface Matched {
	resolution: HyperlinkResolution
	/** The words' span within the text given, when resolved. */
	start: number
	end: number
	/** A cross-reference: the span a `sectionRef` replaces, and the atom. */
	ref?: { start: number; end: number; atom: JsonNode }
	/** Spans that go with the note. */
	strip?: [number, number][]
}

function match(before: string, context: Context): Matched {
	if (before.trim() === '')
		return {
			resolution: { outcome: 'left', reason: 'Nothing before the note to carry the link.' },
			start: 0,
			end: 0,
		}
	for (const rule of RULES) {
		if (rule.kinds && !rule.kinds.includes(context.doc.kind)) continue
		const m = rule.pattern.exec(before)
		const span = m?.indices?.groups?.words
		if (!m || !span) continue
		const target = rule.target(m.groups ?? {}, context)
		if (target === null) continue
		if ('reason' in target)
			return { resolution: { outcome: 'left', reason: target.reason }, start: 0, end: 0 }
		const [start, end] = span
		const ref = target.kind === 'section' ? rule.ref?.(m) : null
		const strip = rule.strip?.(m)
		return {
			resolution: { outcome: 'resolved', rule: rule.rule, words: before.slice(start, end), target },
			start,
			end,
			...(strip && strip.length > 0 ? { strip } : {}),
			...(ref && target.kind === 'section'
				? {
						ref: {
							start: ref.span[0],
							end: ref.span[1],
							atom: {
								type: 'sectionRef',
								attrs: { key: target.key ?? '', address: target.address, form: ref.form },
							},
						},
					}
				: {}),
		}
	}
	return {
		resolution: { outcome: 'left', reason: 'No rule names a target for these words.' },
		start: 0,
		end: 0,
	}
}

/** What the words before a note resolve to; `typed`: they are a pathway's drafters' own. */
export const resolveWords = (
	before: string,
	doc: ShowingDocument,
	targets: HyperlinkTargets,
	typed = false,
): HyperlinkResolution => match(before, { doc, targets, typed }).resolution

/** The mark a target puts on the words: typed by key where it has one (P-5). */
const markOf = (target: HyperlinkTarget): JsonMark =>
	target.kind === 'link'
		? { type: 'link', attrs: { href: target.href, ...(target.key ? { key: target.key } : {}) } }
		: target.kind === 'pathway'
			? { type: 'pathwayLink', attrs: { address: target.address, href: target.href } }
			: target.kind === 'section'
				? {
						type: 'sectionLink',
						attrs: {
							address: target.address,
							...(target.key ? { key: target.key } : {}),
							...(target.block ? { block: target.block } : {}),
						},
					}
				: (() => {
						throw new Error(`a ${target.kind} target marks no words`)
					})()

/** Where an entry's address goes, for a target (an entry carries a url, not a mark). */
const urlOf = (target: HyperlinkTarget): string =>
	target.kind === 'link' || target.kind === 'pathway'
		? target.href
		: target.kind === 'section'
			? `#${target.block ?? target.address}`
			: ''

/** A textblock's inline content, one item per character (atoms whole), so marks can be
 *  laid over any span and the note cut out whatever runs drew it. */
type Item = { char: string; marks: JsonMark[] } | { atom: JsonNode }

const OBJECT = '￼'

function itemsOf(nodes: JsonNode[]): Item[] {
	return nodes.flatMap((node): Item[] =>
		node.type === 'text'
			? // Code units, so an item's index is its offset in the flat text.
				(node.text ?? '').split('').map((char) => ({ char, marks: node.marks ?? [] }))
			: [{ atom: node }],
	)
}

const flatOf = (items: Item[]): string =>
	items.map((i) => ('char' in i ? i.char : i.atom.type === 'hardBreak' ? '\n' : OBJECT)).join('')

function nodesOf(items: Item[]): JsonNode[] {
	const out: JsonNode[] = []
	for (const item of items) {
		if (!('char' in item)) {
			out.push(item.atom)
			continue
		}
		const last = out.at(-1)
		if (last?.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(item.marks))
			last.text = `${last.text ?? ''}${item.char}`
		else
			out.push(
				item.marks.length > 0
					? { type: 'text', text: item.char, marks: item.marks }
					: { type: 'text', text: item.char },
			)
	}
	return out
}

/** The sentence around a note for the list: the block's words, trimmed to a window. */
function sentenceOf(flat: string, start: number, end: number): string {
	const clean = (value: string) => value.replaceAll(OBJECT, '').replace(/\s+/g, ' ')
	const from = Math.max(0, start - 180)
	const to = Math.min(flat.length, end + 80)
	return `${from > 0 ? '…' : ''}${clean(flat.slice(from, to)).trim()}${to < flat.length ? '…' : ''}`
}

/** Resolve the notes in one textblock's inline content. `typed`: the words are a pathway's
 *  drafters' own, kept as they typed them: a cross-reference links them, never printing the
 *  section as it stands in their place (decision 187). */
function resolveInline(
	nodes: JsonNode[],
	context: Context,
	found: HyperlinkOccurrence[],
	typed = false,
): JsonNode[] {
	const items = itemsOf(nodes)
	const flat = flatOf(items)
	const notes = [...flat.matchAll(NOTE)]
	if (notes.length === 0) return nodes
	const marked: { start: number; end: number; mark: JsonMark }[] = []
	const replaced: { start: number; end: number; atom: JsonNode }[] = []
	const cut: { start: number; end: number }[] = []
	let from = 0
	for (const note of notes) {
		const noteStart = note.index
		const noteEnd = noteStart + note[0].length
		const before = flat.slice(from, noteStart)
		const { resolution, start, end, ref, strip } = match(before, { ...context, typed })
		found.push({ text: sentenceOf(flat, noteStart, noteEnd), resolution })
		if (resolution.outcome === 'resolved') {
			for (const [s, e] of strip ?? []) cut.push({ start: from + s, end: from + e })
			const wordsEnd = from + end
			// A cross-reference's number (and title) become the derived atom (in the template's
			// own words); any other target, and any drafter's words, marks the words.
			if (ref && !typed)
				replaced.push({ start: from + ref.start, end: from + ref.end, atom: ref.atom })
			else marked.push({ start: from + start, end: wordsEnd, mark: markOf(resolution.target) })
			// The note goes with the space before it; so does a "<Link to Principle>" note
			// between the words and it. Punctuation after the words stays ("Care. <…>").
			const between = flat.slice(wordsEnd, noteStart)
			const cutStart = /^\s*(?:<\s*Link to Principle\s*>\s*)?$/i.test(between)
				? wordsEnd
				: noteStart - (/\s*$/.exec(between)?.[0].length ?? 0)
			cut.push({ start: cutStart, end: noteEnd })
		}
		from = noteEnd
	}
	const kept = items.flatMap((item, i): Item[] => {
		if (cut.some((c) => i >= c.start && i < c.end)) return []
		const ref = replaced.find((r) => i >= r.start && i < r.end)
		if (ref) return i === ref.start ? [{ atom: ref.atom }] : []
		if (!('char' in item)) return [item]
		const add = marked.filter((m) => i >= m.start && i < m.end).map((m) => m.mark)
		return [add.length > 0 ? { char: item.char, marks: [...item.marks, ...add] } : item]
	})
	return nodesOf(kept)
}

/**
 * Resolve every note in a body. `noted` says which resource entries lost a note to the
 * mapper (their url is empty): their title resolves by the same rules. Returns a new body
 * and the occurrences in reading order.
 */
export function resolveHyperlinks(
	body: JsonNode,
	doc: ShowingDocument,
	targets: HyperlinkTargets,
	noted: (node: JsonNode) => boolean = () => false,
	/** For a pathway's Word file: whether a textblock's words are its drafters' own (not the
	 *  template's paragraph as the template has it), kept as typed. */
	typed: (node: JsonNode) => boolean = () => false,
): { body: JsonNode; found: HyperlinkOccurrence[] } {
	const context: Context = { doc, targets, typed: false }
	const found: HyperlinkOccurrence[] = []
	const visit = (node: JsonNode): JsonNode => {
		let next = node
		if (node.type === 'resource' && node.attrs?.url === '' && noted(node)) {
			const title = String(node.attrs.title ?? '')
			// The pathway's own consumer guide (decision 178): its address is part of the
			// slot the title carries, supplied by each pathway.
			if (/^Guide to Best Cancer Care for\b/i.test(title)) {
				found.push({
					text: `${title} <hyperlink to be added>`,
					resolution: {
						outcome: 'resolved',
						rule: 'slot',
						words: title,
						target: { kind: 'slot', name: "the pathway's own consumer guide" },
					},
				})
				next = { ...node, attrs: { ...node.attrs, urlSlot: true } }
			} else {
				const { resolution } = match(title, { ...context, typed: typed(node) })
				found.push({ text: `${title} <hyperlink to be added>`, resolution })
				if (resolution.outcome === 'resolved') {
					const target = resolution.target
					// Typed by key where the target has one (P-5), as a link on words is.
					const key = target.kind === 'link' || target.kind === 'section' ? target.key : null
					const block = target.kind === 'section' ? target.block : null
					next = {
						...node,
						attrs: {
							...node.attrs,
							url: urlOf(target),
							...(key ? { key } : {}),
							...(block ? { block } : {}),
						},
					}
				}
			}
		}
		const content = next.content
		if (!content) return next
		if (content.some((c) => c.type === 'text'))
			return { ...next, content: resolveInline(content, context, found, typed(next)) }
		return { ...next, content: content.map(visit) }
	}
	return { body: visit(body), found }
}

/** The targets beyond a template: the Principles document as the seed maps it, and the
 *  pathways the catalogue names (published at `/p/{pathwaySlug}`). */
export function hyperlinkTargets(
	principles: SeedResult,
	pathways: readonly { pathwaySlug: string; subject: string }[],
): HyperlinkTargets {
	return {
		principles: {
			slug: principles.document.slug,
			// Each with its key, which a link to it carries (P-5).
			sections: principles.sections.map((s) => ({
				address: s.address,
				title: s.title,
				key: s.key,
			})),
		},
		pathways: pathways.map((p) => ({ slug: p.pathwaySlug, subject: p.subject })),
		readingDefault: { slug: templateByKey('cancer-template').coreSlug },
	}
}
