import React from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'mint' | 'destructive';
export type ButtonSize = 'md' | 'sm' | 'icon';

const BASE_CLASSES =
  'rounded-full inline-flex items-center justify-center gap-2 font-heading font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 select-none active:scale-[0.98] disabled:opacity-45 disabled:cursor-not-allowed';

const SIZE_CLASSES: Record<ButtonSize, string> = {
  md: 'h-9 px-4 text-sm',
  sm: 'h-8 px-3.5 text-xs',
  icon: 'h-8 w-8 p-0',
};

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'border-0 bg-[#528BCA] text-white hover:bg-[#4178B6]',
  secondary:
    'border border-slate-900/[0.08] dark:border-white/[0.1] bg-white dark:bg-white/[0.06] text-[#0F172A] dark:text-[#F8FAFC] hover:bg-[#F5F4EF] dark:hover:bg-white/[0.1]',
  mint:
    'border border-[#10B981]/20 bg-[#E8F6F2] dark:bg-[#10B981]/14 text-[#065F46] dark:text-[#6EE7B7] hover:bg-[#D9EFE9] dark:hover:bg-[#10B981]/22',
  destructive:
    'border border-[#ED5353]/25 bg-[#FEF2F2] dark:bg-[#ED5353]/14 text-[#991B1B] dark:text-[#FCA5A5] hover:bg-[#FEE2E2] dark:hover:bg-[#ED5353]/22',
};

/**
 * Shared class-string helper for unified borderless HaruPlate Malaysia pill buttons.
 */
export function buttonClasses(
  variant: ButtonVariant = 'secondary',
  size: ButtonSize = 'md',
  extra = ''
): string {
  return `${BASE_CLASSES} ${SIZE_CLASSES[size]} ${VARIANT_CLASSES[variant]}${extra ? ` ${extra}` : ''}`;
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

/**
 * Unified HaruPlate Malaysia borderless pill Button component.
 * Enforces rounded-full, border-0, soft ambient elevation, and uniform sizing.
 */
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = 'secondary', size = 'md', type = 'button', className = '', ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        className={buttonClasses(variant, size, className)}
        {...props}
      />
    );
  }
);

Button.displayName = 'Button';
