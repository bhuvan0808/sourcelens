import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";

/**
 * DESIGN.md section 6. 10 px radius, 14 px medium, sentence case. `default` is the primary
 * (violet fill, indigo on hover, white text), `outline` a strong border on any surface,
 * `secondary` a raised fill, `ghost` text only, `link` underlined link-coloured text.
 * `destructive` is an outline in the approved error colour: give it a Trash icon and
 * words that name the consequence ("Delete permanently"). One primary button per view. Touch
 * targets grow to 44 px on coarse pointers. A `link` button sits in sentences, so it stays as tall
 * as its text and grows its hit area instead (`::after`: at least 28 px, 44 by 44 px on coarse
 * pointers); nothing around it moves. Focus uses the global ring from globals.css.
 */
const buttonVariants = cva(
  "group/button inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg border border-transparent bg-clip-padding font-sans text-sm font-medium whitespace-nowrap select-none transition-[color,background-color,border-color,box-shadow,translate] duration-150 ease-out active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 data-disabled:pointer-events-none data-disabled:opacity-50 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-xs hover:bg-primary-hover aria-expanded:bg-primary-hover",
        outline:
          "border-border-strong bg-transparent text-foreground hover:bg-hover aria-expanded:bg-hover",
        secondary: "bg-secondary text-secondary-foreground hover:bg-hover aria-expanded:bg-hover",
        ghost: "text-foreground hover:bg-hover aria-expanded:bg-hover",
        destructive:
          "border-status-error bg-transparent text-status-error hover:bg-status-error-soft aria-expanded:bg-status-error-soft",
        link: "text-link underline decoration-1 underline-offset-3 hover:decoration-2",
      },
      size: {
        default:
          "h-9 px-4 pointer-coarse:h-11 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
        xs: "h-7 gap-1 rounded-md px-2.5 text-[0.8125rem] pointer-coarse:h-11 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-3.5",
        sm: "h-8 gap-1.5 px-3 pointer-coarse:h-11 has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5",
        lg: "h-11 px-5 text-[0.9375rem] has-data-[icon=inline-end]:pr-4 has-data-[icon=inline-start]:pl-4",
        icon: "size-9 pointer-coarse:size-11",
        "icon-xs":
          "size-7 rounded-md pointer-coarse:size-11 [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm": "size-8 pointer-coarse:size-11",
        "icon-lg": "size-11",
      },
    },
    compoundVariants: [
      {
        variant: "link",
        className:
          "relative h-auto px-0 after:absolute after:top-1/2 after:left-1/2 after:size-full after:min-h-7 after:-translate-1/2 pointer-coarse:h-auto pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 has-data-[icon=inline-end]:pr-0 has-data-[icon=inline-start]:pl-0",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
