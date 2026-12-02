import { createClient } from 'npm:@supabase/supabase-js@2';
import { fingerprintOrderRequest } from '../_shared/orderFingerprint.js';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};

function response(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function getServiceKey() {
  const secretKeysValue = Deno.env.get('SUPABASE_SECRET_KEYS');
  if (secretKeysValue) {
    try {
      const secretKeys = JSON.parse(secretKeysValue) as Record<string, string>;
      if (secretKeys.default) return secretKeys.default;
    } catch {
      throw new Error('Supabase secret-key configuration is invalid.');
    }
  }
  const legacyServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacyServiceKey) return legacyServiceKey;
  throw new Error('Supabase server key is not configured for this function.');
}

function getClientIp(request: Request) {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',').map((part) => part.trim()).filter(Boolean);
  return request.headers.get('cf-connecting-ip')
    ?? request.headers.get('x-real-ip')
    ?? forwarded?.[0]
    ?? '';
}

async function hashActor(actor: string, secret: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const digest = await crypto.subtle.sign('HMAC', key, encoder.encode(actor));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return response(405, { code: 'METHOD_NOT_ALLOWED', error: 'Use POST to place an order.' });

  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > 24_000) return response(413, { code: 'REQUEST_TOO_LARGE', error: 'The checkout request is too large.' });

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    if (!supabaseUrl) throw new Error('Supabase URL is not configured for this function.');
    const serviceKey = getServiceKey();
    const supabaseAdmin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const clientIp = getClientIp(request);
    if (!clientIp) return response(400, { code: 'CHECKOUT_UNAVAILABLE', error: 'Checkout could not verify this request. Please try again.' });
    const actorHash = await hashActor(clientIp, serviceKey);
    const { data: withinLimit, error: rateError } = await supabaseAdmin.rpc('consume_checkout_rate_limit', {
      p_actor_hash: actorHash,
    });
    if (rateError) {
      console.error('Checkout rate limit check failed', { code: rateError.code });
      return response(503, { code: 'CHECKOUT_UNAVAILABLE', error: 'Checkout is temporarily unavailable. Please try again.' });
    }
    if (!withinLimit) return response(429, { code: 'RATE_LIMITED', error: 'Too many checkout attempts. Wait a few minutes, then try again.' });

    const rawBody = await request.text();
    if (rawBody.length > 24_000) return response(413, { code: 'REQUEST_TOO_LARGE', error: 'The checkout request is too large.' });

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return response(400, { code: 'INVALID_REQUEST', error: 'Checkout details could not be read. Review them and try again.' });
    }

    const requestId = typeof body.requestId === 'string' ? body.requestId : '';
    const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!requestIdPattern.test(requestId)) {
      return response(400, { code: 'INVALID_REQUEST', error: 'Checkout could not be started. Refresh checkout and try again.' });
    }

    const fulfillmentMethod = body.fulfillmentMethod;
    if (fulfillmentMethod !== 'delivery' && fulfillmentMethod !== 'pickup') {
      return response(400, { code: 'INVALID_CHECKOUT', error: 'Choose delivery or customer pickup, then try again.' });
    }
    const deliveryAddress = typeof body.address === 'string' ? body.address.trim() : '';
    if (fulfillmentMethod === 'delivery' && deliveryAddress.length < 8) {
      return response(400, { code: 'INVALID_CHECKOUT', error: 'Enter a delivery address of at least 8 characters.' });
    }

    const customerName = typeof body.name === 'string' ? body.name.trim() : '';
    const customerPhone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const deliveryInstructions = typeof body.instructions === 'string' ? body.instructions.trim() : '';
    const requestHash = await fingerprintOrderRequest({
      name: customerName,
      phone: customerPhone,
      address: fulfillmentMethod === 'delivery' ? deliveryAddress : '',
      instructions: deliveryInstructions,
      fulfillmentMethod,
      items: body.items,
    });

    const { data, error } = await supabaseAdmin.rpc('place_customer_order_with_fingerprint', {
      p_request_id: requestId,
      p_customer_name: customerName,
      p_customer_phone: customerPhone,
      p_delivery_address: fulfillmentMethod === 'delivery' ? deliveryAddress : '',
      p_delivery_instructions: deliveryInstructions,
      p_items: body.items,
      p_fulfillment_method: fulfillmentMethod,
      p_request_hash: requestHash,
    });
    if (error) {
      const message = String(error.message ?? '').toLowerCase();
      if (message.includes('order already exists for this checkout request')) {
        return response(409, { code: 'IDEMPOTENCY_CONFLICT', error: 'An order already exists for this checkout request with different details. Contact the store before placing another order.' });
      }
      if (message.includes('no longer available') || message.includes('requested quantity')) {
        return response(409, { code: 'ITEMS_UNAVAILABLE', error: 'Some items are no longer available in that quantity. Return to your bag and refresh it.' });
      }
      if (message.includes('delivery or pickup details') || message.includes('delivery details') || message.includes('bag could not be checked')) {
        return response(400, { code: 'INVALID_CHECKOUT', error: 'Check your delivery or pickup details and bag, then try again.' });
      }
      console.error('Order creation failed', { code: error.code });
      return response(500, { code: 'ORDER_FAILED', error: 'Your order could not be placed. Please try again.' });
    }

    return response(200, { order: data });
  } catch (error) {
    console.error('Checkout function failed', { message: error instanceof Error ? error.message : 'Unknown error' });
    return response(503, { code: 'CHECKOUT_UNAVAILABLE', error: 'Checkout is temporarily unavailable. Please try again.' });
  }
});
