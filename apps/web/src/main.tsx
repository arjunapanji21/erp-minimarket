/**
 * Entry tipis: siapkan penyimpanan IndexedDB (data besar) SEBELUM modul store
 * mana pun membaca localStorage, lalu muat aplikasi (code-split).
 */
import { initBigStorage } from '@/lib/big-storage'

void initBigStorage()
  .catch(() => false)
  .then(() => import('./app-main'))
