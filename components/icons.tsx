"use client";

import { Brain, Code2, Cpu, Globe, Sparkles, Telescope, Zap, type LucideIcon } from "lucide-react";
import type { Mode } from "@/lib/catalog";

export const MODE_ICONS: Record<Mode["icon"], LucideIcon> = {
  zap: Zap,
  sparkles: Sparkles,
  brain: Brain,
  code: Code2,
  cpu: Cpu,
  globe: Globe,
  telescope: Telescope,
};
