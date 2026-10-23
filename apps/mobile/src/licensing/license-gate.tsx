import { useState, type ReactNode } from 'react'
import {
  ActivityIndicator,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useLicense } from './use-license'
import { LICENSE_REASON_MESSAGES } from './messages'

/**
 * Gate aktivasi RN — konsep sama dengan web: tidak bisa ditutup, menampilkan
 * HWID (teks selectable, tekan-lama untuk menyalin), input kunci, dan error
 * spesifik Bahasa Indonesia. Pass-through bila lisensi belum diwajibkan.
 */
export function LicenseGate({ children }: { children: ReactNode }) {
  const { state, enforced, activate, verifying } = useLicense()
  const [keyInput, setKeyInput] = useState('')
  const [error, setError] = useState<string | null>(null)

  if (state.phase === 'loading') {
    return (
      <SafeAreaView style={styles.safe}>
        <ActivityIndicator style={styles.loader} />
        <Text style={styles.muted}>Memeriksa lisensi…</Text>
      </SafeAreaView>
    )
  }
  if (!enforced || state.phase === 'licensed' || state.phase === 'not-configured') {
    return <>{children}</>
  }

  const hwid = state.device?.hwid ?? '-'
  const reasonMessage =
    state.reason === 'device-error'
      ? 'Tidak dapat membaca ID perangkat. Coba mulai ulang aplikasi.'
      : LICENSE_REASON_MESSAGES[state.reason]

  async function onActivate() {
    setError(null)
    const result = await activate(keyInput)
    if (!result.ok) setError(LICENSE_REASON_MESSAGES[result.reason])
  }

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>Aktivasi Diperlukan</Text>
        <Text style={styles.body}>
          Aplikasi ini belum teraktivasi di perangkat ini. Kirim ID Perangkat di bawah ke vendor
          (tekan lama untuk menyalin), lalu tempel Kunci Lisensi yang Anda terima.
        </Text>
        {!state.device?.isSecureSource ? (
          <Text style={styles.devBadge}>Mode DEV — ID perangkat tidak aman untuk produksi</Text>
        ) : null}

        <Text style={styles.label}>ID Perangkat (HWID)</Text>
        <Text selectable style={styles.hwid}>
          {hwid}
        </Text>

        <Text style={styles.label}>Kunci Lisensi</Text>
        <TextInput
          value={keyInput}
          onChangeText={setKeyInput}
          placeholder="LIC1.…"
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
        />
        {error ?? reasonMessage ? <Text style={styles.error}>{error ?? reasonMessage}</Text> : null}

        <Pressable
          onPress={() => void onActivate()}
          disabled={verifying}
          style={[styles.button, verifying && styles.buttonDisabled]}
        >
          <Text style={styles.buttonText}>{verifying ? 'Memverifikasi…' : 'Aktivasi'}</Text>
        </Pressable>

        {state.phase === 'unlicensed' && state.reason !== 'not-found' ? null : null}
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#fafafa' },
  container: { padding: 20, gap: 12 },
  loader: { marginTop: 40 },
  title: { fontSize: 22, fontWeight: '700', color: '#18181b' },
  body: { fontSize: 14, lineHeight: 20, color: '#52525b' },
  muted: { textAlign: 'center', marginTop: 12, color: '#71717a' },
  devBadge: { fontSize: 12, color: '#b45309' },
  label: { fontSize: 13, fontWeight: '600', color: '#27272a', marginTop: 8 },
  hwid: {
    fontFamily: 'monospace',
    fontSize: 12,
    backgroundColor: '#f4f4f5',
    borderRadius: 8,
    padding: 12,
    color: '#18181b',
  },
  input: {
    minHeight: 96,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#d4d4d8',
    borderRadius: 8,
    padding: 12,
    fontFamily: 'monospace',
    fontSize: 12,
    textAlignVertical: 'top',
    backgroundColor: '#fff',
  },
  error: { fontSize: 13, color: '#b91c1c' },
  button: { backgroundColor: '#18181b', borderRadius: 8, paddingVertical: 12, alignItems: 'center' },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: '#fff', fontWeight: '600', fontSize: 14 },
})
