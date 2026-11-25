"use client";

// Dropdown menu (docs/design.md 2.3, 8.5, 13.6): Base UI Menu with our tokens — the user menu,
// the language and theme menus of the top bar. Arrow keys move, Enter/Space choose, Escape
// closes and returns focus to the trigger. Items are 40 px below 768 px, 32 px from 768 px.
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { Check } from "lucide-react";

import { cn } from "@/core/lib/utils";

const Menu = MenuPrimitive.Root;
const MenuTrigger = MenuPrimitive.Trigger;
const MenuGroup = MenuPrimitive.Group;
const MenuRadioGroup = MenuPrimitive.RadioGroup;

function MenuContent({
  className,
  align = "end",
  ...props
}: MenuPrimitive.Popup.Props & { align?: MenuPrimitive.Positioner.Props["align"] }) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner className="z-60 outline-none" sideOffset={6} align={align}>
        <MenuPrimitive.Popup
          data-slot="menu"
          className={cn(
            "flex max-h-(--available-height) min-w-48 max-w-[calc(100vw-2rem)] origin-(--transform-origin) flex-col overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md transition-[scale,opacity] duration-180 ease-standard outline-none data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0",
            className,
          )}
          {...props}
        />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

const itemClass =
  "flex min-h-10 cursor-default items-center gap-2 rounded-md px-2 text-base outline-none select-none data-disabled:opacity-60 data-highlighted:bg-accent data-highlighted:text-accent-foreground md:min-h-8 md:text-sm [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

function MenuItem({ className, ...props }: MenuPrimitive.Item.Props) {
  return <MenuPrimitive.Item className={cn(itemClass, className)} {...props} />;
}

function MenuLinkItem({ className, ...props }: MenuPrimitive.LinkItem.Props) {
  return <MenuPrimitive.LinkItem className={cn(itemClass, className)} {...props} />;
}

function MenuRadioItem({ className, children, ...props }: MenuPrimitive.RadioItem.Props) {
  return (
    <MenuPrimitive.RadioItem
      className={cn(itemClass, "grid grid-cols-[1rem_1fr]", className)}
      {...props}
    >
      <MenuPrimitive.RadioItemIndicator className="col-start-1">
        <Check aria-hidden="true" className="size-4" />
      </MenuPrimitive.RadioItemIndicator>
      <span className="col-start-2 flex items-center gap-2">{children}</span>
    </MenuPrimitive.RadioItem>
  );
}

function MenuGroupLabel({ className, ...props }: MenuPrimitive.GroupLabel.Props) {
  return (
    <MenuPrimitive.GroupLabel
      className={cn("px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground", className)}
      {...props}
    />
  );
}

function MenuSeparator({ className, ...props }: MenuPrimitive.Separator.Props) {
  return (
    <MenuPrimitive.Separator className={cn("-mx-1 my-1 h-px bg-border", className)} {...props} />
  );
}

export {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuLinkItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
};
