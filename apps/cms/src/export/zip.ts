/**
 * The zip container a Word file is, read and written where the export runs: the Worker
 * (and Node, for the tests) inflate and deflate through the web streams
 * (`DecompressionStream` / `CompressionStream` with 'deflate-raw'), so nothing here needs
 * node:zlib. Stored and deflated entries only, as Word writes them; no zip64.
 */

const toBytes = async (stream: ReadableStream<Uint8Array>): Promise<Uint8Array<ArrayBuffer>> =>
	new Uint8Array(await new Response(stream).arrayBuffer())

const through = (
	bytes: Uint8Array,
	transform: CompressionStream | DecompressionStream,
): Promise<Uint8Array<ArrayBuffer>> =>
	toBytes(new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(transform))

/** The files of a zip archive, by path. */
export async function unzip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	let end = -1
	for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--)
		if (view.getUint32(i, true) === 0x06054b50) {
			end = i
			break
		}
	if (end < 0) throw new Error('not a zip archive: no end-of-central-directory record')
	const count = view.getUint16(end + 10, true)
	let at = view.getUint32(end + 16, true)
	const decoder = new TextDecoder()
	const pending: Promise<[string, Uint8Array]>[] = []
	for (let n = 0; n < count; n++) {
		if (view.getUint32(at, true) !== 0x02014b50) throw new Error('corrupt zip central directory')
		const method = view.getUint16(at + 10, true)
		const compressed = view.getUint32(at + 20, true)
		const nameLength = view.getUint16(at + 28, true)
		const local = view.getUint32(at + 42, true)
		const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength))
		at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
		if (name.endsWith('/')) continue
		if (compressed === 0xffffffff) throw new Error(`zip64 entry not supported: ${name}`)
		const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
		const raw = bytes.subarray(start, start + compressed)
		if (method === 0) pending.push(Promise.resolve([name, raw]))
		else if (method === 8)
			pending.push(through(raw, new DecompressionStream('deflate-raw')).then((b) => [name, b]))
		else throw new Error(`zip method ${method} not supported: ${name}`)
	}
	return new Map(await Promise.all(pending))
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256)
	for (let n = 0; n < 256; n++) {
		let c = n
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
		table[n] = c >>> 0
	}
	return table
})()

function crc32(bytes: Uint8Array): number {
	let c = 0xffffffff
	for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8)
	return (c ^ 0xffffffff) >>> 0
}

/** A zip archive of the files given, in order, each deflated. */
export async function zip(
	files: readonly [string, Uint8Array][],
): Promise<Uint8Array<ArrayBuffer>> {
	const encoder = new TextEncoder()
	const entries = await Promise.all(
		files.map(async ([name, data]) => ({
			name: encoder.encode(name),
			crc: crc32(data),
			size: data.length,
			data: await through(data, new CompressionStream('deflate-raw')),
		})),
	)
	const localSize = entries.reduce((n, e) => n + 30 + e.name.length + e.data.length, 0)
	const centralSize = entries.reduce((n, e) => n + 46 + e.name.length, 0)
	const out = new Uint8Array(localSize + centralSize + 22)
	const view = new DataView(out.buffer)
	let at = 0
	const offsets: number[] = []
	for (const e of entries) {
		offsets.push(at)
		view.setUint32(at, 0x04034b50, true)
		view.setUint16(at + 4, 20, true)
		view.setUint16(at + 6, 0x0800, true) // names are UTF-8
		view.setUint16(at + 8, 8, true)
		view.setUint32(at + 14, e.crc, true)
		view.setUint32(at + 18, e.data.length, true)
		view.setUint32(at + 22, e.size, true)
		view.setUint16(at + 26, e.name.length, true)
		out.set(e.name, at + 30)
		out.set(e.data, at + 30 + e.name.length)
		at += 30 + e.name.length + e.data.length
	}
	const central = at
	entries.forEach((e, i) => {
		view.setUint32(at, 0x02014b50, true)
		view.setUint16(at + 4, 20, true)
		view.setUint16(at + 6, 20, true)
		view.setUint16(at + 8, 0x0800, true)
		view.setUint16(at + 10, 8, true)
		view.setUint32(at + 16, e.crc, true)
		view.setUint32(at + 20, e.data.length, true)
		view.setUint32(at + 24, e.size, true)
		view.setUint16(at + 28, e.name.length, true)
		view.setUint32(at + 42, offsets[i] ?? 0, true)
		out.set(e.name, at + 46)
		at += 46 + e.name.length
	})
	view.setUint32(at, 0x06054b50, true)
	view.setUint16(at + 8, entries.length, true)
	view.setUint16(at + 10, entries.length, true)
	view.setUint32(at + 12, at - central, true)
	view.setUint32(at + 16, central, true)
	return out
}
