import { isSupabaseConfigured, supabase } from './supabase.js';

function flowError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function requireConfiguredClient() {
  if (!isSupabaseConfigured || !supabase) {
    throw flowError('SUPABASE_NOT_CONFIGURED', 'Admin sign-in is unavailable until the Supabase project is configured.');
  }
}

function isNetworkError(error) {
  const name = String(error?.name ?? '').toLowerCase();
  const code = String(error?.code ?? '').toLowerCase();
  const message = String(error?.message ?? '').toLowerCase();
  return name.includes('retryablefetch')
    || name === 'typeerror'
    || ['fetch_error', 'network_error', 'request_timeout'].includes(code)
    || ['failed to fetch', 'fetch failed', 'networkerror', 'load failed'].some((part) => message.includes(part));
}

function authErrorMessage(error) {
  const code = String(error?.code ?? '').toLowerCase();
  const message = String(error?.message ?? '').toLowerCase();
  const status = Number(error?.status);

  if (code === 'email_not_confirmed' || message.includes('email not confirmed')) {
    return 'This email address is not confirmed yet. Confirm it through Supabase Auth, then try again.';
  }
  if (code === 'phone_not_confirmed' || message.includes('phone not confirmed')) {
    return 'This account’s phone number is not confirmed. Confirm it in Supabase Auth before signing in.';
  }
  if (code === 'invalid_credentials' || message.includes('invalid login credentials')) {
    return 'Supabase did not recognize this email and password for the configured project. Check that the account exists in this project and try again.';
  }
  if (code === 'user_banned') {
    return 'This account is temporarily disabled. Contact the Supabase project owner.';
  }
  if (code === 'over_request_rate_limit' || status === 429) {
    return 'There have been too many sign-in attempts. Wait a few minutes, then try again.';
  }
  if (isNetworkError(error)) {
    return 'Could not reach Supabase Auth. Check your internet connection and the project URL, then try again.';
  }
  if (code === 'invalid_api_key' || message.includes('invalid api key') || status === 401 || status === 403) {
    return 'Supabase rejected the project credentials. Check that the project URL and publishable key belong to the same project.';
  }
  if (status >= 500 || code === 'unexpected_failure') {
    return 'Supabase Auth is temporarily unavailable. Try again in a few minutes.';
  }
  return 'Sign-in could not be completed. Check your details and Supabase Auth settings, then try again.';
}

function adminVerificationMessage(error) {
  const code = String(error?.code ?? '').toLowerCase();
  const status = Number(error?.status);

  if (isNetworkError(error)) {
    return 'Your credentials were accepted, but the database could not be reached to verify admin access. Check your connection and try again.';
  }
  if (['42p01', 'pgrst205'].includes(code)) {
    return 'Your credentials were accepted, but the admin_users table was not found in this project. Confirm the store migration was applied to the configured project.';
  }
  if (code === '42501' || status === 401 || status === 403) {
    return 'Your credentials were accepted, but database permissions blocked admin verification. Confirm the migration and the policy that lets a user read their own admin_users row.';
  }
  return 'Your credentials were accepted, but the database could not verify admin access. Check the migration and project configuration, then try again.';
}

function sessionErrorMessage(error) {
  const code = String(error?.code ?? '').toLowerCase();
  if (isNetworkError(error)) {
    return 'Could not reach Supabase Auth to check the saved session. Check your connection and try again.';
  }
  if (['bad_jwt', 'refresh_token_not_found', 'refresh_token_already_used', 'session_not_found'].includes(code)) {
    return 'Your saved sign-in session has expired. Sign in again.';
  }
  return 'Could not verify the saved sign-in session. Sign in again.';
}

function signOutErrorMessage(error) {
  return isNetworkError(error)
    ? 'Could not reach Supabase Auth to finish signing out. Check your connection and try again.'
    : 'Could not finish signing out. Please try again.';
}

async function clearLocalSession() {
  try {
    await supabase.auth.signOut({ scope: 'local' });
  } catch {
    // A rejected admin session must not be kept in this browser if cleanup fails.
  }
}

async function findAdmin(userId) {
  let result;
  try {
    result = await supabase
      .from('admin_users')
      .select('user_id, role, is_active')
      .eq('user_id', userId)
      .eq('is_active', true)
      .maybeSingle();
  } catch (error) {
    throw flowError('ADMIN_VERIFICATION_FAILED', adminVerificationMessage(error));
  }

  if (result.error) {
    throw flowError('ADMIN_VERIFICATION_FAILED', adminVerificationMessage(result.error));
  }
  return result.data;
}

export async function signInAdmin(email, password) {
  requireConfiguredClient();
  let result;
  try {
    result = await supabase.auth.signInWithPassword({ email, password });
  } catch (error) {
    throw flowError('AUTH_REQUEST_FAILED', authErrorMessage(error));
  }
  if (result.error) throw flowError('AUTH_REQUEST_FAILED', authErrorMessage(result.error));
  if (!result.data.user) {
    throw flowError('AUTH_USER_MISSING', 'Supabase accepted the request but returned no user account. Try again.');
  }

  let admin;
  try {
    admin = await findAdmin(result.data.user.id);
  } catch (verificationError) {
    await clearLocalSession();
    throw verificationError;
  }
  if (!admin) {
    await clearLocalSession();
    throw flowError('ADMIN_NOT_AUTHORIZED', 'Your email and password are correct, but this account is not enabled for store administration. Ask the project owner to add this user’s Auth UUID to public.admin_users and make the row active.');
  }

  return { user: result.data.user, admin };
}

export async function getAdminSession() {
  requireConfiguredClient();
  let result;
  try {
    result = await supabase.auth.getSession();
  } catch (error) {
    throw flowError('SESSION_CHECK_FAILED', sessionErrorMessage(error));
  }
  if (result.error) {
    throw flowError('SESSION_CHECK_FAILED', sessionErrorMessage(result.error));
  }

  const user = result.data.session?.user;
  if (!user) return null;

  let admin;
  try {
    admin = await findAdmin(user.id);
  } catch (verificationError) {
    await clearLocalSession();
    throw verificationError;
  }
  if (!admin) {
    await clearLocalSession();
    return null;
  }

  return { session: result.data.session, user, admin };
}

export async function requireAdmin() {
  const result = await getAdminSession();
  if (!result) throw flowError('ADMIN_SESSION_REQUIRED', 'Sign in with an authorized store administrator account to continue.');
  return result;
}

export async function signOutAdmin() {
  requireConfiguredClient();
  let result;
  try {
    result = await supabase.auth.signOut();
  } catch (error) {
    throw flowError('SIGN_OUT_FAILED', signOutErrorMessage(error));
  }
  if (result.error) throw flowError('SIGN_OUT_FAILED', signOutErrorMessage(result.error));
}
