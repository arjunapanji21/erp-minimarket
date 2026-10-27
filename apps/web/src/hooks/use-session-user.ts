import { useEffect, useState } from "react"
import { resolveCurrentRole } from "@/lib/access-control"
import { getSession } from "@/lib/auth"

function readSessionUser() {
  const session = getSession()
  return {
    name: session?.name ?? "Pengguna",
    email: session?.email ?? "",
    role: resolveCurrentRole(session) ?? "",
  }
}

export function useSessionUser() {
  const [user, setUser] = useState(readSessionUser)

  useEffect(() => {
    const sync = () => setUser(readSessionUser())
    window.addEventListener("starter:session", sync)
    window.addEventListener("starter:roles-changed", sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener("starter:session", sync)
      window.removeEventListener("starter:roles-changed", sync)
      window.removeEventListener("storage", sync)
    }
  }, [])

  return user
}
