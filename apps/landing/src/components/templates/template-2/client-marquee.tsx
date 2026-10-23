"use client"

import { useEffect, useState, type ReactNode } from "react"
import Marquee from "react-fast-marquee"

/**
 * Mount gate for react-fast-marquee (it clones children on the client).
 * SSR + first client paint render the same static row; Marquee mounts after hydrate.
 */
export function ClientMarquee({
  children,
  fallback,
  ...props
}: React.ComponentProps<typeof Marquee> & { fallback?: ReactNode }) {
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  if (!mounted) {
    return (
      <div className="flex overflow-hidden whitespace-nowrap">
        {fallback ?? children}
      </div>
    )
  }

  return <Marquee {...props}>{children}</Marquee>
}
