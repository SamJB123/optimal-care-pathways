/**
 * Where a document prints its References list: under its template's own References heading.
 * Each template sets that part as a heading with no words of its own (the cancer and
 * population templates before their quick reference guide, the Principles last), and every
 * pathway's section carries its template section's stable key, so the part is found by its
 * key, never by its words. Reviewed and committed, as the Principles' panels are; tested
 * against the seeds. A document with no such part prints the list after its last section,
 * under a heading of its own.
 */

/** The References part of each template, by its stable key. */
export const REFERENCES_PARTS: Readonly<Record<'cancer' | 'population' | 'principles', string>> = {
	cancer: '9254f651-d641-51e2-af22-8369e2838884',
	population: '62df67b5-87b3-5d8b-b83a-b8f837af2316',
	principles: '568b3daa-3859-5266-b51d-6e7fb6ab4c64',
}

const KEYS: ReadonlySet<string> = new Set(Object.values(REFERENCES_PARTS))

/** Whether a section is its template's References part, where the list prints. */
export const holdsReferences = (key: string | null | undefined): boolean =>
	key != null && KEYS.has(key)
