/**
 * DocumentRoom in the real runtime (a Durable Object over the test D1):
 *   - membership gates every open; the role sets the tier;
 *   - a section is materialised from its D1 row on first open, and reads back the same
 *     body (hydration fidelity);
 *   - a pathway's shared section is live as core with the pathway's layers over it
 *     (decision 161), and an edit folds into its layers, never into a body of its own;
 *     without core's body it is not live;
 *   - a live edit through a client synced doc folds back into D1 after the debounce.
 */

// biome-ignore lint/correctness/noUnresolvedImports: provided by the vitest workers pool
import { env, runInDurableObject } from 'cloudflare:test'
import type {
	DocFacetCb,
	DocPresenceEntry,
	DocTier,
	DocViewerFacet,
} from '@aicolab/app-kit/doc-room'
import type { DocSink, UpdateSink } from '@aicolab/room-service/doc-sync'
import { createSyncedDoc } from '@aicolab/room-service/doc-sync/client'
import { RpcStub, RpcTarget } from 'capnweb-experimental-hibernation'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { type JsonNode, jsonOf, parseBody } from '#/content/schema.ts'
import { bodyFromRoot, hydrateRoot } from '#/content/yjs.ts'
import { db, schema } from '#/db/index.ts'
import { type DocumentRoom, documentRoomName } from './document-room.ts'

const ORG = 'org-a'
const DOCUMENT_ID = `doc-${crypto.randomUUID()}`
const OWNED_ID = `sec-${crypto.randomUUID()}`
const SHARED_ID = `sec-${crypto.randomUUID()}`
const CORE_DOCUMENT_ID = `core-${crypto.randomUUID()}`
const CORE_SECTION_ID = `csec-${crypto.randomUUID()}`
const LAYERED_ID = `sec-${crypto.randomUUID()}`

/** A core section's body, its blocks identified (F-1). */
const coreBody: JsonNode = {
	type: 'doc',
	content: [
		{
			type: 'paragraph',
			attrs: { blockId: 'blk_core_lead' },
			content: [{ type: 'text', text: 'Everyone should be offered screening.' }],
		},
		{
			type: 'list',
			attrs: { blockId: 'blk_core_item', kind: 'bullet' },
			content: [
				{
					type: 'paragraph',
					attrs: { blockId: 'blk_core_item_p' },
					content: [{ type: 'text', text: 'Discuss family history' }],
				},
			],
		},
	],
}

const body: JsonNode = {
	type: 'doc',
	content: [
		{ type: 'banner', content: [{ type: 'text', text: 'Signs and symptoms' }] },
		{
			type: 'guidance',
			content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Complete the timeframe' }] }],
		},
		{
			type: 'timeframe',
			content: [
				{ type: 'carePoint', content: [{ type: 'text', text: 'Timeframe for treatment' }] },
				{
					type: 'paragraph',
					content: [
						{ type: 'text', text: 'Treatment should start within ' },
						{
							type: 'text',
							text: '[timeframe]',
							marks: [{ type: 'placeholder', attrs: { label: '[timeframe]' } }],
						},
						{ type: 'citation', attrs: { referenceId: 'ref-7' } },
					],
				},
			],
		},
		{
			type: 'list',
			attrs: { kind: 'check', pointOfCare: true },
			content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Refer promptly' }] }],
		},
	],
}

const room = () =>
	env.DOCUMENT_ROOM.get(env.DOCUMENT_ROOM.idFromName(documentRoomName(DOCUMENT_ID)))

const makeFacetCb = () => {
	const tiers: DocTier[] = []
	class Cb extends RpcTarget implements DocFacetCb {
		onRoleChanged(tier: DocTier): void {
			tiers.push(tier)
		}
		onDocPresence(_entries: DocPresenceEntry[]): void {}
	}
	return { stub: new RpcStub<DocFacetCb>(new Cb()), tiers }
}

const makeClientSink = () => {
	const synced = createSyncedDoc({ id: `document-room-test:${crypto.randomUUID()}` })
	class TestSink extends RpcTarget implements DocSink {
		push(update: Uint8Array): void {
			synced.sink.push(update)
		}
		sv(): Uint8Array | Promise<Uint8Array> {
			return synced.sink.sv()
		}
	}
	return { stub: new RpcStub<DocSink>(new TestSink()), synced }
}

async function subscribeBody(facet: DocViewerFacet, sink: ReturnType<typeof makeClientSink>) {
	const stream = await facet.body(sink.stub)
	const writer = stream.writer === null ? null : new RpcStub<UpdateSink>(stream.writer)
	await sink.synced.attach(writer, stream.serverSV)
	return stream.subscription
}

const storedRow = async (sectionId: string) =>
	(
		await db(env.DB)
			.select({ bodyJson: schema.sections.bodyJson, updatedAt: schema.sections.updatedAt })
			.from(schema.sections)
			.where(eq(schema.sections.id, sectionId))
	)[0] ?? null

const storedBody = async (sectionId: string) => (await storedRow(sectionId))?.bodyJson ?? null

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const plain = (node: JsonNode): string => node.text ?? (node.content ?? []).map(plain).join('')

beforeAll(async () => {
	const d = db(env.DB)
	await d
		.insert(schema.templates)
		.values({ id: 'cancer-test', kind: 'cancer', label: 'test', sourceFile: 'test.pdf' })
		.onConflictDoNothing()
	await d.insert(schema.documents).values({
		id: DOCUMENT_ID,
		kind: 'pathway',
		templateId: 'cancer-test',
		orgId: ORG,
		slug: `test-${DOCUMENT_ID}`,
		title: 'Test pathway',
		subject: 'Test cancer',
		audience: 'cancer',
	})
	// Core's section stands in a document of its own. Not of the core kind: the access rule
	// looks the central organisation up as soon as a core document exists, which this test's
	// auth stub does not serve, and the room reads core's section by id whatever holds it.
	await d.insert(schema.documents).values({
		id: CORE_DOCUMENT_ID,
		kind: 'pathway',
		templateId: 'cancer-test',
		orgId: 'central-test',
		slug: `test-${CORE_DOCUMENT_ID}`,
		title: 'Core',
		subject: '[cancer type]',
		audience: 'cancer',
	})
	await d.insert(schema.sections).values({
		id: CORE_SECTION_ID,
		documentId: CORE_DOCUMENT_ID,
		address: '1.1',
		canonical: true,
		title: 'Screening',
		orderIndex: 0,
		ownership: 'owned',
		pathwayOwnership: 'shared',
		bodyJson: coreBody,
	})
	await d.insert(schema.sections).values([
		{
			id: LAYERED_ID,
			documentId: DOCUMENT_ID,
			address: '1.1',
			canonical: true,
			title: 'Screening',
			orderIndex: 2,
			ownership: 'shared',
			coreSectionId: CORE_SECTION_ID,
		},
		{
			id: OWNED_ID,
			documentId: DOCUMENT_ID,
			address: '2.1',
			canonical: true,
			title: 'Signs and symptoms',
			orderIndex: 0,
			ownership: 'owned',
			bodyJson: body,
		},
		{
			id: SHARED_ID,
			documentId: DOCUMENT_ID,
			address: '1',
			canonical: true,
			title: 'Prevention',
			orderIndex: 1,
			ownership: 'shared',
			coreSectionId: 'core-1',
		},
	])
})

describe('DocumentRoom (workerd, real DO over D1)', () => {
	it('refuses a non-member and tiers members by role', async () => {
		await runInDurableObject(room(), async (instance: DocumentRoom) => {
			await instance.ready
			await expect(
				instance.createCapability('nobody').openDoc({ docId: OWNED_ID }, makeFacetCb().stub),
			).rejects.toThrow(/not a member/)
			await expect(
				instance
					.createCapability(`member@other-org`)
					.openDoc({ docId: OWNED_ID }, makeFacetCb().stub),
			).rejects.toThrow(/not a member/)
			const viewer = await instance
				.createCapability(`viewer@${ORG}`)
				.openDoc({ docId: OWNED_ID }, makeFacetCb().stub)
			expect(viewer.role()).toBe('viewer')
			const drafter = await instance
				.createCapability(`member@${ORG}`)
				.openDoc({ docId: OWNED_ID }, makeFacetCb().stub)
			expect(drafter.role()).toBe('editor')
		})
	})

	it('materialises the section from D1 and reads back the same body', async () => {
		await runInDurableObject(room(), async (instance: DocumentRoom) => {
			await instance.ready
			expect((await instance.listDocs()).map((row) => row.id)).toContain(OWNED_ID)
			const folded = await instance.foldSection(OWNED_ID)
			expect(folded).toEqual(jsonOf(parseBody(body)))
		})
	})

	it('a fold that changes nothing leaves the row alone: last-updated moves only on content', async () => {
		await runInDurableObject(room(), async (instance: DocumentRoom) => {
			await instance.ready
			// The first fold may normalise the seeded JSON into ProseMirror's own shape.
			await instance.foldSection(OWNED_ID)
			const settled = await storedRow(OWNED_ID)
			await sleep(20)
			// The body was touched (folded again) but not changed: no write, same timestamp.
			await instance.foldSection(OWNED_ID, Date.now())
			expect(await storedRow(OWNED_ID)).toEqual(settled)
			// A live open and a subscribe touch the body too — the editor's binding on mount.
			const facet = await instance
				.createCapability(`member@${ORG}`)
				.openDoc({ docId: OWNED_ID }, makeFacetCb().stub)
			const client = makeClientSink()
			const subscription = await subscribeBody(facet, client)
			await sleep(800) // well past the 300 ms projection debounce
			expect(await storedRow(OWNED_ID)).toEqual(settled)
			subscription[Symbol.dispose]()
			facet[Symbol.dispose]()
		})
	})

	it('never makes a shared section live without core’s body to lay it over', async () => {
		await runInDurableObject(room(), async (instance: DocumentRoom) => {
			await instance.ready
			await expect(
				instance
					.createCapability(`member@${ORG}`)
					.openDoc({ docId: SHARED_ID }, makeFacetCb().stub),
			).rejects.toThrow(/doc not found/)
			expect((await instance.listDocs()).map((row) => row.id)).not.toContain(SHARED_ID)
		})
	})

	it('edits a shared section as core with its layers, and folds an edit into its layers', async () => {
		await runInDurableObject(room(), async (instance: DocumentRoom) => {
			await instance.ready
			const facet = await instance
				.createCapability(`member@${ORG}`)
				.openDoc({ docId: LAYERED_ID }, makeFacetCb().stub)
			const client = makeClientSink()
			await subscribeBody(facet, client)
			// Core's blocks arrive marked core's: the editor locks them.
			const opened = bodyFromRoot(client.synced.doc.get(''))
			expect(opened.content?.map((n) => n.attrs?.layer)).toEqual(['core', 'core'])
			// The pathway adds a block after core's list item.
			client.synced.doc.transact(() => {
				hydrateRoot(client.synced.doc.get(''), {
					...opened,
					content: [
						...(opened.content ?? []),
						{
							type: 'paragraph',
							attrs: { blockId: 'blk_pathway_own' },
							content: [{ type: 'text', text: 'Added by the pathway' }],
						},
					],
				})
			})
			const deadline = Date.now() + 5000
			let row: typeof schema.sections.$inferSelect | undefined
			while (Date.now() < deadline) {
				row = (
					await db(env.DB).select().from(schema.sections).where(eq(schema.sections.id, LAYERED_ID))
				)[0]
				if (row?.layersJson) break
				await sleep(100)
			}
			// Only what the pathway did is stored: no core words, no body of its own.
			expect(row?.bodyJson ?? null).toBeNull()
			expect(row?.layersJson?.omitted).toEqual([])
			expect(row?.layersJson?.copies).toEqual([])
			expect(row?.layersJson?.inserts.map((i) => [i.parent, i.after, i.nodes.map(plain)])).toEqual([
				[null, 'blk_core_item', ['Added by the pathway']],
			])
			expect(JSON.stringify(row?.layersJson)).not.toContain('Everyone should be offered')
		})
	})

	it('folds a live edit back into D1', async () => {
		await runInDurableObject(room(), async (instance: DocumentRoom) => {
			await instance.ready
			const facet = await instance
				.createCapability(`member@${ORG}`)
				.openDoc({ docId: OWNED_ID }, makeFacetCb().stub)
			const client = makeClientSink()
			await subscribeBody(facet, client)
			// A client-side edit: a paragraph inserted at the top of the body.
			client.synced.doc.transact(() => {
				hydrateRoot(client.synced.doc.get(''), {
					type: 'doc',
					content: [
						{ type: 'paragraph', content: [{ type: 'text', text: 'Appended by the test' }] },
					],
				})
			})
			// The projection debounce is 300 ms; the fold follows it.
			const deadline = Date.now() + 5000
			let stored: JsonNode | null = null
			while (Date.now() < deadline) {
				stored = await storedBody(OWNED_ID)
				if (stored && plain(stored).includes('Appended by the test')) break
				await new Promise((resolve) => setTimeout(resolve, 100))
			}
			expect(stored && plain(stored)).toContain('Appended by the test')
			expect(stored && plain(stored)).toContain('Refer promptly')
			expect(stored?.content?.[0]?.type).toBe('paragraph')
		})
	})

	it('a row rewritten behind the room (a reseed) wins: the live doc re-hydrates from it', async () => {
		const reseeded: JsonNode = {
			type: 'doc',
			content: [
				{
					type: 'box',
					attrs: { kind: 'callout', icon: '', family: 'info' },
					content: [
						{ type: 'paragraph', content: [{ type: 'text', text: 'Reseeded by the test' }] },
					],
				},
			],
		}
		await sleep(20)
		await db(env.DB)
			.update(schema.sections)
			.set({ bodyJson: reseeded, updatedAt: new Date() })
			.where(eq(schema.sections.id, OWNED_ID))
		await runInDurableObject(room(), async (instance: DocumentRoom) => {
			await instance.ready
			// The fold finds the row newer than anything this room wrote: it yields.
			const normalised = jsonOf(parseBody(reseeded))
			const folded = await instance.foldSection(OWNED_ID)
			expect(folded).toEqual(normalised)
			const storedNow = await storedBody(OWNED_ID)
			expect(storedNow && jsonOf(parseBody(storedNow))).toEqual(normalised)
			// A fresh open reads the reseeded body, not the edit the room used to hold.
			const facet = await instance
				.createCapability(`member@${ORG}`)
				.openDoc({ docId: OWNED_ID }, makeFacetCb().stub)
			const client = makeClientSink()
			const subscription = await subscribeBody(facet, client)
			await sleep(800)
			const live = plain(jsonOf(parseBody(await instance.foldSection(OWNED_ID))))
			expect(live).toContain('Reseeded by the test')
			expect(live).not.toContain('Appended by the test')
			const storedAfter = await storedBody(OWNED_ID)
			expect(storedAfter && jsonOf(parseBody(storedAfter))).toEqual(normalised)
			subscription[Symbol.dispose]()
			facet[Symbol.dispose]()
		})
	})

	it('opening a section the room holds reconciles it with a row rewritten since (no fold in between)', async () => {
		const reseeded: JsonNode = {
			type: 'doc',
			content: [
				{ type: 'paragraph', content: [{ type: 'text', text: 'Reseeded again by the test' }] },
			],
		}
		await sleep(20)
		await db(env.DB)
			.update(schema.sections)
			.set({ bodyJson: reseeded, updatedAt: new Date() })
			.where(eq(schema.sections.id, OWNED_ID))
		await runInDurableObject(room(), async (instance: DocumentRoom) => {
			await instance.ready
			// No fold, no edit: the open alone must bring the live body to the row's.
			const facet = await instance
				.createCapability(`member@${ORG}`)
				.openDoc({ docId: OWNED_ID }, makeFacetCb().stub)
			const client = makeClientSink()
			const subscription = await subscribeBody(facet, client)
			await sleep(800)
			const live = plain(bodyFromRoot(client.synced.doc.get('')))
			expect(live).toContain('Reseeded again by the test')
			expect(live).not.toContain('Reseeded by the test')
			// The row was the truth; the open wrote nothing over it.
			const stored = await storedBody(OWNED_ID)
			expect(stored && jsonOf(parseBody(stored))).toEqual(jsonOf(parseBody(reseeded)))
			subscription[Symbol.dispose]()
			facet[Symbol.dispose]()
		})
	})

	it('a row rewritten behind the room without moving its clock still wins (the legacy seed set none, 5 Nov)', async () => {
		const before = await storedRow(OWNED_ID)
		const rewritten: JsonNode = {
			type: 'doc',
			content: [
				{
					type: 'paragraph',
					content: [{ type: 'text', text: 'Rewritten with the clock unmoved' }],
				},
			],
		}
		await db(env.DB)
			.update(schema.sections)
			.set({ bodyJson: rewritten, updatedAt: before?.updatedAt ?? null })
			.where(eq(schema.sections.id, OWNED_ID))
		await runInDurableObject(room(), async (instance: DocumentRoom) => {
			await instance.ready
			// The clock says nothing moved; what the row holds says it did. The room yields.
			const folded = await instance.foldSection(OWNED_ID)
			expect(folded && plain(folded)).toContain('Rewritten with the clock unmoved')
			const stored = await storedBody(OWNED_ID)
			expect(stored && jsonOf(parseBody(stored))).toEqual(jsonOf(parseBody(rewritten)))
		})
	})

	it('an editor with the section open moves to a row rewritten behind the room, and its next edit folds onto it', async () => {
		await runInDurableObject(room(), async (instance: DocumentRoom) => {
			await instance.ready
			const facet = await instance
				.createCapability(`member@${ORG}`)
				.openDoc({ docId: OWNED_ID }, makeFacetCb().stub)
			const client = makeClientSink()
			const subscription = await subscribeBody(facet, client)
			await sleep(800)
			// A reseed while the editor is open.
			const reseeded: JsonNode = {
				type: 'doc',
				content: [
					{ type: 'paragraph', content: [{ type: 'text', text: 'Reseeded under an open editor' }] },
				],
			}
			await sleep(20)
			await db(env.DB)
				.update(schema.sections)
				.set({ bodyJson: reseeded, updatedAt: new Date() })
				.where(eq(schema.sections.id, OWNED_ID))
			// The room notices at its next fold (a snapshot here; an edit or an open does the
			// same), and the open editor follows it.
			await instance.foldSection(OWNED_ID)
			const shown = () => plain(bodyFromRoot(client.synced.doc.get('')))
			let deadline = Date.now() + 5000
			while (Date.now() < deadline && !shown().includes('Reseeded under an open editor'))
				await sleep(50)
			expect(shown()).toContain('Reseeded under an open editor')
			expect(shown()).not.toContain('Rewritten with the clock unmoved')
			// The editor keeps typing: its edit reaches the row, on top of the reseed.
			client.synced.doc.transact(() => {
				hydrateRoot(client.synced.doc.get(''), {
					type: 'doc',
					content: [
						{ type: 'paragraph', content: [{ type: 'text', text: 'Typed after the reseed' }] },
					],
				})
			})
			let stored: JsonNode | null = null
			deadline = Date.now() + 5000
			while (Date.now() < deadline) {
				stored = await storedBody(OWNED_ID)
				if (stored && plain(stored).includes('Typed after the reseed')) break
				await sleep(100)
			}
			expect(stored && plain(stored)).toContain('Typed after the reseed')
			expect(stored && plain(stored)).toContain('Reseeded under an open editor')
			subscription[Symbol.dispose]()
			facet[Symbol.dispose]()
		})
	})
})
