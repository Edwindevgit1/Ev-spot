import { cn } from "../../lib/utils";

interface WordmarkProps {
  /** Small bold uppercase line under the name, such as the screen's purpose. */
  label?: string;
  className?: string;
  /** "sm" for compact sign-in screens, "md" for larger ones, "xl" for the landing hero. */
  size?: "sm" | "md" | "xl";
}

/** The EV Spot name in the display style: heavy, uppercase, tightly set. */
export function Wordmark({ label, className, size = "md" }: WordmarkProps) {
  return (
    <div className={cn("text-center", className)}>
      <p
        className={cn(
          "display text-ink",
          size === "sm" && "text-3xl",
          size === "md" && "text-5xl",
          size === "xl" && "text-[clamp(4rem,17vw,11rem)]",
        )}
      >
        EV Spot
      </p>
      {label && <p className="eyebrow mt-1.5 text-primary!">{label}</p>}
    </div>
  );
}
