import { BookOpen, Compass, Info, Workflow } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export interface Place {
  label: string;
  // What the open bar says, when it has room for more.
  wideLabel?: string;
  icon: LucideIcon;
  to: string;
  // Every address under it counts as being there.
  section?: string;
  external?: boolean;
  bottom?: boolean;
}

// The places in the bar, in order. Each page adds itself here.
export const places: Place[] = [
  { label: 'Explore', icon: Compass, to: '/explore/tools', section: '/explore' },
  { label: 'Builder', wideLabel: 'Workflow Builder', icon: Workflow, to: '/build' },
  { label: 'About', icon: Info, to: '/about', bottom: true },
  { label: 'Tutorials', icon: BookOpen, to: 'https://home.biochef.app/workflows/#tutorials', external: true, bottom: true },
];
