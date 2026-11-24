// Button (docs/design.md 2.3, 8.2, 13.6): shadcn/ui on Base UI Button, our tokens only.
// Heights: sm 32 px, default 36 px, lg 40 px, icon 36 px; 40 px for every size below 768 px.
import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/core/lib/utils";

const variants = cva(
  "group/button inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border border-transparent text-sm font-medium transition-colors duration-120 ease-standard select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 data-disabled:pointer-events-none data-disabled:opacity-50 aria-busy:cursor-progress [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        secondary: "bg-secondary text-secondary-foreground hover:bg-accent",
        outline: "border-input bg-card text-foreground hover:bg-muted",
        ghost: "text-foreground hover:bg-muted",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-10 px-4 md:h-9 md:px-3",
        sm: "h-10 px-3 md:h-8 md:px-2.5",
        lg: "h-10 px-5",
        icon: "size-10 md:size-9 [&_svg:not([class*='size-'])]:size-5 md:[&_svg:not([class*='size-'])]:size-4",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

/**
 * The classes of a button, merged (so a variant's border colour wins over the base's
 * transparent one) — also for links styled as buttons.
 */
function buttonVariants(props?: Parameters<typeof variants>[0]): string {
  return cn(variants(props));
}

type ButtonProps = ButtonPrimitive.Props & VariantProps<typeof variants>;

function Button({ className, variant = "default", size = "default", ...props }: ButtonProps) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { Button, buttonVariants, type ButtonProps };
