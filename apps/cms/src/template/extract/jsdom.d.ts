/** jsdom ships no type declarations of its own. The Word reader (docx-package.ts) uses
 *  only its window's DOMParser, so only that much is declared. */
// biome-ignore lint/correctness/noUnresolvedImports: an ambient declaration for a package biome's resolver does not follow (see docx-package.ts)
declare module 'jsdom' {
	export class JSDOM {
		constructor(html?: string)
		readonly window: Window & typeof globalThis
	}
}
