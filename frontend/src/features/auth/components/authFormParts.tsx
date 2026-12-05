export const authFieldClass =
  "h-12 rounded-xl border-line bg-surface pl-11 pr-4 text-[15px] shadow-sm placeholder:text-fg-muted/80 hover:border-line-control focus:border-accent focus:bg-white focus:ring-4 focus:ring-accent/10 dark:bg-surface-raised dark:hover:border-fg-muted/50 dark:focus:bg-surface-raised";

export function ErrorNotice({ message }: { message: string }) {
  return (
    <div
      role="alert"
      aria-live="polite"
      className="flex items-start gap-2.5 rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-3 text-sm text-danger-fg dark:border-danger/80"
    >
      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-danger-soft">
        <span className="text-xs font-bold" aria-hidden="true">
          !
        </span>
      </span>
      <span>{message}</span>
    </div>
  );
}
