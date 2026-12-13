import 'server-only'
import { supabase, supabaseConfigured } from './supabase'
import { allRows } from './inventory'
import { getSetting } from './brief'
import type { Companies, Customer, Do, Invoice, Order } from './inv-orders-types'

// Loads the HQ supply chain. Returns ready=false until supabase/inv-orders.sql has been run.
export type OrdersData = { ready: boolean; customers: Customer[]; orders: Order[]; dos: Do[]; invoices: Invoice[]; companies: Companies }

const num = (v: unknown) => (v == null ? 0 : Number(v))

export async function getOrders(): Promise<OrdersData> {
  const empty: OrdersData = { ready: false, customers: [], orders: [], dos: [], invoices: [], companies: {} }
  if (!supabaseConfigured) return empty
  const [cu, or, dl, iv, co] = await Promise.all([
    supabase.from('inv_customers').select('*').order('name'),
    allRows((a, b) => supabase.from('inv_orders').select('*').order('id', { ascending: false }).range(a, b)),
    allRows((a, b) => supabase.from('inv_dos').select('*').order('id', { ascending: false }).range(a, b)),
    allRows((a, b) => supabase.from('inv_invoices').select('*').order('id', { ascending: false }).range(a, b)),
    getSetting('inv_companies'),
  ])
  if (cu.error || or.error || dl.error || iv.error) return empty
  let companies: Companies = {}
  try { companies = JSON.parse(co ?? '{}') } catch {}
  return {
    ready: true,
    customers: (cu.data ?? []).map(r => ({ ...r, markup_pct: num(r.markup_pct) })) as Customer[],
    orders: (or.data ?? []) as Order[],
    dos: (dl.data ?? []) as Do[],
    invoices: (iv.data ?? []).map(r => ({ ...r, total: num(r.total), markup_pct: num(r.markup_pct) })) as Invoice[],
    companies,
  }
}
