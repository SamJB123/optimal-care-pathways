/**
 * Two texts' characters paired where they are the same: what the export uses to carry a
 * Word paragraph's direct formatting onto the CMS's words for it (decision 181), and what
 * the round trip uses to compare two readings of one paragraph character by character.
 */

/** Pairs in a longest common subsequence of two sequences; none when the table would be
 *  too large to build. */
export function lcs<T>(a: readonly T[], b: readonly T[]): [number, number][] {
	const n = a.length
	const m = b.length
	const pairs: [number, number][] = []
	if (n === 0 || m === 0 || n * m > 4_000_000) return pairs
	const table: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
	for (let i = n - 1; i >= 0; i--)
		for (let j = m - 1; j >= 0; j--)
			(table[i] as Uint16Array)[j] =
				a[i] === b[j]
					? ((table[i + 1] as Uint16Array)[j + 1] as number) + 1
					: Math.max(
							(table[i + 1] as Uint16Array)[j] as number,
							(table[i] as Uint16Array)[j + 1] as number,
						)
	let i = 0
	let j = 0
	while (i < n && j < m) {
		if (a[i] === b[j]) {
			pairs.push([i, j])
			i++
			j++
		} else if (
			((table[i + 1] as Uint16Array)[j] as number) >= ((table[i] as Uint16Array)[j + 1] as number)
		)
			i++
		else j++
	}
	return pairs
}

/** A text's words: runs of letters and digits, runs of spaces, each other character alone;
 *  by where each starts. */
function wordsOf(text: string): { word: string; at: number }[] {
	return [...text.matchAll(/[\p{L}\p{N}]+|\s+|[^\p{L}\p{N}\s]/gu)].map((m) => ({
		word: m[0],
		at: m.index ?? 0,
	}))
}

/**
 * The pairs of positions where `a` and `b` hold the same character: the common start and
 * end; between them, whole words first (the longest common sequence of words), so that a
 * word is paired with the same word and never with letters scattered through words that
 * were dropped or added ("and" with the "a" of a removed "added"); then the characters of
 * each stretch between paired words, by their own longest common subsequence (a word the
 * CMS changed, "Manag|ing" for "Manag|ement"). A middle too large to align is left
 * unpaired.
 */
export function align(a: string, b: string): [number, number][] {
	const pairs: [number, number][] = []
	let start = 0
	while (start < a.length && start < b.length && a[start] === b[start]) {
		pairs.push([start, start])
		start++
	}
	let endA = a.length
	let endB = b.length
	const tail: [number, number][] = []
	while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
		endA--
		endB--
		tail.unshift([endA, endB])
	}
	const midA = a.slice(start, endA)
	const midB = b.slice(start, endB)
	const wordsA = wordsOf(midA)
	const wordsB = wordsOf(midB)
	/** The characters of a stretch between paired words, paired by their own sequence. */
	const stretch = (fromA: number, toA: number, fromB: number, toB: number) => {
		for (const [i, j] of lcs(midA.slice(fromA, toA).split(''), midB.slice(fromB, toB).split('')))
			pairs.push([start + fromA + i, start + fromB + j])
	}
	let lastA = 0
	let lastB = 0
	for (const [i, j] of lcs(
		wordsA.map((w) => w.word),
		wordsB.map((w) => w.word),
	)) {
		const wa = wordsA[i]
		const wb = wordsB[j]
		if (!wa || !wb) continue
		stretch(lastA, wa.at, lastB, wb.at)
		for (let k = 0; k < wa.word.length; k++) pairs.push([start + wa.at + k, start + wb.at + k])
		lastA = wa.at + wa.word.length
		lastB = wb.at + wb.word.length
	}
	stretch(lastA, midA.length, lastB, midB.length)
	return [...pairs, ...tail]
}
