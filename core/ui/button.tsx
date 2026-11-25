// Button (docs/design.md 2.3, 8.2, 13.6): shadcn/ui on Base UI Button, our tokens only.
// Heights: sm 32 px, default 36 px, lg 40 px, icon 36 px; 40 px for every size below 768 px.
import type { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/core/lib/utils";

import { ButtonBase } from "./button-base";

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

type ButtonProps = ButtonPrimitive.Props &
  VariantProps<typeof variants> & {
    /**
     * Keep the focus where it is when the button is pressed with a pointer (default for
     * `type="submit"`). Forms validate a field when it loses the focus (docs/design.md 13.5): if
     * the press took the focus, the field's error would appear under it at mousedown and push the
     * button away before mouseup, and the click would be lost. Keyboard use is unchanged.
     */
    keepFocusOnPress?: boolean;
  };

function Button({
  className,
  variant = "default",
  size = "default",
  keepFocusOnPress,
  ...props
}: ButtonProps) {
  return (
    <ButtonBase
      data-slot="button"
      className={cn(buttonVariants({ variant, size }), className)}
      keepFocusOnPress={keepFocusOnPress ?? props.type === "submit"}
      {...props}
    />
  );
}

export { Button, buttonVariants, type ButtonProps };
