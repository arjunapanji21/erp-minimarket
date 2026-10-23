import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from '@/providers/theme-provider'
import { useState, type ReactNode } from 'react'
import { BrowserRouter } from 'react-router-dom'
import { BrandingFaviconSync } from '@/components/branding-favicon-sync'
import { ThemeColorSync } from '@/components/theme-color-sync'
import { ThemedToaster } from "@/components/themed-toaster"
import { TooltipProvider } from "@starter/ui/tooltip"
import { DirectionProvider } from '@/context/direction-provider'
import { LayoutProvider } from '@/context/layout-provider'
import { LanguageProvider } from '@/lib/i18n'

export function AppProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            retry: 1,
          },
        },
      }),
  )

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
        <ThemeColorSync />
        <BrandingFaviconSync />
        <DirectionProvider>
          <LayoutProvider>
            <TooltipProvider>
              <LanguageProvider>
              <BrowserRouter>
                {children}
                <ThemedToaster />
              </BrowserRouter>
              </LanguageProvider>
            </TooltipProvider>
          </LayoutProvider>
        </DirectionProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
}

