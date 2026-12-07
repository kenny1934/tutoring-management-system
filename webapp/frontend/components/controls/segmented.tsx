"use client";

/**
 * A choice between two to four options, shown side by side, such as "Book
 * directly" or "Propose to tutor", or List, Week and Month. The chosen one is
 * raised onto a white face with an oak edge. Each option can carry an icon,
 * coloured when the options are statuses.
 */
import * as React from "react";
import { motion, useReducedMotion } from "framer-motion";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SegmentedOption<T extends string> {
  value: T;
  label: React.ReactNode;
  icon?: LucideIcon;
  iconClassName?: string;
  /** Shown on hover, for an option whose label is short. */
  title?: string;
  disabled?: boolean;
}

export interface SegmentedProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** What the choice is about, read out by screen readers. */
  label: string;
  className?: string;
  appearance?: "default" | "expressive";
  /** Height of an expressive view selector. */
  size?: "sm" | "md";
}

export const segmentedSelectionSpring = { type: "spring", stiffness: 270, damping: 27 } as const;

type ShapePosition = { selected: boolean; first: boolean; last: boolean; radius: number };
const trackClasses = "inline-flex gap-0.5 bg-tint p-0.5";
const optionClasses = "inline-flex items-center whitespace-nowrap font-medium";
const expressiveSizes = {
  sm: { option: "h-7 gap-1 px-2 text-xs", icon: "h-3.5 w-3.5", radius: 14 },
  md: { option: "h-9 gap-2 px-3 text-sm", icon: "h-4 w-4", radius: 18 },
};

function shapeGeometry({ selected, first, last, radius }: ShapePosition) {
  const leading = selected ? radius : first ? radius - 3 : 3;
  const trailing = selected ? radius : last ? radius - 3 : 3;
  return {
    top: selected ? 0 : 3,
    bottom: selected ? 0 : 3,
    left: selected ? 0 : 4,
    right: selected ? 0 : 4,
    borderTopLeftRadius: leading,
    borderBottomLeftRadius: leading,
    borderTopRightRadius: trailing,
    borderBottomRightRadius: trailing,
  };
}

/** The backing morphs inside a stationary button or tab. */
export function SegmentedShape(position: ShapePosition) {
  const reducedMotion = useReducedMotion();
  return (
    <motion.span
      aria-hidden="true"
      initial={false}
      animate={shapeGeometry(position)}
      transition={reducedMotion ? { duration: 0 } : segmentedSelectionSpring}
      className={cn("pointer-events-none absolute -z-10", position.selected ? "bg-primary" : "bg-field-fill group-hover:bg-raised-2")}
    />
  );
}

/** Reserve the space and silhouettes of an expressive switch while its panel loads. */
export function SegmentedSkeleton<T extends string>({
  options, value, size = "sm", className, fullWidth = false,
}: Pick<SegmentedProps<T>, "options" | "value" | "size" | "className"> & { fullWidth?: boolean }) {
  const metrics = expressiveSizes[size];
  return (
    <span aria-hidden="true" className={cn(
      trackClasses, "shrink-0 rounded-full animate-pulse motion-reduce:animate-none", fullWidth && "flex w-full", className,
    )}>
      {options.map(({ value: option, label, icon: Icon, iconClassName }, index) => {
        const selected = option === value;
        return (
          <span key={option} className={cn(
            optionClasses, "relative", fullWidth ? "h-10 flex-1 justify-center text-sm" : metrics.option,
          )}>
            <span className={cn("absolute", selected ? "bg-line-strong" : "bg-line")}
              style={shapeGeometry({ selected, first: index === 0, last: index === options.length - 1, radius: fullWidth ? 20 : metrics.radius })} />
            {Icon && <Icon className={cn("invisible shrink-0", metrics.icon, iconClassName)} />}
            <span className="contents invisible">{label}</span>
          </span>
        );
      })}
    </span>
  );
}

export function Segmented<T extends string>({
  options, value, onChange, label, className, appearance = "default", size = "sm",
}: SegmentedProps<T>) {
  const expressive = appearance === "expressive";
  const metrics = expressiveSizes[size];
  return (
    <div role="group" aria-label={label} className={cn(
      trackClasses,
      expressive ? "rounded-full" : "rounded-md border border-line",
      className,
    )}>
      {options.map((option, index) => {
        const Icon = option.icon;
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            title={option.title}
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
            className={cn(
              optionClasses,
              expressive
                ? cn("group isolate rounded-full active:brightness-95", metrics.option)
                : "h-[26px] gap-1.5 rounded px-2.5 text-xs transition-colors",
              // On a touch screen an option takes taps from 8px above and
              // below it too, so the 26px row is easier to hit. The area
              // grows only up and down, so neighbouring options never share it.
              "relative pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2 pointer-coarse:after:content-['']",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
              "disabled:pointer-events-none disabled:opacity-50",
              expressive
                ? on ? "text-primary-foreground" : "text-foreground"
                : on
                  ? "bg-field-fill text-gray-900 ring-1 ring-line-strong dark:text-gray-100"
                  : "text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100",
            )}
          >
            {expressive && (
              <SegmentedShape selected={on} first={index === 0} last={index === options.length - 1} radius={metrics.radius} />
            )}
            {Icon && <Icon className={cn("shrink-0", expressive ? metrics.icon : expressiveSizes.sm.icon, option.iconClassName)} aria-hidden="true" />}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
