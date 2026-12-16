import type { JSX } from '@solidjs/web'
import { createSignal, createUniqueId, onSettled, Show } from 'solid-js'
import './table.css'

/** Keep the native table intact, including spans and the edition's column
 * widths. Only a table that actually overflows needs a hint and a tab stop. */
export function TableViewport(props: { children: JSX.Element }) {
	const [wide, setWide] = createSignal(false)
	const hint = createUniqueId()
	let viewport: HTMLDivElement | undefined
	onSettled(() => {
		const host = viewport
		const table = host?.querySelector('table')
		if (!host || !table) return
		const observer = new ResizeObserver(() => setWide(host.scrollWidth > host.clientWidth + 1))
		observer.observe(host)
		observer.observe(table)
		return () => observer.disconnect()
	})
	return (
		<div class="ocp-table">
			<Show when={wide()}>
				<p class="ocp-table-hint" id={hint}>
					<span aria-hidden="true">↔</span> Scroll sideways to see all columns
				</p>
			</Show>
			<div
				ref={(el) => {
					viewport = el
				}}
				class="ocp-table-scroll"
				{...(wide() ? { role: 'region' as const, 'aria-labelledby': hint, tabIndex: 0 } : {})}
			>
				{props.children}
			</div>
		</div>
	)
}
