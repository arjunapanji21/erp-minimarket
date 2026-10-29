import { documentsShapeUrl, getElectricConfig, type Document, type SyncStatus } from '@starter/shared'
import { getDb, upsertDocuments } from '@/lib/db'

export async function syncDocumentsFromElectric(): Promise<{
  status: SyncStatus
  count: number
  error?: string
}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { status: 'offline', count: 0 }
  }

  const config = getElectricConfig({
    url: import.meta.env.VITE_ELECTRIC_URL ?? getElectricConfig().url,
  })

  try {
    const url = documentsShapeUrl(config)
    const response = await fetch(`${url}&offset=-1`, {
      headers: config.token ? { Authorization: `Bearer ${config.token}` } : undefined,
    })

    if (!response.ok) {
      return {
        status: 'error',
        count: 0,
        error: `Electric merespons ${response.status}`,
      }
    }

    const payload = (await response.json()) as Array<{
      value?: Document & { limit?: string }
      key?: string
      headers?: { operation?: string }
    }>

    const docs: Document[] = payload
      .filter((row) => row.value && row.headers?.operation !== 'delete')
      .map((row) => {
        const v = row.value!
        return {
          id: String(v.id),
          header: String(v.header),
          type: String(v.type),
          status: String(v.status),
          target: String(v.target),
          limit: String(v.limit ?? (v as { limit: string }).limit),
          reviewer: String(v.reviewer),
        }
      })

    if (docs.length > 0) {
      const database = await getDb()
      upsertDocuments(database, docs)
    }

    return { status: 'online', count: docs.length }
  } catch (error) {
    return {
      status: 'error',
      count: 0,
      error: error instanceof Error ? error.message : 'Sinkron gagal',
    }
  }
}
