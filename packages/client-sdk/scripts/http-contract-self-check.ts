/**
 * Contract suite melawan @starter/api (NestJS) yang sedang berjalan:
 *   API_BASE_URL=http://127.0.0.1:8787 node scripts/http-contract-self-check.ts
 */
import { createErpClient, runRepositoryContractTests, type ContractTestEntity } from "../src/index.ts"

const baseUrl = process.env.API_BASE_URL ?? "http://127.0.0.1:8787"

const health = await fetch(`${baseUrl}/health`)
if (!health.ok) throw new Error(`API tidak sehat di ${baseUrl}: HTTP ${health.status}`)

const client = createErpClient({
  backend: "http",
  apiBaseUrl: baseUrl,
  deviceId: "http-contract-test",
})
// Nama koleksi unik per larian agar database uji tidak saling mencemari.
const collection = `contract-test-${Date.now()}`
await runRepositoryContractTests(() => client.collection<ContractTestEntity>(collection))

console.log(`http-contract-self-check: OK (NestJS @ ${baseUrl} patuh kontrak repository)`)
