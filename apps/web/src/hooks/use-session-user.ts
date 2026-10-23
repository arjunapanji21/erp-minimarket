import { useEffect, useState } from "react"
import { getSession } from "@/lib/auth"

function readSessionUser() {
  const session = getSession()
  return {
    name: session?.name ?? "Demo User",
    email: session?.email ?? "demo@starter.local",
  }
}

export function useSessionUser() {
  const [user, setUser] = useState(readSessionUser)

  useEffect(() => {
    const sync = () => setUser(readSessionUser())
    window.addEventListener("starter:session", sync)
    return () => window.removeEventListener("starter:session", sync)
  }, [])

  return user
}
