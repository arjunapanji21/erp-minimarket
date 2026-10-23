/**
 * Blocking boot script: applies a custom branding favicon from localStorage
 * before first paint when `starter.branding.logoDataUrl` is set.
 */
;(function () {
  try {
    var raw = localStorage.getItem('starter.branding')
    if (!raw) return
    var parsed = JSON.parse(raw)
    var href = parsed && parsed.logoDataUrl
    if (typeof href !== 'string' || href.indexOf('data:image/') !== 0) return
    var link = document.querySelector('link[rel="icon"]')
    if (!link) {
      link = document.createElement('link')
      link.rel = 'icon'
      document.head.appendChild(link)
    }
    link.type = 'image/png'
    link.href = href
  } catch (e) {
    // Ignore boot errors; React BrandingFaviconSync will retry.
  }
})()
