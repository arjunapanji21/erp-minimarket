import { SCHEMA_SQL, SEED_DOCUMENTS_SQL, type Document } from '@starter/shared'
import * as SQLite from 'expo-sqlite'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useState } from 'react'
import {
  ActivityIndicator,
  FlatList,
  SafeAreaView,
  StyleSheet,
  Text,
  View,
} from 'react-native'

import { LicenseGate } from './src/licensing/license-gate'

function DocumentsApp() {
  const [docs, setDocs] = useState<Document[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void (async () => {
      try {
        const db = await SQLite.openDatabaseAsync('starter.db')
        await db.execAsync(SCHEMA_SQL)
        const countRow = await db.getFirstAsync<{ c: number }>(
          'SELECT COUNT(*) as c FROM documents',
        )
        if ((countRow?.c ?? 0) === 0) {
          await db.execAsync(SEED_DOCUMENTS_SQL)
        }
        const rows = await db.getAllAsync<Document>(
          `SELECT id, header, type, status, target, "limit" as limit, reviewer
           FROM documents ORDER BY CAST(id AS INTEGER)`,
        )
        setDocs(rows)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to open SQLite')
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="auto" />
      <View style={styles.header}>
        <Text style={styles.title}>Tauri-Expo Kit</Text>
        <Text style={styles.subtitle}>Expo + SQLite + shared schema</Text>
      </View>

      {loading ? (
        <ActivityIndicator style={styles.loader} />
      ) : error ? (
        <Text style={styles.error}>{error}</Text>
      ) : (
        <FlatList
          data={docs}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{item.header}</Text>
              <Text style={styles.meta}>
                {item.type} · {item.status}
              </Text>
              <Text style={styles.meta}>Reviewer: {item.reviewer}</Text>
            </View>
          )}
        />
      )}
    </SafeAreaView>
  )
}

export default function App() {
  return (
    <LicenseGate>
      <DocumentsApp />
    </LicenseGate>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f4f4f5' },
  header: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 8 },
  title: { fontSize: 24, fontWeight: '700', color: '#18181b' },
  subtitle: { marginTop: 4, fontSize: 14, color: '#71717a' },
  loader: { marginTop: 40 },
  error: { margin: 20, color: '#b91c1c' },
  list: { padding: 16, gap: 12 },
  card: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#e4e4e7',
  },
  cardTitle: { fontSize: 16, fontWeight: '600', color: '#18181b' },
  meta: { marginTop: 4, fontSize: 13, color: '#71717a' },
})
