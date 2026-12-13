// Inventory definitions safe for both server and browser code.

export const INV_CATEGORIES = [
  { key: 'consumable', label: 'Consumables', ico: '🧤' },
  { key: 'medicine', label: 'Medicines', ico: '💊' },
  { key: 'equipment', label: 'Equipment parts', ico: '🔧' },
  { key: 'product', label: 'Products sold', ico: '🪥' },
] as const
export type InvCategory = (typeof INV_CATEGORIES)[number]['key']
export const catLabel = (k: string) => INV_CATEGORIES.find(c => c.key === k)?.label ?? k

export const UNITS = ['pcs', 'box', 'pack', 'bottle', 'tube', 'syringe', 'cartridge', 'carpule', 'roll', 'pair', 'set', 'kit', 'ml', 'g'] as const

export const MOVE_LABEL: Record<string, string> = {
  receive: 'Received',
  use: 'Used',
  sell: 'Sold',
  transfer_out: 'Sent out',
  transfer_in: 'Transferred in',
  count: 'Stock count fix',
  write_off: 'Written off',
  adjust: 'Adjusted',
}

export const PO_STATUS: Record<string, { label: string; pill: string }> = {
  pending: { label: 'Waiting approval', pill: 'pending' },
  approved: { label: 'Approved', pill: 'approved' },
  ordered: { label: 'Ordered', pill: 'open' },
  received: { label: 'Received', pill: 'done' },
  cancelled: { label: 'Cancelled', pill: 'lost' },
}

export type PoLine = { item_id: number; qty: number; unit_cost: number; received?: number }
export const poNo = (id: number) => `PO-${String(id).padStart(4, '0')}`

// How soon is "expiring soon" (days).
export const EXPIRY_WARN_DAYS = 90
