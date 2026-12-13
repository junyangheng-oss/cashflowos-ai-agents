// HQ supply chain — shared by server and browser code.
// Branches send purchase orders to HQ; HQ packs a delivery order (DO), then bills an invoice.
// Branches pay cost; outside clinics pay cost + their markup (default 5%).

export type OrderLine = { item_id: number; qty: number; delivered?: number }
export type DoBatch = { batch_no: string | null; expiry: string | null; qty: number }
export type DoLine = { item_id: number; qty: number; batches?: DoBatch[] }
export type InvLine = { item_id: number; name: string; unit: string; qty: number; unit_cost: number; unit_price: number }

export type Customer = { id: number; name: string; reg_no: string | null; phone: string | null; email: string | null; address: string | null; markup_pct: number; active: boolean; notes: string | null }
export type Order = {
  id: number; buyer_type: 'branch' | 'customer'; branch: string | null; customer_id: number | null; status: string
  lines: OrderLine[]; notes: string | null; hq_note: string | null; requested_by: string | null; accepted_by: string | null; created_at: string
}
export type Do = {
  id: number; order_id: number; buyer_type: 'branch' | 'customer'; branch: string | null; customer_id: number | null; status: string
  lines: DoLine[]; notes: string | null; created_by: string | null; dispatched_by: string | null; dispatched_at: string | null
  received_by: string | null; received_at: string | null; created_at: string
}
export type Invoice = {
  id: number; do_id: number; buyer_type: 'branch' | 'customer'; branch: string | null; customer_id: number | null
  lines: InvLine[]; markup_pct: number; total: number; status: string; due_date: string | null; notes: string | null
  issued_by: string | null; paid_at: string | null; paid_by: string | null; created_at: string
}

// Company details printed on documents. Key = branch code (HQ, CHERAS, …).
export type Company = { name?: string; reg_no?: string; address?: string; phone?: string; email?: string; bank?: string }
export type Companies = Record<string, Company>

const pad = (id: number) => String(id).padStart(4, '0')
export const orderNo = (o: { id: number; buyer_type: string }) => `${o.buyer_type === 'customer' ? 'SO' : 'BPO'}-${pad(o.id)}`
export const doNo = (id: number) => `DO-${pad(id)}`
export const invNo = (id: number) => `INV-${pad(id)}`

export const ORDER_STATUS: Record<string, { label: string; pill: string }> = {
  submitted: { label: 'Waiting for HQ', pill: 'pending' },
  accepted: { label: 'HQ packing', pill: 'open' },
  part_delivered: { label: 'Part sent', pill: 'open' },
  delivered: { label: 'Fully sent', pill: 'done' },
  cancelled: { label: 'Cancelled', pill: 'lost' },
}
export const DO_STATUS: Record<string, { label: string; pill: string }> = {
  draft: { label: 'Packing', pill: 'pending' },
  dispatched: { label: 'On the way', pill: 'open' },
  received: { label: 'Received', pill: 'done' },
  cancelled: { label: 'Cancelled', pill: 'lost' },
}
export const INV_STATUS: Record<string, { label: string; pill: string }> = {
  unpaid: { label: 'Unpaid', pill: 'pending' },
  paid: { label: 'Paid', pill: 'done' },
  void: { label: 'Void', pill: 'lost' },
}

export const DEFAULT_MARKUP = 5
export const round2 = (x: number) => Math.round(x * 100) / 100
// Selling price for one unit: branches pay cost; outside clinics pay cost + markup %.
export const unitPrice = (cost: number, buyerType: string, markupPct: number) =>
  round2(buyerType === 'customer' ? cost * (1 + markupPct / 100) : cost)
