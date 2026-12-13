// Inventory definitions safe for both server and browser code.

// Same categories as Xilnex, so both systems read alike.
export const INV_CATEGORIES = [
  { key: 'bur', label: 'Bur', ico: '🌀' },
  { key: 'orthodontics', label: 'Orthodontics', ico: '😁' },
  { key: 'rct', label: 'RCT', ico: '🦷' },
  { key: 'instruments', label: 'Instruments', ico: '🔧' },
  { key: 'fmcg_general', label: 'FMCG (General)', ico: '📦' },
  { key: 'filling', label: 'Filling', ico: '🪥' },
  { key: 'fmcg_disposable', label: 'FMCG (Disposable)', ico: '🧤' },
  { key: 'product', label: 'Product', ico: '🛍️' },
  { key: 'crown_bridge', label: 'Crown and Bridge', ico: '👑' },
  { key: 'clinic_asset', label: 'Clinic Asset', ico: '🏥' },
  { key: 'fmcg_material', label: 'FMCG (Material)', ico: '🧪' },
  { key: 'medicine', label: 'Medicine', ico: '💊' },
  { key: 'whitening', label: 'Whitening', ico: '✨' },
] as const
export const DEFAULT_CATEGORY = 'fmcg_general'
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
