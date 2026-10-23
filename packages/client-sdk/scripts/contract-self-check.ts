/**
 * Jalankan contract suite melawan MemoryAdapter:
 * node scripts/contract-self-check.ts
 */
import { createErpClient, runRepositoryContractTests, type ContractTestEntity } from "../src/index.ts"

const client = createErpClient({ deviceId: "contract-test-device" })
await runRepositoryContractTests(() => client.collection<ContractTestEntity>("contract-test"))

console.log("contract-self-check: OK (MemoryAdapter patuh kontrak repository)")
