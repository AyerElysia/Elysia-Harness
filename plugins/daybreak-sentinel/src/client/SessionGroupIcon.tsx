/** Sidebar icon of the session-group management page. */
import type { ReactNode } from 'react'

/** A compact group glyph that follows currentColor. */
export function SessionGroupIcon(): ReactNode {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="5" cy="5" r="2.25" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="11" cy="5" r="2.25" stroke="currentColor" strokeWidth="1.2" />
      <path d="M1.8 13c0-2.2 1.45-3.6 3.2-3.6s3.2 1.4 3.2 3.6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M7.8 13c0-2.2 1.45-3.6 3.2-3.6s3.2 1.4 3.2 3.6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}