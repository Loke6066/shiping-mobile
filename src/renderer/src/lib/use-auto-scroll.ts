import { useEffect, useRef, type RefObject } from 'react'

export const AUTO_SCROLL_SPEEDS = [0.2, 0.4, 0.6, 0.8, 1] as const
export type AutoScrollSpeed = (typeof AUTO_SCROLL_SPEEDS)[number]

/** Base reading speed at 1x, in CSS pixels per second (0.2x = 4 px/sec ultra-slow) */
const BASE_PX_PER_SECOND = 20

export interface AutoScrollOptions {
  /** Hold steady without advancing (e.g. while a new answer card is still waiting for its first line) */
  paused?: boolean
  /** Change this value whenever the viewport jumped to a new answer so carry & anchor reset cleanly */
  resetKey?: number | string
}

/**
 * Smoothly auto-scrolls a ScrollPanel viewport downward when `enabled` is true.
 * Uses fractional-pixel carry accumulation so ultra-slow speeds (like 0.2x = 4px/s)
 * scroll continuously without getting truncated to 0px per animation frame.
 */
export function useAutoScroll(
  viewportRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  speed: number,
  options?: AutoScrollOptions
): void {
  const speedRef = useRef(speed)
  speedRef.current = speed
  const pausedRef = useRef(Boolean(options?.paused))
  pausedRef.current = Boolean(options?.paused)
  const resetKeyRef = useRef<number | string | undefined>(options?.resetKey)
  resetKeyRef.current = options?.resetKey

  useEffect(() => {
    if (!enabled) return
    let rafId: number | null = null
    let lastTime = performance.now()
    let carry = 0
    let lastWrittenTop: number | null = null
    let appliedResetKey = resetKeyRef.current

    const tick = (now: number) => {
      const el = viewportRef.current
      const dt = Math.min(Math.max((now - lastTime) / 1000, 0), 0.1)
      lastTime = now

      if (resetKeyRef.current !== appliedResetKey) {
        appliedResetKey = resetKeyRef.current
        carry = 0
        lastWrittenTop = el ? el.scrollTop : null
      }

      if (el) {
        if (pausedRef.current) {
          carry = 0
          lastWrittenTop = el.scrollTop
        } else {
          // If the user scrolled manually since the last frame, reset fractional carry
          // and continue smoothly from their new position.
          if (lastWrittenTop !== null && Math.abs(el.scrollTop - lastWrittenTop) > 4) {
            carry = 0
          }

          const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
          if (el.scrollTop < maxScroll - 0.5) {
            const pxPerSec = BASE_PX_PER_SECOND * Math.max(0.05, speedRef.current)
            carry += pxPerSec * dt
            if (carry >= 1) {
              const step = Math.floor(carry)
              carry -= step
              el.scrollTop = Math.min(maxScroll, el.scrollTop + step)
            }
          } else {
            carry = 0
          }
          lastWrittenTop = el.scrollTop
        }
      }

      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId)
    }
  }, [viewportRef, enabled])
}
