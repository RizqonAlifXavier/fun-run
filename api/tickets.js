import { handleTicketsGet, handleTicketsPost } from '../server/ticketApiHandlers.mjs'

/**
 * Vercel Serverless Function: /api/tickets
 * - GET  : live quota, pricing tiers, payment info, 1-box order lookup (?lookup=...)
 * - POST : checkout (atomic seat lock), upload_proof, cancel_hold, waitlist
 */
export async function GET(request) {
  return handleTicketsGet(request, process.env)
}

export async function POST(request) {
  return handleTicketsPost(request, process.env)
}
