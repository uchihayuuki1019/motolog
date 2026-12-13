import { APP_CONFIG, isSupabaseConfigured } from '../../config.js';

let supabaseInstance = null;
let loadError = null;

/**
 * Supabase JS v2 クライアントを遅延初期化する
 */
export async function getSupabaseClient() {
  if (!isSupabaseConfigured()) {
    return null;
  }
  if (supabaseInstance) {
    return supabaseInstance;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    loadError = new Error('オフラインのため Supabase へ接続できません');
    return null;
  }

  try {
    const mod = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    const createClient = mod.createClient;
    if (typeof createClient !== 'function') {
      throw new Error('Supabase SDK の読み込みに失敗しました');
    }

    const url = String(APP_CONFIG.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const key = String(APP_CONFIG.SUPABASE_ANON_KEY || '').trim();
    supabaseInstance = createClient(url, key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    });
    loadError = null;
    return supabaseInstance;
  } catch (err) {
    loadError = err;
    console.warn('[MotoLog] Supabase SDK initialization failed:', err);
    return null;
  }
}

export function getSupabaseLoadError() {
  return loadError;
}

export async function getCurrentSession() {
  const client = await getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  return data.session;
}

export async function signInWithEmail(email, password) {
  const client = await getSupabaseClient();
  if (!client) {
    throw new Error('Supabase が未設定、またはオフラインのため接続できません');
  }
  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw error;
  return data;
}

export async function signUpWithEmail(email, password) {
  const client = await getSupabaseClient();
  if (!client) {
    throw new Error('Supabase が未設定、またはオフラインのため接続できません');
  }
  const emailRedirectTo =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : undefined;
  const { data, error } = await client.auth.signUp({
    email: email.trim(),
    password,
    options: emailRedirectTo ? { emailRedirectTo } : undefined,
  });
  if (error) throw error;
  return data;
}

export async function signOutUser() {
  const client = await getSupabaseClient();
  if (!client) return;
  const { error } = await client.auth.signOut();
  if (error) throw error;
}
