import { useEffect, useState } from 'react'
import { Toaster } from 'sonner'

export function AppToaster() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    document.documentElement.classList.contains('dark') ? 'dark' : 'light',
  )

  useEffect(() => {
    const root = document.documentElement
    const observer = new MutationObserver(() => setTheme(root.classList.contains('dark') ? 'dark' : 'light'))
    observer.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  return (
    <Toaster
      theme={theme}
      position="top-right"
      closeButton
      richColors
      toastOptions={{
        classNames: {
          toast: 'font-sans !rounded-xl !border-line !shadow-xl dark:!bg-surface-raised dark:!text-fg',
          description: '!text-fg-muted ',
          actionButton: '!bg-accent-fill !text-on-accent',
          cancelButton: '!bg-subtle !text-fg-muted ',
        },
      }}
    />
  )
}
