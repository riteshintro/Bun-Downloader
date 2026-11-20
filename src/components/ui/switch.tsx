import { cn } from "cn"

// An on/off switch with the app's outlined look. Name it with `label`, or wrap it in a <label>.
function Switch({ checked, onCheckedChange, label, className }: {
  checked: boolean
  onCheckedChange: (on: boolean) => void
  label?: string
  className?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "relative h-7 w-12 shrink-0 rounded-full border-2 border-input outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
        checked ? "bg-primary" : "bg-border",
        className
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute top-[3px] size-[18px] rounded-full border-2 border-input bg-white transition-[left]",
          checked ? "left-[23px]" : "left-[3px]"
        )}
      />
    </button>
  )
}

export { Switch }
