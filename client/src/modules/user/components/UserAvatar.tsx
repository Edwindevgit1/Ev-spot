import { cn } from "../../../lib/utils";

/** The user's initial on a primary-coloured tile. */
export function UserAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cn("display grid shrink-0 place-items-center bg-primary text-on-primary", className)} aria-hidden>
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}
