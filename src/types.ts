export type UserRole = 'super_admin' | 'manager' | 'employee';

export interface AuthUser {
  id: number;
  tenant_id: number | null;
  tenant_slug?: string | null;
  name: string;
  email: string;
  role: UserRole;
  permissions: string[];
}

export interface Tenant {
  id: number;
  slug: string;
  name: string;
  logo_url?: string;
  phone?: string;
  address?: string;
  usd_rate: number;
  show_usd: number;
  plan_id: number;
  status: 'active' | 'grace_readonly' | 'suspended' | 'expired';
  subscription_end: string;
  grace_end?: string | null;
}

export interface Product {
  id: number;
  tenant_id: number;
  barcode: string;
  name: string;
  category: string;
  unit: string;
  buy_price: number;
  sell_price: number;
  installment_price: number;
  quantity: number;
  min_stock: number;
  reorder_qty: number;
  image_url?: string;
  is_public?: number;
  last_sold_at?: string | null;
  is_low_stock?: boolean;
  is_stagnant?: boolean;
  suggested_reorder_qty?: number;
}

export interface Customer {
  id: number;
  name: string;
  phone: string;
  address: string;
  id_number: string;
  doc_notes: string;
  guarantor_name: string;
  guarantor_phone: string;
  guarantor_id_number: string;
  guarantor_doc_notes: string;
  credit_limit: number;
  current_debt?: number;
}

export interface ReceiptData {
  receipt_no: string;
  payment_type: string;
  total_amount: number;
  paid_amount: number;
  remaining_amount: number;
  discount?: number;
  cashier_name: string;
  created_at: string;
  warranty_period?: string;
  customer?: { id?: number; name: string; phone?: string } | null;
  items: { product_name: string; qty: number; unit_price: number; line_total: number }[];
}

export type AppSection =
  | 'dashboard'
  | 'pos'
  | 'inventory'
  | 'installments'
  | 'hr'
  | 'settings';
