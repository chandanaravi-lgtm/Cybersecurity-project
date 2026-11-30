import type { LucideIcon } from 'lucide-react';
import {
  Activity, AppWindow, BarChart3, Bot, BookOpen, ClipboardCheck, ClipboardList, Cpu, Database, FileText, FlaskConical,
  History, KeyRound, LayoutDashboard, LifeBuoy, Mail, ScrollText, Settings2, ShieldAlert, Users,
} from 'lucide-react';
import type { Role } from '../types';

export interface NavItem {
  label: string;
  to: string;
  icon: LucideIcon;
  /** Build phase that delivers the screen. Items from later phases show an honest "not yet available" page. */
  phase: number;
}

export const CURRENT_PHASE = 7;

const HELP: NavItem = { label: 'Help & guidance', to: '/help', icon: LifeBuoy, phase: 1 };

export const NAVIGATION: Record<Role, NavItem[]> = {
  security_tester: [
    { label: 'Overview', to: '/', icon: LayoutDashboard, phase: 1 },
    { label: 'Applications', to: '/applications', icon: AppWindow, phase: 2 },
    { label: 'Security scans', to: '/scans', icon: Activity, phase: 3 },
    { label: 'Test library', to: '/tests', icon: FlaskConical, phase: 3 },
    { label: 'Findings', to: '/findings', icon: ShieldAlert, phase: 5 },
    { label: 'Disclosure test', to: '/disclosure-test', icon: KeyRound, phase: 6 },
    { label: 'RAG security', to: '/rag', icon: Database, phase: 6 },
    { label: 'Agent safety', to: '/agents', icon: Bot, phase: 6 },
    { label: 'Benchmarks', to: '/benchmarks', icon: BarChart3, phase: 5 },
    { label: 'Reports', to: '/reports', icon: FileText, phase: 5 },
    { label: 'Scan history', to: '/history', icon: History, phase: 3 },
    HELP,
  ],
  security_reviewer: [
    { label: 'Review overview', to: '/', icon: LayoutDashboard, phase: 1 },
    { label: 'Review queue', to: '/review', icon: ClipboardList, phase: 5 },
    { label: 'Assessments', to: '/scans', icon: Activity, phase: 3 },
    { label: 'Assigned findings', to: '/review/assigned', icon: ShieldAlert, phase: 5 },
    { label: 'Reviewed findings', to: '/review/reviewed', icon: ClipboardCheck, phase: 5 },
    { label: 'Disclosure test', to: '/disclosure-test', icon: KeyRound, phase: 6 },
    { label: 'RAG security', to: '/rag', icon: Database, phase: 6 },
    { label: 'Agent safety', to: '/agents', icon: Bot, phase: 6 },
    { label: 'Review history', to: '/review/history', icon: History, phase: 5 },
    { label: 'Reports', to: '/reports', icon: FileText, phase: 5 },
    HELP,
  ],
  administrator: [
    { label: 'Admin overview', to: '/', icon: LayoutDashboard, phase: 1 },
    { label: 'Users & roles', to: '/admin/users', icon: Users, phase: 1 },
    { label: 'Applications', to: '/applications', icon: AppWindow, phase: 2 },
    { label: 'Model providers', to: '/admin/providers', icon: Cpu, phase: 2 },
    { label: 'Test library', to: '/tests', icon: BookOpen, phase: 3 },
    { label: 'Security scans', to: '/scans', icon: Activity, phase: 3 },
    { label: 'Findings', to: '/findings', icon: ShieldAlert, phase: 5 },
    { label: 'Disclosure test', to: '/disclosure-test', icon: KeyRound, phase: 6 },
    { label: 'RAG security', to: '/rag', icon: Database, phase: 6 },
    { label: 'Agent safety', to: '/agents', icon: Bot, phase: 6 },
    { label: 'Reports', to: '/reports', icon: FileText, phase: 5 },
    { label: 'Platform settings', to: '/admin/settings', icon: Settings2, phase: 2 },
    { label: 'Audit logs', to: '/admin/audit', icon: ScrollText, phase: 1 },
    { label: 'Email delivery', to: '/admin/outbox', icon: Mail, phase: 1 },
    HELP,
  ],
};

export function navFor(role: Role): NavItem[] {
  return NAVIGATION[role] ?? [];
}

export function findNavItem(role: Role, path: string): NavItem | undefined {
  const items = navFor(role);
  return items.find((i) => i.to === path) ?? items.filter((i) => i.to !== '/' && path.startsWith(i.to)).sort((a, b) => b.to.length - a.to.length)[0];
}
