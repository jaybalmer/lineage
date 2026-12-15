// Send It DB branding: their wordmark, set as type (dark letter-spaced "SEND IT"
// and an amber "db"), on their pale blue-grey. Used as the link to a board's
// Send It DB page, so the credit (brief D23) reads as their brand.

import { cn } from "@/lib/utils"

export function SenditWordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-baseline gap-1 leading-none", className)} aria-label="Send It DB">
      <span className="font-extrabold tracking-[0.18em] text-[#111827]">SEND IT</span>
      <span className="font-mono font-bold text-[#B8650F] [text-shadow:0_0_6px_rgba(232,140,40,0.45)]">db</span>
    </span>
  )
}

/** A link button to a board on Send It DB, in their colours. */
export function SenditButton({ href, label = "Board details on", size = "md", className }: {
  href: string
  label?: string
  size?: "sm" | "md"
  className?: string
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title="Opens this board on Send It DB"
      className={cn(
        "inline-flex items-center gap-2 rounded-lg border border-[#B9C8D8] bg-gradient-to-r from-[#DCE6F0] to-[#EEF3F8] text-[#334155] shadow-sm transition hover:border-[#8FA6BE] hover:shadow",
        size === "sm" ? "px-2 py-1 text-[10px]" : "px-3 py-1.5 text-[11px]",
        className,
      )}
    >
      {label && <span className="font-medium">{label}</span>}
      <SenditWordmark className={size === "sm" ? "text-[11px]" : "text-[13px]"} />
      <span aria-hidden className="text-[#64748B]">↗</span>
    </a>
  )
}
