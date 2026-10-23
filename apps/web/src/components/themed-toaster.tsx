import { Toaster } from "@starter/ui/sonner"
import { useTheme } from "@/providers/theme-provider"

export function ThemedToaster() {
  const { theme = "system" } = useTheme()
  return <Toaster theme={theme as "system" | "light" | "dark"} />
}
