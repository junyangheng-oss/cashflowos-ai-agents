// Shared, browser-safe definitions for accounts: the tabs a role can be given,
// the branches, and the permission levels. No secrets here — imported by both
// server code (lib/auth.ts) and client components (nav, admin forms).

export const BRANCHES = [
  { code: 'HQ', name: 'HQ / All branches' },
  { code: 'CHERAS', name: 'Cheras' },
  { code: 'ECO', name: 'Eco Botanic' },
  { code: 'SUTERA', name: 'Sutera' },
  { code: 'PENANG', name: 'Penang' },
  { code: 'KL', name: 'KL (Taman Danau Desa)' },
] as const
export type BranchCode = (typeof BRANCHES)[number]['code']
export const BRANCH_CODES = BRANCHES.map(b => b.code) as string[]
export const branchName = (code: string | null | undefined) =>
  BRANCHES.find(b => b.code === code)?.name ?? (code || '—')

// Branches a staff member can pick when signing up (HQ is assigned by admins).
export const SIGNUP_BRANCHES = BRANCHES.filter(b => b.code !== 'HQ')

export type Level = 'hidden' | 'view' | 'edit'
export const LEVELS: Level[] = ['hidden', 'view', 'edit']
export const LEVEL_LABEL: Record<Level, string> = { hidden: 'Hidden', view: 'View only', edit: 'View + Edit' }

// Every permission-controlled tab. `category` = the records category a tab shows
// (so "edit" on that tab lets you change those rows).
export const TAB_DEFS = [
  { key: 'dashboard', href: '/', label: 'Dashboard', category: null },
  { key: 'cash_in', href: '/cash-in', label: 'Collection', category: 'cash_in' },
  { key: 'cash_out', href: '/cash-out', label: 'Expenditure', category: 'cash_out' },
  { key: 'leads', href: '/leads', label: 'Leads', category: 'lead' },
  { key: 'customers', href: '/customers', label: 'Customers', category: 'customer' },
  { key: 'content', href: '/content', label: 'Content', category: 'content' },
  { key: 'tasks', href: '/tasks', label: 'Tasks', category: 'task' },
  { key: 'approvals', href: '/approvals', label: 'Approvals', category: null },
  { key: 'employees', href: '/employees', label: 'AI Employees', category: null },
  { key: 'vault', href: '/vault', label: 'Vault', category: null },
  { key: 'hr', href: '/hr', label: 'HR', category: null },
  { key: 'inventory', href: '/inventory', label: 'Inventory', category: null },
] as const
export type TabKey = (typeof TAB_DEFS)[number]['key']

export const tabForCategory = (category: string | null) =>
  TAB_DEFS.find(t => t.category === category)?.key ?? null

// Tabs where "View + Edit" means something different from "View only".
export const EDITABLE_TABS: TabKey[] = ['cash_in', 'cash_out', 'leads', 'customers', 'content', 'tasks', 'inventory']

export type Perms = Partial<Record<TabKey, Level>>

export type RoleRow = {
  key: string
  label: string
  sort: number
  all_branches: boolean
  can_approve: boolean
  is_admin: boolean
  perms: Perms
}

// What a logged-in person is allowed to do — computed on the server, passed to
// client components as plain data.
export type Viewer = {
  id: string
  name: string
  email: string
  branch: string
  roleKey: string
  roleLabel: string
  allBranches: boolean
  canApprove: boolean
  isAdmin: boolean
  perms: Perms
}

export function levelOf(perms: Perms, tab: TabKey): Level {
  const l = perms[tab]
  return l === 'view' || l === 'edit' ? l : 'hidden'
}

// Like levelOf, but admins can always open (and edit) the HR and Inventory tabs, so the owner
// never locks themselves out of it. Other roles get HR only if the Admin tab
// switches it on for their role.
export function effectiveLevel(v: Pick<Viewer, 'perms' | 'isAdmin'>, tab: TabKey): Level {
  if ((tab === 'hr' || tab === 'inventory') && v.isAdmin) return 'edit'
  return levelOf(v.perms, tab)
}

// Hrefs of the tabs this person may open (Admin last, for admins).
export function allowedHrefs(v: Pick<Viewer, 'perms' | 'isAdmin'>): string[] {
  const hrefs: string[] = TAB_DEFS.filter(t => effectiveLevel(v, t.key) !== 'hidden').map(t => t.href)
  hrefs.push('/clock') // everyone can clock in/out
  if (v.isAdmin) hrefs.push('/admin')
  return hrefs
}
