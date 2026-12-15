import { createClient } from '@supabase/supabase-js';

const url = window.KHAYT_SUPABASE_URL || import.meta.env.VITE_SUPABASE_URL;
const key = window.KHAYT_SUPABASE_ANON_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY;

/* A missing or invalid configuration must never crash the whole page at load;
   calls fail individually with a clear, readable error instead. */
export const supabaseReady = Boolean(url && key);
export const supabase = supabaseReady ? createClient(url, key) : null;

function requireClient() {
  if (!supabase) throw new Error('Data storage is not configured — connection details are missing');
  return supabase;
}

async function all(table, select, order, filters) {
  let q = requireClient().from(table).select(select || '*');
  if (order) q = q.order(order.col, { ascending: order.asc !== false });
  (filters || []).forEach(f => { q = q[f.op](...f.args); });
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data;
}

async function insertRow(table, row) {
  const { data, error } = await requireClient().from(table).insert(row).select();
  if (error) throw new Error(error.message);
  return data[0];
}

async function updateRow(table, id, patch) {
  const { data, error } = await requireClient().from(table).update(patch).eq('id', id).select();
  if (error) throw new Error(error.message);
  if (!data || !data.length) throw new Error('Record not found');
  return data[0];
}

export const db = {
  uniforms: {
    list: () => all('uniforms', '*', { col: 'item_code', asc: true }),
    get: async (id) => {
      const { data, error } = await requireClient().from('uniforms').select('*').eq('id', id).maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
    insert: (row) => insertRow('uniforms', row),
    update: (id, patch) => updateRow('uniforms', id, patch),
    delete: async (id) => {
      const { error } = await requireClient().from('uniforms').delete().eq('id', id);
      if (error) throw new Error(error.message);
    },
  },
  requests: {
    list: () => all('family_requests', '*', { col: 'reference', asc: true }),
    insert: (row) => insertRow('family_requests', row),
    update: (id, patch) => updateRow('family_requests', id, patch),
  },
  matches: {
    list: () => all('proposed_matches', '*, uniforms(item_code,garment_type,size), family_requests(reference,garment_type,size)', { col: 'created_at', asc: false }),
    insert: (row) => insertRow('proposed_matches', row),
    update: (id, patch) => updateRow('proposed_matches', id, patch),
  },
  tasks: {
    list: () => all('agent_tasks', '*', { col: 'created_at', asc: false }),
    insert: (row) => insertRow('agent_tasks', row),
    update: (id, patch) => updateRow('agent_tasks', id, patch),
  },
  approvals: {
    list: (status) => all('approvals', '*', { col: 'created_at', asc: false }, status ? [{ op: 'eq', args: ['status', status] }] : null),
    insert: (row) => insertRow('approvals', row),
    update: (id, patch) => updateRow('approvals', id, patch),
  },
  log: {
    list: async (limit) => {
      const { data, error } = await requireClient().from('activity_log').select('*').order('created_at', { ascending: false }).limit(limit || 100);
      if (error) throw new Error(error.message);
      return data;
    },
    insert: (row) => insertRow('activity_log', row),
  },
  calendar: {
    list: () => all('school_calendar', '*', { col: 'holiday_date', asc: true }),
    insert: (row) => insertRow('school_calendar', row),
    delete: async (id) => {
      const { error } = await requireClient().from('school_calendar').delete().eq('id', id);
      if (error) throw new Error(error.message);
    },
  },
  settings: {
    get: async (keyName) => {
      const { data, error } = await requireClient().from('settings').select('value').eq('key', keyName).maybeSingle();
      if (error) throw new Error(error.message);
      return data ? data.value : null;
    },
    upsert: async (keyName, value) => {
      const { error } = await requireClient().from('settings').upsert({ key: keyName, value });
      if (error) throw new Error(error.message);
    },
  },
};
