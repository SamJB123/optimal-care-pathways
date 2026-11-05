/**
 * A reference as an author–date citation names it (V-8, decisions 176, 185). The published
 * editions' reference lists and the redrafts' set every entry in one notation: its authors,
 * then the year and its letter, then a comma —
 *
 *   "Hayes SC, Newton RU, Spence RR, Galvao DA 2019, ‘The Exercise and Sports Science …’"
 *   "Australian Institute of Health and Welfare (AIHW) 2018a, Australia’s health 2018, …"
 *   "Podsiadlo D, Richardson S 1991, ‘The timed “Up & Go” …’"
 *
 * That is Cancer Australia's typed notation, read as the mapper reads its others (176): the
 * author part is what the text cites — one surname, two joined by "&", the first and "et al."
 * for more, an organisation by the abbreviation its entry gives or else its name. An entry
 * not set so (a template's numbered endnote) has none, and prints by number only.
 *
 * Two entries of one author and year are told apart by a letter (2019a, 2019b): the one the
 * list printed, else given in the list's order — so the two Hayes 2019 of older people's
 * list are Hayes et al. 2019a and 2019b, as an author–date style must print them.
 */

export interface AuthorYear {
	author: string
	year: number
	suffix: string | null
}

/** The authors, then the year and its letter, then the comma that ends them. */
const HEAD = /^(.+?)\s((?:19|20)\d\d)([a-z])?,\s/u

/** Initials standing alone ("Epstein, RM") or hyphenated ("Pui C-H"). */
const INITIALS = /^\p{Lu}(?:-?\p{Lu}){0,3}$/u
/** A surname followed by its initials: "Hayes SC", "Galvão DA", "Janssen-Heijnen MLG". */
const WITH_INITIALS = /^(.+?)\s\p{Lu}(?:-?\p{Lu}){0,3}$/u

/** The reference's author, year and printed letter, or null where its entry is not set as
 *  authors, year, comma. */
export function authorYearOf(citation: string): AuthorYear | null {
	const head = HEAD.exec(citation.replace(/\s+/g, ' ').trim())
	if (!head?.[1] || !head[2]) return null
	const authors = head[1].trim()
	// An author list holds no title: a quotation mark, or a full stop between words (other
	// than "et al."), says the comma came after something else.
	const bare = authors.replace(/\bet al\.?/gi, '')
	if (/[‘’'“”"]/.test(bare) || /\.\s/.test(bare)) return null
	const author = authorPart(authors)
	if (!author) return null
	return { author, year: Number(head[2]), suffix: head[3] ?? null }
}

/** What the text cites of an author list. */
function authorPart(authors: string): string | null {
	const abbreviations = [...authors.matchAll(/\(([A-Za-z][A-Za-z ]{1,})\)/g)].map((m) =>
		(m[1] ?? '').trim(),
	)
	// An organisation by the abbreviation its entry gives — its name alone before the year: a
	// comma after it begins a title (an undated entry, below).
	if (abbreviations.length > 0)
		return authors.replace(/\s*\([^)]*\)/g, '').includes(',') ? null : abbreviations.join(' & ')
	const etAl = /\bet al\.?/i.test(authors)
	const parts = authors
		.replace(/,?\s*\bet al\.?.*$/i, '')
		.split(/,\s*|\s+&\s+|\s+and\s+/)
		.map((p) => p.trim())
		.filter(Boolean)
	// People: every name carries its initials (or is followed by them).
	const surnames: string[] = []
	let people = true
	for (const [i, part] of parts.entries()) {
		if (INITIALS.test(part)) continue
		const own = WITH_INITIALS.exec(part)?.[1]
		const next = parts[i + 1]
		if (own) surnames.push(own)
		else if (next && INITIALS.test(next)) surnames.push(part)
		else people = false
	}
	if (!people || surnames.length === 0) {
		// An organisation, by its name: one name, no comma in it. More after a comma is the
		// entry's title, its year a date it was viewed ("…(AIHW), Fact Sheet: …, viewed 15 May
		// 2024"): an undated entry, with no year to cite.
		const name = authors.replace(/,?\s*\bet al\.?.*$/i, '').trim()
		return name && !name.includes(',') ? name : null
	}
	const [first, second] = surnames
	if (etAl || surnames.length > 2) return `${first} et al.`
	return second ? `${first} & ${second}` : (first ?? null)
}

/** The citation an author–date style prints for a reference: "Hayes et al. 2019a". */
export const authorDateLabel = (r: {
	author?: string | null
	year?: number | null
	suffix?: string | null
}): string | null => (r.author && r.year ? `${r.author} ${r.year}${r.suffix ?? ''}` : null)

/**
 * A document's references with their author, year and letter: read where the reference has
 * none yet, and a letter given, in the list's order, to each entry of an author and year it
 * shares with another and the list printed none for. What a reference already holds stays.
 */
type WithAuthorYear<T> = T & { author: string | null; year: number | null; suffix: string | null }

export function withAuthorYears<
	T extends {
		citation: string
		author?: string | null
		year?: number | null
		suffix?: string | null
	},
>(references: readonly T[]): WithAuthorYear<T>[] {
	const read = references.map((r): WithAuthorYear<T> => {
		if (r.author && r.year)
			return { ...r, author: r.author, year: r.year, suffix: r.suffix ?? null }
		const found = authorYearOf(r.citation)
		return found
			? { ...r, author: found.author, year: found.year, suffix: found.suffix }
			: { ...r, author: null, year: null, suffix: null }
	})
	const groups = new Map<string, WithAuthorYear<T>[]>()
	for (const r of read) {
		if (!r.author || !r.year) continue
		const key = `${r.author.toLowerCase()} ${r.year}`
		groups.set(key, [...(groups.get(key) ?? []), r])
	}
	for (const group of groups.values()) {
		if (group.length < 2) continue
		const used = new Set(group.flatMap((r) => (r.suffix ? [r.suffix] : [])))
		let next = 0
		for (const r of group) {
			if (r.suffix) continue
			while (used.has(String.fromCharCode(97 + next))) next++
			const letter = String.fromCharCode(97 + next)
			used.add(letter)
			r.suffix = letter
		}
	}
	return read
}
