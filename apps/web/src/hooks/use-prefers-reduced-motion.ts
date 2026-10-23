import * as React from "react"

function getPrefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

export function usePrefersReducedMotion() {
  const [prefersReducedMotion, setPrefersReducedMotion] = React.useState(
    getPrefersReducedMotion,
  )

  React.useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)")
    const onChange = () => {
      setPrefersReducedMotion(getPrefersReducedMotion())
    }
    mediaQuery.addEventListener("change", onChange)
    setPrefersReducedMotion(getPrefersReducedMotion())
    return () => mediaQuery.removeEventListener("change", onChange)
  }, [])

  return prefersReducedMotion
}
