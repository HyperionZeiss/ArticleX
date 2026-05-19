"use client";

import type { HTMLProps, ReactNode } from "react";

interface AuroraBackgroundProps extends HTMLProps<HTMLDivElement> {
  children: ReactNode;
  showRadialGradient?: boolean;
}

function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

export const AuroraBackground = ({
  className,
  children,
  showRadialGradient = true,
  ...props
}: AuroraBackgroundProps) => {
  return (
    <div
      className={cn(
        "relative min-h-screen w-full overflow-x-hidden bg-white text-slate-950 transition-colors dark:bg-white",
        className,
      )}
      {...props}
    >
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className={cn(
            `
            [--white:#ffffff] [--black:#000000] [--transparent:transparent]
            [--blue-500:#3b82f6] [--indigo-300:#a5b4fc] [--blue-300:#93c5fd] [--violet-200:#ddd6fe] [--blue-400:#60a5fa]
            [--white-gradient:repeating-linear-gradient(100deg,var(--white)_0%,var(--white)_7%,var(--transparent)_10%,var(--transparent)_12%,var(--white)_16%)]
            [--dark-gradient:repeating-linear-gradient(100deg,var(--black)_0%,var(--black)_7%,var(--transparent)_10%,var(--transparent)_12%,var(--black)_16%)]
            [--aurora:repeating-linear-gradient(100deg,var(--blue-500)_10%,var(--indigo-300)_15%,var(--blue-300)_20%,var(--violet-200)_25%,var(--blue-400)_30%)]
            absolute -inset-[10px] opacity-[0.26] blur-[10px] will-change-transform
            [background-image:var(--white-gradient),var(--aurora)]
            [background-position:50%_50%,50%_50%]
            [background-size:300%,_200%]
            after:absolute after:inset-0 after:content-[""]
            after:animate-aurora after:[background-attachment:fixed]
            after:[background-image:var(--white-gradient),var(--aurora)]
            after:[background-size:200%,_100%]`,
            showRadialGradient &&
              "[mask-image:radial-gradient(ellipse_at_100%_0%,black_10%,var(--transparent)_70%)]",
          )}
        />
      </div>
      <div className="relative z-10 min-h-screen w-full">{children}</div>
    </div>
  );
};
