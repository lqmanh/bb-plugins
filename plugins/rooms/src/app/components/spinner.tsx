import { experimental_Icon as Icon } from "@get-bb/plugin-sdk/app";

import { cn } from "../lib/utils";
import { Button } from "./ui/button";

export function Spinner({ label, className }: { label: string; className: string }) {
  return (
    <span role="status" aria-label={label} className="shrink-0 text-subtle-foreground">
      <Icon name="Spinner" aria-hidden className={cn("bb-motion-spin", className)} />
    </span>
  );
}

export function CenteredSpinner() {
  return (
    <div className="flex h-full items-center justify-center">
      <Spinner label="Loading" className="size-5" />
    </div>
  );
}

type LoadErrorProps = { message: string; onRetry: () => void };
export function LoadError({ message, onRetry }: LoadErrorProps) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center">
      <p role="alert" className="text-sm text-destructive-text">
        {message}
      </p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}
