/**
 * The glossary as content (V-5; decisions 171, 195, 196).
 *
 * CORE ENTRIES (195). The October templates have no glossary; all 35 printed editions do. A
 * term is core where every edition that defines it does so word for word the same: of the 25
 * terms ten or more editions define, seven. They stand in a Glossary section the CMS adds to
 * the cancer and population core documents, each an entry (the term as its title, its
 * definition as its words, as the editions print "term – definition"); each pathway's other
 * entries are its own, layered over core's like any shared content, and it may take its own
 * copy of a core entry.
 *
 * TERM LINKS (196). A term links to its entry by a reviewed list, never by its underline: the
 * templates underline terms by direct formatting, and some underlined spans are not terms
 * (instructions' emphasis, resource titles). Each link below is a Word paragraph and the term
 * in it, drawn up from the underlined spans of both templates and reviewed; the seed marks
 * the term in that paragraph. A link whose term no entry defines yet reads as plain words
 * until one does; those terms are listed for the central team to write (TERMS_TO_WRITE).
 * Drafters can link a term in the editor too.
 */

import type { JsonNode } from '#/content/schema.ts'
import type { SectionRow } from './rows.ts'

export interface GlossaryEntry {
	term: string
	definition: string
}

/** The seven terms every edition that defines them defines word for word the same. */
export const CORE_GLOSSARY: readonly GlossaryEntry[] = [
	{
		term: 'immunotherapy',
		definition:
			'a type of cancer treatment that helps the body’s immune system to fight cancer. Immunotherapy can boost the immune system to work better against cancer or remove barriers to the immune system attacking the cancer.',
	},
	{
		term: 'indicator',
		definition:
			'a documentable or measurable piece of information regarding a recommendation in the optimal care pathway.',
	},
	{
		term: 'metastatic disease',
		definition:
			'cancer that has spread from the part of the body where it started (the primary site) to other parts of the body.',
	},
	{
		term: 'multidisciplinary team meeting',
		definition:
			'a meeting of health professionals from one or more clinical disciplines who together make decisions about recommended treatment of patients.',
	},
	{
		term: 'prognostic assessment',
		definition:
			'evaluation of clinical features (e.g. pathological, biochemical, molecular, genetic, simple clinical measurements) to predict a patient’s likelihood of responding to treatment, developing disease or experiencing a medical event.',
	},
	{
		term: 'substitute decision-maker',
		definition:
			'a person permitted under the law to make decisions on behalf of someone who does not have competence or capacity.',
	},
	{
		term: 'targeted therapy',
		definition:
			'a medicine that blocks the growth and spread of cancer by interfering with specific molecules.',
	},
]

/** The Glossary section the CMS adds to a core document, and its stable key (a pathway's
 *  shared Glossary carries the same). */
export const GLOSSARY_SECTION = { address: 'glossary', title: 'Glossary' } as const
export const GLOSSARY_KEYS: Readonly<Record<'cancer' | 'population', string>> = {
	cancer: '82d0bf3e-b2c1-5b22-8770-f89c3486f1ef',
	population: 'b9c7b6c3-aac7-5cde-af17-dd386d3b641f',
}
const KEYS: ReadonlySet<string> = new Set(Object.values(GLOSSARY_KEYS))

/** Whether a section is the document's Glossary, by its stable key. */
export const holdsGlossary = (key: string | null | undefined): boolean =>
	key != null && KEYS.has(key)

/** A term as entries and links name it: lower case, one space between words. */
export const termKey = (term: string): string =>
	term.trim().replace(/\.$/, '').replace(/\s+/g, ' ').toLowerCase()

/** The reviewed term links: each a template's Word paragraph and the term in it. */
export const TERM_LINKS: readonly { template: string; para: string; term: string }[] = [
	{ template: 'cancer-template', para: '5DD40566', term: 'determinants of health' },
	{ template: 'cancer-template', para: '0C60F71A', term: 'digital determinants of health' },
	{ template: 'cancer-template', para: '40FA73F7', term: 'modifiable risk factors' },
	{ template: 'cancer-template', para: '56C3A30B', term: 'modifiable risk factors' },
	{ template: 'cancer-template', para: '0B3A3603', term: 'surveillance' },
	{ template: 'cancer-template', para: '0B3A3603', term: 'cascade testing' },
	{ template: 'cancer-template', para: '769CF4EB', term: 'Cascade testing' },
	{ template: 'cancer-template', para: '3E8835D3', term: 'genetic counselling' },
	{ template: 'cancer-template', para: '071BE71C', term: 'population-based screening' },
	{ template: 'cancer-template', para: '071BE71C', term: 'cancer surveillance' },
	{ template: 'cancer-template', para: '0B6BA2EE', term: 'safety netting' },
	{ template: 'cancer-template', para: '2E6A7D43', term: 'multidisciplinary team' },
	{
		template: 'cancer-template',
		para: '76351477',
		term: 'patient-reported outcome measures (PROMs)',
	},
	{
		template: 'cancer-template',
		para: '76351477',
		term: 'patient-reported experience measures (PREMs)',
	},
	{ template: 'cancer-template', para: '176DD61F', term: 'multidisciplinary team' },
	{ template: 'cancer-template', para: '408374F3', term: 'genetic testing' },
	{ template: 'cancer-template', para: '0E2A6A11', term: 'germline testing' },
	{ template: 'cancer-template', para: '0C33D536', term: 'somatic testing' },
	{ template: 'cancer-template', para: '4CD2D975', term: 'pharmacogenetic testing' },
	{ template: 'cancer-template', para: '762EF1E2', term: 'Molecular tumour boards' },
	{ template: 'cancer-template', para: '56F24B53', term: 'immunohistochemistry' },
	{ template: 'cancer-template', para: '3037455B', term: 'cascade testing' },
	{ template: 'cancer-template', para: '4202A459', term: 'immunohistochemistry' },
	{
		template: 'cancer-template',
		para: '7A67CEE2',
		term: 'targeted next-generation sequencing panels',
	},
	{ template: 'cancer-template', para: '7B78AB29', term: 'comprehensive genomic profiling' },
	{
		template: 'cancer-template',
		para: '5F4B35DC',
		term: 'liquid biopsy / circulating tumour DNA (ctDNA)',
	},
	{ template: 'cancer-template', para: '6027C9A2', term: 'performance status' },
	{ template: 'cancer-template', para: '210235DE', term: 'multidisciplinary team' },
	{
		template: 'cancer-template',
		para: '7280E4C1',
		term: 'patient-reported outcome measures (PROMs)',
	},
	{
		template: 'cancer-template',
		para: '7280E4C1',
		term: 'patient-reported experience measures (PREMs)',
	},
	{ template: 'cancer-template', para: '76F69341', term: 'Prehabilitation' },
	{ template: 'cancer-template', para: '6FC48041', term: 'Targeted therapy' },
	{ template: 'cancer-template', para: '7081E233', term: 'Hormonal therapy' },
	{ template: 'cancer-template', para: '4EB6E9D2', term: 'Immunotherapy' },
	{ template: 'cancer-template', para: '4EB6E9D2', term: 'precision medicine' },
	{ template: 'cancer-template', para: '7FCD0BC9', term: 'Biological and cellular therapy' },
	{ template: 'cancer-template', para: '000CAE20', term: 'Nuclear medicine' },
	{ template: 'cancer-template', para: '4F99FEC7', term: 'Interventional radiology' },
	{ template: 'cancer-template', para: '279C72CE', term: 'Active surveillance' },
	{ template: 'cancer-template', para: '5D82D6FE', term: 'Watch and wait' },
	{ template: 'cancer-template', para: '782F9BCA', term: 'Complementary therapies' },
	{ template: 'cancer-template', para: '03A37BE6', term: 'clinical trials' },
	{ template: 'cancer-template', para: '03A37BE6', term: 'Telehealth' },
	{ template: 'cancer-template', para: '1C0536FA', term: 'neoadjuvant treatment' },
	{ template: 'cancer-template', para: '1C0536FA', term: 'perioperative treatment' },
	{ template: 'cancer-template', para: '1C0536FA', term: 'adjuvant treatment' },
	{ template: 'cancer-template', para: '77905916', term: 'neoadjuvant treatment' },
	{ template: 'cancer-template', para: '77905916', term: 'perioperative treatment' },
	{ template: 'cancer-template', para: '77905916', term: 'adjuvant treatment' },
	{
		template: 'cancer-template',
		para: '09614CB8',
		term: 'patient-reported outcome measures (PROMs)',
	},
	{
		template: 'cancer-template',
		para: '09614CB8',
		term: 'patient-reported experience measures (PREMs)',
	},
	{ template: 'cancer-template', para: '605DF6A8', term: 'advance care planning' },
	{ template: 'cancer-template', para: '6E9995C9', term: 'treatment summary' },
	{ template: 'cancer-template', para: '15144445', term: 'survivorship care plan' },
	{ template: 'cancer-template', para: '608D6A5C', term: 'survivorship care plan' },
	{
		template: 'cancer-template',
		para: '357D4EB7',
		term: 'patient-reported outcome measures (PROMs)',
	},
	{
		template: 'cancer-template',
		para: '357D4EB7',
		term: 'patient-reported experience measures (PREMs)',
	},
	{ template: 'cancer-template', para: '5E522C07', term: 'multidisciplinary team' },
	{
		template: 'cancer-template',
		para: '45CAAEF9',
		term: 'patient-reported outcome measures (PROMs)',
	},
	{
		template: 'cancer-template',
		para: '45CAAEF9',
		term: 'patient-reported experience measures (PREMs)',
	},
	{ template: 'cancer-template', para: '0B7CE994', term: 'substitute decision-maker' },
	{ template: 'cancer-template', para: '0B7CE994', term: 'advance care plan / directive' },
	{
		template: 'cancer-template',
		para: '7A3D8778',
		term: 'patient-reported outcome measures (PROMs)',
	},
	{
		template: 'cancer-template',
		para: '7A3D8778',
		term: 'patient-reported experience measures (PREMs)',
	},
	{ template: 'population-template', para: '7E096602', term: 'determinants of health' },
	{ template: 'population-template', para: '39A1EE69', term: 'digital determinants of health' },
	{ template: 'population-template', para: '4D98E2F9', term: 'surveillance' },
	{ template: 'population-template', para: '4D98E2F9', term: 'cascade testing' },
	{ template: 'population-template', para: '7D484B90', term: 'Cascade testing' },
	{ template: 'population-template', para: '5883349F', term: 'genetic counselling' },
	{ template: 'population-template', para: '21335BF2', term: 'population-based screening' },
	{ template: 'population-template', para: '21335BF2', term: 'cancer surveillance' },
	{ template: 'population-template', para: '3CA55D9A', term: 'safety netting' },
	{
		template: 'population-template',
		para: '69C032B7',
		term: 'patient-reported outcome measures (PROMs)',
	},
	{
		template: 'population-template',
		para: '69C032B7',
		term: 'patient-reported experience measures (PREMs)',
	},
	{ template: 'population-template', para: '432927D0', term: 'genetic testing' },
	{ template: 'population-template', para: '1CE93D5E', term: 'germline testing' },
	{ template: 'population-template', para: '3AE3FAB8', term: 'somatic testing' },
	{ template: 'population-template', para: '571627D4', term: 'pharmacogenetic testing' },
	{ template: 'population-template', para: '2F269C94', term: 'Molecular tumour boards' },
	{ template: 'population-template', para: '173C8763', term: 'immunohistochemistry' },
	{ template: 'population-template', para: '0F780BD2', term: 'cascade testing' },
	{ template: 'population-template', para: '73E22106', term: 'performance status' },
	{ template: 'population-template', para: '51B06EEE', term: 'multidisciplinary team' },
	{
		template: 'population-template',
		para: '6883E8B6',
		term: 'patient-reported outcome measures (PROMs)',
	},
	{
		template: 'population-template',
		para: '6883E8B6',
		term: 'patient-reported experience measures (PREMs)',
	},
	{ template: 'population-template', para: '7AF8087A', term: 'Prehabilitation' },
	{ template: 'population-template', para: '6713185A', term: 'Targeted therapy' },
	{ template: 'population-template', para: '629A20D1', term: 'Hormonal therapy' },
	{ template: 'population-template', para: '4DE9CFE3', term: 'Immunotherapy' },
	{ template: 'population-template', para: '4DE9CFE3', term: 'precision medicine' },
	{ template: 'population-template', para: '1DD908C4', term: 'Biological and cellular therapy' },
	{ template: 'population-template', para: '743DCB01', term: 'Nuclear medicine' },
	{ template: 'population-template', para: '01A1E951', term: 'Interventional radiology' },
	{ template: 'population-template', para: '3B8076F5', term: 'Active surveillance' },
	{ template: 'population-template', para: '4D225F0B', term: 'Watch and wait' },
	{ template: 'population-template', para: '648666DC', term: 'Complementary therapies' },
	{ template: 'population-template', para: '72B1C0C9', term: 'clinical trials' },
	{ template: 'population-template', para: '72B1C0C9', term: 'Telehealth' },
	{ template: 'population-template', para: '5E70DA55', term: 'neoadjuvant treatment' },
	{ template: 'population-template', para: '5E70DA55', term: 'perioperative treatment' },
	{ template: 'population-template', para: '5E70DA55', term: 'adjuvant treatment' },
	{ template: 'population-template', para: '3E2E8235', term: 'neoadjuvant treatment' },
	{ template: 'population-template', para: '3E2E8235', term: 'perioperative treatment' },
	{ template: 'population-template', para: '3E2E8235', term: 'adjuvant treatment' },
	{
		template: 'population-template',
		para: '697B3E07',
		term: 'patient-reported outcome measures (PROMs)',
	},
	{
		template: 'population-template',
		para: '697B3E07',
		term: 'patient-reported experience measures (PREMs)',
	},
	{ template: 'population-template', para: '7BD886EB', term: 'advance care planning' },
	{ template: 'population-template', para: '48AAE9E3', term: 'treatment summary' },
	{ template: 'population-template', para: '5FDB760A', term: 'survivorship care plan' },
	{ template: 'population-template', para: '7FEA0687', term: 'survivorship care plan' },
	{
		template: 'population-template',
		para: '5DB413C4',
		term: 'patient-reported outcome measures (PROMs)',
	},
	{
		template: 'population-template',
		para: '5DB413C4',
		term: 'patient-reported experience measures (PREMs)',
	},
	{ template: 'population-template', para: '6014842D', term: 'multidisciplinary team' },
	{
		template: 'population-template',
		para: '7C9457EC',
		term: 'patient-reported outcome measures (PROMs)',
	},
	{
		template: 'population-template',
		para: '7C9457EC',
		term: 'patient-reported experience measures (PREMs)',
	},
	{ template: 'population-template', para: '75F38392', term: 'substitute decision-maker' },
	{ template: 'population-template', para: '75F38392', term: 'advance care plan / directive' },
	{
		template: 'population-template',
		para: '282D4338',
		term: 'patient-reported outcome measures (PROMs)',
	},
	{
		template: 'population-template',
		para: '282D4338',
		term: 'patient-reported experience measures (PREMs)',
	},
]

/** The terms the templates link that no core entry defines: for the central team to write. */
export const TERMS_TO_WRITE: readonly string[] = [
	...new Set(TERM_LINKS.map((l) => termKey(l.term))),
]
	.filter((t) => !CORE_GLOSSARY.some((e) => termKey(e.term) === t))
	.sort()

/** An entry as a block: the term its title, the definition its words, "term – definition". */
export const entryNode = (entry: GlossaryEntry): JsonNode => ({
	type: 'resource',
	attrs: { title: entry.term, url: '', afterTitle: ' – ' },
	content: [{ type: 'paragraph', content: [{ type: 'text', text: entry.definition }] }],
})

/** The Glossary section a core document of this kind holds: core's entries, A to Z. */
export function glossarySection(input: {
	kind: 'cancer' | 'population'
	documentId: string
	id: (kind: 'section', key: string) => string
	orderIndex: number
	mint: (body: JsonNode, key: string) => JsonNode
}): SectionRow {
	const key = GLOSSARY_KEYS[input.kind]
	return {
		id: input.id('section', `core:${input.kind}:glossary`),
		documentId: input.documentId,
		parentId: null,
		address: GLOSSARY_SECTION.address,
		key,
		source: null,
		canonical: false,
		printedNumber: null,
		title: GLOSSARY_SECTION.title,
		headingLevel: 1,
		orderIndex: input.orderIndex,
		stepNumber: null,
		ownership: 'owned',
		// Core's entries every pathway shares; a pathway adds its own among them.
		pathwayOwnership: 'shared',
		apparatus: false,
		instructions: false,
		bodyJson: input.mint(
			{ type: 'doc', content: [{ type: 'resourceList', content: CORE_GLOSSARY.map(entryNode) }] },
			key,
		),
		notes: [],
		icon: null,
		titleCitations: [],
	}
}

/** A document's glossary as a reading's derived view holds it (V-5): each term's entry, and
 *  the entries' blocks, which a term link lands on. */
export function glossaryView(sections: readonly { key?: string | null; body: JsonNode | null }[]): {
	glossary: Record<string, { blockId: string | null; definition: string }>
	anchors: string[]
} {
	const glossary: Record<string, { blockId: string | null; definition: string }> = {}
	const anchors: string[] = []
	for (const s of sections) {
		if (!holdsGlossary(s.key)) continue
		for (const e of glossaryEntriesOf(s.body)) {
			glossary[e.key] ??= { blockId: e.blockId, definition: e.definition }
			if (e.blockId) anchors.push(e.blockId)
		}
	}
	return { glossary, anchors }
}

/** The entries a Glossary section's body holds, by term: its block, its definition's words. */
export function glossaryEntriesOf(
	body: JsonNode | null | undefined,
): { term: string; key: string; blockId: string | null; definition: string }[] {
	const out: { term: string; key: string; blockId: string | null; definition: string }[] = []
	const words = (n: JsonNode): string =>
		n.type === 'text' ? (n.text ?? '') : (n.content ?? []).map(words).join(' ')
	const visit = (n: JsonNode) => {
		if (n.type === 'resource') {
			const term = String(n.attrs?.title ?? '').trim()
			if (term)
				out.push({
					term,
					key: termKey(term),
					blockId: typeof n.attrs?.blockId === 'string' ? n.attrs.blockId : null,
					definition: (n.content ?? []).map(words).join(' ').replace(/\s+/g, ' ').trim(),
				})
			return
		}
		for (const c of n.content ?? []) visit(c)
	}
	if (body) visit(body)
	return out
}

/**
 * A body with its listed terms linked (196): in each textblock read from a listed Word
 * paragraph, the term's words (as they stand there, any case) carry a `term` mark naming the
 * term. Words the paragraph does not hold are left alone.
 */
export function withTermLinks(body: JsonNode, templateKey: string): JsonNode {
	const byPara = new Map<string, string[]>()
	for (const l of TERM_LINKS)
		if (l.template === templateKey) byPara.set(l.para, [...(byPara.get(l.para) ?? []), l.term])
	if (byPara.size === 0) return body
	const visit = (node: JsonNode): JsonNode => {
		const para = String(node.attrs?.source ?? '').split(' ')[0] ?? ''
		const terms = byPara.get(para)
		if (terms && (node.content ?? []).some((c) => c.type === 'text'))
			return { ...node, content: marked(node.content ?? [], terms) }
		return node.content ? { ...node, content: node.content.map(visit) } : node
	}
	return visit(body)
}

/** Inline content with each term's first occurrence in its words marked. */
function marked(nodes: JsonNode[], terms: readonly string[]): JsonNode[] {
	type Item = { char: string; marks: NonNullable<JsonNode['marks']> } | { atom: JsonNode }
	const items: Item[] = nodes.flatMap((n): Item[] =>
		n.type === 'text'
			? (n.text ?? '').split('').map((char) => ({ char, marks: n.marks ?? [] }))
			: [{ atom: n }],
	)
	const flat = items
		.map((i) => ('char' in i ? i.char : '￼'))
		.join('')
		.toLowerCase()
	const linked = (i: number) => {
		const item = items[i]
		return !!item && 'char' in item && item.marks.some((m) => m.type === 'term')
	}
	const letter = /[\p{L}\p{N}]/u
	for (const term of terms) {
		// The term's first occurrence as whole words not already linked: "adjuvant treatment"
		// is not the end of "neoadjuvant treatment".
		const wanted = term.toLowerCase()
		let at = flat.indexOf(wanted)
		while (
			at >= 0 &&
			(letter.test(flat[at - 1] ?? '') ||
				letter.test(flat[at + wanted.length] ?? '') ||
				Array.from({ length: wanted.length }, (_, k) => at + k).some(linked))
		)
			at = flat.indexOf(wanted, at + 1)
		if (at < 0) continue
		for (let i = at; i < at + wanted.length; i++) {
			const item = items[i]
			if (item && 'char' in item)
				items[i] = {
					char: item.char,
					marks: [...item.marks, { type: 'term', attrs: { term: termKey(term) } }],
				}
		}
	}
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
