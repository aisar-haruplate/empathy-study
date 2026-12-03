import React from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'mint' | 'destructive';
export type ButtonSize = 'md' | 'sm' | 'icon';

const BASE_CLASSES =
  'rounded-full border-0 inline-flex items-center justify-center gap-2 font-heading font-medium whitespace-nowrap cursor-pointer transition-all duration-200 select-none active:scale-[0.98] disabled:opacity-45 disabled:pointer-events-none';

const SIZE_CLASSES: Record<ButtonSize, string> = {
  md: 'h-9 px-4 text-sm',
  sm: 'h-8 px-3.5 text-xs',
  icon: 'h-8 w-8 p-0',
};

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[#528BCA] text-white shadow-[0_2px_10px_rgba(82,139,202,0.32)] hover:bg-[#467BB8]',
  secondary:
    'bg-white dark:bg-white/[0.05] dark:backdrop-blur-xl text-[#1E2421] dark:text-[#F1F5F9] shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_4px_16px_rgba(0,0,0,0.3)] hover:bg-[#F2F5F3] dark:hover:bg-white/[0.09]',
  mint:
    'bg-[#E8F6F2] dark:bg-[#22d3ee]/12 text-[#2F7A6B] dark:text-[#22d3ee] shadow-[0_1px_4px_rgba(79,168,150,0.16)] dark:shadow-[0_0_16px_rgba(34,211,238,0.14)] hover:bg-[#D9EFE9] dark:hover:bg-[#22d3ee]/20',
  destructive:
    'bg-[#FBECEB] dark:bg-[#ef4444]/12 text-[#C85A54] dark:text-[#ef4444] shadow-[0_1px_4px_rgba(217,122,117,0.16)] hover:bg-[#F6DCDA] dark:hover:bg-[#ef4444]/20',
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
