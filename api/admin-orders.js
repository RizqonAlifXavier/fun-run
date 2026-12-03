import { handleAdminOrdersGet, handleAdminOrdersPost } from '../server/ticketApiHandlers.mjs'

/**
 * Vercel Serverless Function: /api/admin-orders (requires signed HttpOnly admin cookie)
 * - GET  : admin snapshot, or ?proofOrderId=... streams the private payment proof image
 * - POST : approve, reject, resend_email, update_quota, save_tiers, set_sales_mode
 */
export async function GET(request) {
  return handleAdminOrdersGet(request, process.env)
}

export async function POST(request) {
  return handleAdminOrdersPost(request, process.env)
}
