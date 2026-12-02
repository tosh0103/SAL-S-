import { isSupabaseConfigured, supabase, supabaseConfigurationError } from '../supabase.js';

export async function placeOrder(orderRequest) {
  if (supabaseConfigurationError) throw new Error(supabaseConfigurationError);
  if (!isSupabaseConfigured || !supabase) throw new Error('Configure the store connection before placing an order.');

  const { data, error } = await supabase.functions.invoke('place-order', { body: orderRequest });
  if (error) {
    let message = '';
    try {
      const response = error.context;
      if (response && typeof response.json === 'function') {
        const body = await response.json();
        message = typeof body.error === 'string' ? body.error : '';
      }
    } catch {
      // Use the safe fallback below when the function response is unavailable.
    }
    throw new Error(message || 'Checkout could not reach the secure order service. Please try again.');
  }
  if (!data?.order?.orderNumber) throw new Error('Checkout did not return an order confirmation. Please contact the store before retrying.');
  return data.order;
}
