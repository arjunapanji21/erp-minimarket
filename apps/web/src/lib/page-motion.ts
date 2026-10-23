export const easeOut = [0.22, 1, 0.36, 1] as const

/**
 * Desktop shell entrance:
 * 1) Sidebar chrome fully settles
 * 2) Then the rounded content wrapper (SidebarInset / rounded-tl-xl)
 */
export const entrance = {
  sidebarDuration: 0.9,
  /** Wait until sidebar is nearly done before inset starts */
  contentDelay: 0.75,
  contentDuration: 0.85,
} as const

export const SHELL_ENTRANCE_KEY = "starter.shellEntranceDone"

export function motionTransition(
  duration: number,
  reducedMotion: boolean,
  delay = 0,
) {
  if (reducedMotion) {
    return { duration: 0, delay: 0 }
  }
  return { duration, ease: easeOut, delay }
}
