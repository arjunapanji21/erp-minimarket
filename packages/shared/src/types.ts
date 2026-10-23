export type DocumentStatus = 'Done' | 'In Process' | 'Not Started'

export type Document = {
  id: string
  header: string
  type: string
  status: DocumentStatus | string
  target: string
  limit: string
  reviewer: string
  updated_at?: string
  synced_at?: string | null
}

export type User = {
  id: string
  email: string
  name: string
  avatar_url?: string | null
  created_at?: string
  updated_at?: string
}

export type OutboxOperation = 'insert' | 'update' | 'delete'

export type OutboxItem = {
  id: string
  table_name: string
  row_id: string
  operation: OutboxOperation
  payload: string
  created_at: string
  attempts: number
}

export type SyncStatus = 'online' | 'offline' | 'syncing' | 'error'

export type ElectricConfig = {
  /** Electric HTTP URL, e.g. http://localhost:3000 */
  url: string
  /** Optional auth token for shape requests */
  token?: string
}
