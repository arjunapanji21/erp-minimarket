import type { ElectricConfig } from './types'

export const DEFAULT_ELECTRIC_URL = 'http://localhost:3000'

export function getElectricConfig(overrides?: Partial<ElectricConfig>): ElectricConfig {
  return {
    url: overrides?.url ?? DEFAULT_ELECTRIC_URL,
    token: overrides?.token,
  }
}

/** Document shape path used by Electric when online. */
export function documentsShapeUrl(config: ElectricConfig = getElectricConfig()) {
  const base = config.url.replace(/\/$/, '')
  return `${base}/v1/shape?table=documents`
}

export function usersShapeUrl(config: ElectricConfig = getElectricConfig()) {
  const base = config.url.replace(/\/$/, '')
  return `${base}/v1/shape?table=users`
}
