/**
 * A core section's source in its template's Word file (T-10), as the review page shows it
 * beside the section in place of a PDF page: the heading and the paragraphs, lists, tables
 * and figures Word sets under it, on a white page as Word sets them (words, bold, italic,
 * underline, colours, highlights and shading, raised and lowered text, links, list markers as
 * printed, table spans and fills, the figures the file embeds), with the endnotes and
 * footnotes the section cites. Each paragraph and table row carries its Word id, shown when
 * pointed at, so a reviewer can name exactly which paragraph of the file a doubt is about.
 *
 * Read on demand, one section at a time, from the Word file the worker carries
 * (server/word-source.ts); each section is read once per page.
 */

import type { JSX } from '@solidjs/web'
import { createMemo, Errored, For, Loading, Show } from 'solid-js'
import { type SectionWordSource, sectionWordSource } from '#/server/documents.ts'
import type {
	Block,
	Endnote,
	Figure,
	List,
	Paragraph,
	Table,
	TextRun,
} from '#/template/extract/model.ts'
import { mediaUrl } from '#/template/templates.ts'
import './word-source.css'

const read = new Map<string, Promise<SectionWordSource>>()

/** A section's Word source, read once per page. */
function sourceOf(sectionId: string): Promise<SectionWordSource> {
	let pending = read.get(sectionId)
	if (!pending) {
		pending = sectionWordSource({ data: { sectionId } })
		read.set(sectionId, pending)
		// A failed read is not kept: the next look asks again.
		pending.catch(() => read.delete(sectionId))
	}
	return pending
}

/** Points to CSS pixels. */
const px = (points: number) => Math.round((points * 4) / 3)

/** "Word ¶ 4F2E96CE · OCP - instruction for writer". */
const paragraphTitle = (id: string | undefined, style: string | undefined) =>
	[id ? `Word ¶ ${id}` : null, style ?? null].filter(Boolean).join(' · ') || undefined

export function WordSource(props: { sectionId: string }) {
	const source = createMemo(() => sourceOf(props.sectionId))
	return (
		<Errored
			fallback={(error) => (
				<p class="ocp-word-missing" role="alert">
					The Word file could not be read for this section:{' '}
					{error() instanceof Error ? (error() as Error).message : String(error())}
				</p>
			)}
		>
			<Loading fallback={<p class="ocp-word-missing">Reading the Word file…</p>}>
				<Show
					when={source().section}
					fallback={
						<p class="ocp-word-missing">
							The Word file has no heading for this section ({source().sourceFile}).
						</p>
					}
				>
					{(section) => (
						<article
							class="ocp-word-page"
							aria-label={`As ${source().sourceFile} sets it`}
							data-para-id={section().paraId}
						>
							<div
								class="ocp-word-heading"
								data-level={Math.min(section().level, 4)}
								data-para-id={section().paraId}
								title={paragraphTitle(section().paraId, undefined)}
							>
								<Show when={section().icon}>
									{(icon) => <WordBlock block={icon()} templateKey={source().templateKey} />}
								</Show>
								<Runs runs={section().heading} />
							</div>
							<WordBlocks blocks={section().blocks} templateKey={source().templateKey} />
							<Show when={section().footnotes.length > 0}>
								<section class="ocp-word-notes" aria-label="Footnotes cited here">
									<p class="ocp-word-notes-title">Footnotes</p>
									<For each={section().footnotes}>
										{(note) => (
											<div class="ocp-word-note">
												<sup class="ocp-word-note-label">{note.label}</sup>
												<div>
													<WordBlocks blocks={note.blocks} templateKey={source().templateKey} />
												</div>
											</div>
										)}
									</For>
								</section>
							</Show>
							<Show when={section().endnotes.length > 0}>
								<section class="ocp-word-notes" aria-label="Endnotes cited here">
									<p class="ocp-word-notes-title">Endnotes cited</p>
									<For each={section().endnotes}>{(note) => <EndnoteView note={note} />}</For>
								</section>
							</Show>
						</article>
					)}
				</Show>
			</Loading>
		</Errored>
	)
}

function EndnoteView(props: { note: Endnote }) {
	return (
		<div class="ocp-word-note" title={paragraphTitle(props.note.paraIds?.join(' '), undefined)}>
			<span class="ocp-word-note-label">{props.note.number}.</span>
			<p class="ocp-word-p">
				<Runs runs={props.note.runs} />
			</p>
		</div>
	)
}

function WordBlocks(props: { blocks: Block[]; templateKey: string }) {
	return (
		<For each={props.blocks}>
			{(block) => <WordBlock block={block} templateKey={props.templateKey} />}
		</For>
	)
}

function WordBlock(props: { block: Block; templateKey: string }): JSX.Element {
	const block = props.block
	switch (block.kind) {
		case 'paragraph':
			return <ParagraphView paragraph={block} />
		case 'list':
			return <ListView list={block} templateKey={props.templateKey} />
		case 'table':
			return <TableView table={block} templateKey={props.templateKey} />
		case 'figure':
			return <FigureView figure={block} templateKey={props.templateKey} />
	}
}

function ParagraphView(props: { paragraph: Paragraph }) {
	const p = props.paragraph
	const style: JSX.CSSProperties = {}
	if (p.align !== 'left') style['text-align'] = p.align
	if (p.background) style['background-color'] = p.background
	return (
		<p
			class={{ 'ocp-word-p': true, 'ocp-word-empty': p.runs.length === 0 }}
			style={style}
			data-para-id={p.paraId}
			title={paragraphTitle(p.paraId, p.style)}
		>
			<Runs runs={p.runs} />
		</p>
	)
}

function ListView(props: { list: List; templateKey: string }) {
	return (
		<ul class="ocp-word-list">
			<For each={props.list.items}>
				{(item) => (
					<li class="ocp-word-item">
						<span class="ocp-word-marker" aria-hidden="true">
							{item.label}
						</span>
						<div class="ocp-word-item-body">
							<WordBlocks blocks={item.blocks} templateKey={props.templateKey} />
						</div>
					</li>
				)}
			</For>
		</ul>
	)
}

function TableView(props: { table: Table; templateKey: string }) {
	const cellStyle = (background: string | null): JSX.CSSProperties =>
		background ? { 'background-color': background } : {}
	return (
		<div class="ocp-word-table-wrap">
			<table
				class="ocp-word-table"
				style={props.table.border ? { '--ocp-word-border': props.table.border } : {}}
			>
				<tbody>
					<For each={props.table.rows}>
						{(row) => (
							<tr data-para-id={row.paraId} title={paragraphTitle(row.paraId, undefined)}>
								<For each={row.cells}>
									{(cell) =>
										cell.header ? (
											<th
												colspan={cell.colSpan}
												rowspan={cell.rowSpan}
												style={cellStyle(cell.background)}
											>
												<WordBlocks blocks={cell.blocks} templateKey={props.templateKey} />
											</th>
										) : (
											<td
												colspan={cell.colSpan}
												rowspan={cell.rowSpan}
												style={cellStyle(cell.background)}
											>
												<WordBlocks blocks={cell.blocks} templateKey={props.templateKey} />
											</td>
										)
									}
								</For>
							</tr>
						)}
					</For>
				</tbody>
			</table>
		</div>
	)
}

function FigureView(props: { figure: Figure; templateKey: string }) {
	const f = props.figure
	const width = f.bbox ? px(f.bbox[2] - f.bbox[0]) : undefined
	return (
		<Show
			when={f.media}
			fallback={<span class="ocp-word-figure-missing">[figure: {f.alt || 'no description'}]</span>}
		>
			{(media) => (
				<img
					class="ocp-word-figure"
					src={mediaUrl(props.templateKey, media())}
					alt={f.alt}
					width={width}
					data-para-id={f.paraId}
					title={paragraphTitle(f.paraId, undefined)}
					loading="lazy"
				/>
			)}
		</Show>
	)
}

function Runs(props: { runs: TextRun[] }) {
	return <For each={props.runs}>{(run) => <RunView run={run} />}</For>
}

function RunView(props: { run: TextRun }) {
	const r = props.run
	const style: JSX.CSSProperties = {}
	if (r.bold) style['font-weight'] = '700'
	if (r.italic) style['font-style'] = 'italic'
	if (r.underline) style['text-decoration'] = 'underline'
	if (r.colour && r.colour !== '#000000') style.color = r.colour
	if (r.background) style['background-color'] = r.background
	if (r.size && r.size !== 11) style['font-size'] = `${(r.size / 11).toFixed(3)}em`
	const words = r.superscript ? <sup>{r.text}</sup> : r.subscript ? <sub>{r.text}</sub> : r.text
	const link = r.link
	if (link && 'url' in link)
		return (
			<a href={link.url} target="_blank" rel="noopener noreferrer" style={style}>
				{words}
			</a>
		)
	if (link && 'anchor' in link)
		return (
			<span class="ocp-word-internal" style={style} title={`Links to “${link.anchor}” in the file`}>
				{words}
			</span>
		)
	return <span style={style}>{words}</span>
}
