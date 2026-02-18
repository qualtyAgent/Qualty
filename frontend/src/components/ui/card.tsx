import type * as React from "react";

import { cn } from "@/lib/utils";

function Card({ className, ...props }: React.ComponentProps<"div">): React.ReactElement {
  return (
    <div
      data-slot="card"
      className={cn(
        "rounded-xl border border-white/15 bg-white/8 text-white backdrop-blur-2xl",
        "shadow-[0_24px_80px_-32px_rgba(0,0,0,0.8)]",
        className,
      )}
      {...props}
    />
  );
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">): React.ReactElement {
  return <div data-slot="card-header" className={cn("flex flex-col gap-2 p-6", className)} {...props} />;
}

function CardTitle({ className, ...props }: React.ComponentProps<"h2">): React.ReactElement {
  return (
    <h2
      data-slot="card-title"
      className={cn(
        "font-['Space_Grotesk','Avenir_Next','Segoe_UI',sans-serif] text-4xl leading-tight font-bold",
        className,
      )}
      {...props}
    />
  );
}

function CardDescription({ className, ...props }: React.ComponentProps<"p">): React.ReactElement {
  return <p data-slot="card-description" className={cn("text-sm text-white/70", className)} {...props} />;
}

function CardContent({ className, ...props }: React.ComponentProps<"div">): React.ReactElement {
  return <div data-slot="card-content" className={cn("px-6 pb-6", className)} {...props} />;
}

export { Card, CardContent, CardDescription, CardHeader, CardTitle };
