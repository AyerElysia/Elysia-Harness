/**
 * Entry-to-entry flow overlay. Curves are drawn over the columns in one SVG;
 * only each curve's wide transparent stroke participates in pointer events, so
 * cards keep every click. Geometry is measured from the live DOM because entry
 * anchors depend on independent column scrolling, board scrolling, resizing,
 * and column reorder; CSS cannot express those edges.
 *
 * @module @elysia/context-gate/client/GroupFlowRail
 */

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { GroupBoardFlow } from '../group-board-types.ts'
import css from './GroupBoard.module.css'

/** Geometry exists only in the browser; SSR keeps the effect inert. */
const useFlowLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** One point in the flow layer's coordinate space. */
export interface FlowPoint {
  /** Horizontal offset in CSS pixels. */
  readonly x: number
  /** Vertical offset in CSS pixels. */
  readonly y: number
}

/** One entry's measured facing edges. */
interface EntryAnchor {
  readonly left: number
  readonly right: number
  readonly centreY: number
}

/** One column's measured horizontal bounds. */
interface ColumnBounds {
  readonly left: number
  readonly right: number
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}

/**
 * Build a horizontal cubic curve between two entry anchors.
 * @param from - source anchor.
 * @param to - target anchor.
 * @returns the SVG path data.
 */
export function flowCurve(from: FlowPoint, to: FlowPoint): string {
  const midX = round((from.x + to.x) / 2)
  return `M ${String(round(from.x))} ${String(round(from.y))} C ${String(midX)} ${String(round(from.y))}, ${String(midX)} ${String(round(to.y))}, ${String(round(to.x))} ${String(round(to.y))}`
}

/** Build a short directional marker for a flow whose opposite endpoint is off-screen. */
function shortArrow(from: FlowPoint, to: FlowPoint): string {
  return `M ${String(round(from.x))} ${String(round(from.y))} L ${String(round(to.x))} ${String(round(to.y))}`
}

/** Evaluate the curve near its target to derive the local arrival angle. */
function endAngle(from: FlowPoint, to: FlowPoint): number {
  const midX = (from.x + to.x) / 2
  const t = 0.88
  const inverse = 1 - t
  const nearX = inverse ** 3 * from.x + 3 * inverse ** 2 * t * midX + 3 * inverse * t ** 2 * midX + t ** 3 * to.x
  const nearY = inverse ** 3 * from.y + 3 * inverse ** 2 * t * from.y + 3 * inverse * t ** 2 * to.y + t ** 3 * to.y
  return Math.atan2(to.y - nearY, to.x - nearX)
}

interface PathRow {
  readonly id: string
  readonly kind: GroupBoardFlow['kind']
  readonly d: string
  readonly short: boolean
  readonly end: FlowPoint
  readonly angle: number
}

/** Props of the flow overlay. */
export interface GroupFlowRailProps {
  /** Every flow edge in the snapshot. */
  readonly flows: readonly GroupBoardFlow[]
  /** Changes whenever column order or membership changes, forcing a remeasure. */
  readonly layoutKey: string
  /** Hovered or focused entry, highlighting its curves. */
  readonly activeEntryId?: string | undefined
  /** Hovered curve, highlighting its endpoints. */
  readonly activeFlowId?: string | undefined
  /** Notify the board which curve is hovered. */
  readonly onHoverFlow: (flowId: string | undefined) => void
}

/**
 * Render the flow overlay for one board.
 * @param props - flows, highlight state, and hover callback.
 * @returns the absolutely positioned SVG layer.
 */
export function GroupFlowRail({ flows, layoutKey, activeEntryId, activeFlowId, onHoverFlow }: GroupFlowRailProps): ReactNode {
  const svgRef = useRef<SVGSVGElement>(null)
  const [paths, setPaths] = useState<readonly PathRow[]>([])

  useFlowLayoutEffect(() => {
    const svg = svgRef.current
    const host = svg?.parentElement
    if (svg === null || host === null || host === undefined) return

    let frame = 0
    const measure = (): void => {
      const hostRect = host.getBoundingClientRect()
      const viewportRect = host.parentElement?.getBoundingClientRect() ?? hostRect
      const columns = new Map<string, ColumnBounds>()
      for (const element of host.querySelectorAll<HTMLElement>('[data-column-session]')) {
        const id = element.dataset['columnSession']
        if (id === undefined) continue
        const rect = element.getBoundingClientRect()
        columns.set(id, { left: rect.left - hostRect.left, right: rect.right - hostRect.left })
      }

      const anchors = new Map<string, EntryAnchor>()
      for (const element of host.querySelectorAll<HTMLElement>('[data-entry-id]')) {
        const id = element.dataset['entryId']
        if (id === undefined) continue
        const rect = element.getBoundingClientRect()
        // A column outside the horizontal board viewport cannot be connected to
        // a visible card; the caller falls back to a short directional arrow.
        if (rect.right <= viewportRect.left || rect.left >= viewportRect.right) continue
        // Each feed scrolls independently. An anchor scrolled outside its feed
        // would otherwise draw a curve across the header, dock, or another
        // column, so hide it and clamp a partially visible anchor to the feed
        // edge.
        const feed = element.closest<HTMLElement>('[data-context-gate-feed]')
        let centreY = rect.top + rect.height / 2
        if (feed !== null) {
          const feedRect = feed.getBoundingClientRect()
          if (rect.bottom <= feedRect.top || rect.top >= feedRect.bottom) continue
          centreY = Math.min(Math.max(centreY, feedRect.top), feedRect.bottom)
        }
        anchors.set(id, {
          left: rect.left - hostRect.left,
          right: rect.right - hostRect.left,
          centreY: centreY - hostRect.top,
        })
      }

      const next: PathRow[] = []
      for (const flow of flows) {
        const from = anchors.get(flow.fromEntryId)
        const to = anchors.get(flow.toEntryId)
        if (from !== undefined && to !== undefined) {
          // Connect the facing edges, not card centres: when the target column
          // is to the right, the source's right edge meets the target's left
          // edge; the reverse applies when the target is left.
          const targetRight = to.left >= from.right
          const fromPoint: FlowPoint = { x: targetRight ? from.right : from.left, y: from.centreY }
          const toPoint: FlowPoint = { x: targetRight ? to.left : to.right, y: to.centreY }
          next.push({
            id: flow.id,
            kind: flow.kind,
            d: flowCurve(fromPoint, toPoint),
            short: false,
            end: toPoint,
            angle: endAngle(fromPoint, toPoint),
          })
          continue
        }

        // One endpoint is off-screen or paged out. Keep a small arrow at the
        // visible side so the direction of the flow still reads.
        const fromColumn = columns.get(flow.fromSessionId)
        const toColumn = columns.get(flow.toSessionId)
        if (fromColumn === undefined || toColumn === undefined) continue
        const direction = toColumn.left > fromColumn.left ? 1 : -1
        if (from !== undefined) {
          const startX = direction > 0 ? from.right : from.left
          const end: FlowPoint = { x: startX + direction * 18, y: from.centreY }
          next.push({
            id: flow.id,
            kind: flow.kind,
            d: shortArrow({ x: startX, y: from.centreY }, end),
            short: true,
            end,
            angle: direction > 0 ? 0 : Math.PI,
          })
        } else if (to !== undefined) {
          const endX = direction > 0 ? to.left : to.right
          const end: FlowPoint = { x: endX, y: to.centreY }
          next.push({
            id: flow.id,
            kind: flow.kind,
            d: shortArrow({ x: endX - direction * 18, y: to.centreY }, end),
            short: true,
            end,
            angle: direction > 0 ? 0 : Math.PI,
          })
        }
      }
      setPaths(next)
    }
    const schedule = (): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    }

    measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule)
    observer?.observe(host)
    // A live refresh replaces entry rows without changing column order; without
    // this observer existing curves would keep pointing at the old card
    // positions until the next scroll or resize.
    const mutations = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(schedule)
    mutations?.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-entry-id'] })
    host.addEventListener('scroll', schedule, true)
    window.addEventListener('resize', schedule)
    // Column reorder animates transforms; a settle pass keeps curves on the
    // final positions after the short glide.
    const settle = setTimeout(measure, 260)
    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
      mutations?.disconnect()
      host.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', schedule)
      clearTimeout(settle)
    }
  }, [flows, layoutKey])

  const entryFlowIds = activeEntryId === undefined
    ? undefined
    : new Set(flows.filter(flow => flow.fromEntryId === activeEntryId || flow.toEntryId === activeEntryId).map(flow => flow.id))

  return (
    <svg ref={svgRef} className={css.flowLayer} aria-hidden="true" data-context-gate-flows>
      {paths.map(path => {
        const active = path.id === activeFlowId || entryFlowIds?.has(path.id) === true
        const className = [
          css.flow,
          path.short ? css.flowShort : '',
          active ? css.flowActive : '',
        ].filter(Boolean).join(' ')
        return (
          <g key={path.id}>
            <path
              className={className}
              data-flow-kind={path.kind}
              d={path.d}
            />
            <path
              className={css.flowHit}
              d={path.d}
              onPointerEnter={() => { onHoverFlow(path.id) }}
              onPointerLeave={() => { onHoverFlow(undefined) }}
            />
            <g transform={'translate(' + String(path.end.x) + ' ' + String(path.end.y) + ') rotate(' + String(path.angle * 180 / Math.PI) + ')'}>
              <path className={css.flowArrow} data-flow-kind={path.kind} d="M0,0 L-8,-4 L-8,4 Z" />
            </g>
          </g>
        )
      })}
    </svg>
  )
}
