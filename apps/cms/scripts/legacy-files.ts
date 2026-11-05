/**
 * Where a published edition's PDF lives in the files bucket: under its pathway's file name and
 * its bytes, as a Word redraft's file does (scripts/seed-legacy.ts, `storeWordFile`). /files/*
 * serves every key as cached for good, which holds only while a key is never reused; an
 * edition Cancer Council amends (four were, in June 2026) is a new file at a new key, never new
 * bytes behind an old one.
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const sourceDir = join(import.meta.dirname, '..', 'legacy', 'source')

/** The key of a catalogued PDF ('colorectal-cancer-2nd-edition.pdf'), by its bytes. */
export function legacyPdfKey(file: string): string {
	const bytes = readFileSync(join(sourceDir, file))
	const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
	return `legacy/${file.replace(/\.pdf$/, '')}/${hash}.pdf`
}
