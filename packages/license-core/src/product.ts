/**
 * Product id embedded in every LIC1 key. Desktop (web/Tauri) and mobile must use the same
 * value, otherwise a key issued for the desktop product fails with `wrong-product` on mobile.
 * The API sidecar (backends/api/src/licensing/license-enforcement.service.ts) keeps its own
 * copy because it does not depend on this package — keep them in sync.
 */
export const LICENSE_PRODUCT_ID = 'offline-app-starter'
