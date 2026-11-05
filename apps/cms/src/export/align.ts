/**
 * Two texts' characters paired where they are the same: what the export uses to carry a
 * Word paragraph's direct formatting onto the CMS's words for it (decision 181), and what
 * the round trip uses to compare two readings of one paragraph character by character.
 */

/** The pairs of positions where `a` and `b` hold the same character: the common start and
 *  end, and the middle by the longest common subsequence where it is small enough to
 *  align (a middle larger than that is left unpaired). */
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
	const n = endA - start
	const m = endB - start
	if (n > 0 && m > 0 && n * m <= 4_000_000) {
		const table: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
		for (let i = n - 1; i >= 0; i--)
			for (let j = m - 1; j >= 0; j--)
				(table[i] as Uint16Array)[j] =
					a[start + i] === b[start + j]
						? ((table[i + 1] as Uint16Array)[j + 1] as number) + 1
						: Math.max(
								(table[i + 1] as Uint16Array)[j] as number,
								(table[i] as Uint16Array)[j + 1] as number,
							)
		let i = 0
		let j = 0
		while (i < n && j < m) {
			if (a[start + i] === b[start + j]) {
				pairs.push([start + i, start + j])
				i++
				j++
			} else if (
				((table[i + 1] as Uint16Array)[j] as number) >= ((table[i] as Uint16Array)[j + 1] as number)
			)
				i++
			else j++
		}
	}
	return [...pairs, ...tail]
}
