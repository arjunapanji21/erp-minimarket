/**
 * Template 2 GSAP breakpoints.
 * Aligned with Tailwind `md` (768px) so pin/horizontal scrub matches `md:block` layout.
 * Use `prefers-reduced-motion: no-preference` (not `no` — invalid MQ value) so
 * reduced-motion users skip motion setups.
 */
export const T2_MQ = {
  desktop: "(min-width: 768px)",
  mobile: "(max-width: 767px)",
  desktopMotion:
    "(min-width: 768px) and (prefers-reduced-motion: no-preference)",
  mobileMotion:
    "(max-width: 767px) and (prefers-reduced-motion: no-preference)",
  motionOk: "(prefers-reduced-motion: no-preference)",
} as const
