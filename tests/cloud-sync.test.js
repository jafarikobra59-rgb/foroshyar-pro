'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(new URL('../cloud-sync.js', `file://${__filename}`), 'utf8');

function fingerprint(value) {
  let hash = 2166136261;
  for (const character of JSON.stringify(value)) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function makeApp(data) {
  const elements = new Map();
  const element = id => ({
    id,
    value: '',
    disabled: false,
    textContent: '',
    handlers: {},
    addEventListener(type, handler) { this.handlers[type] = handler; },
    closest() {
      return {
        insertAdjacentHTML(html) {
          for (const [, childId] of html.matchAll(/id="([^"]+)"/g)) elements.set(childId, element(childId));
        }
      };
    }
  });
  for (const id of ['backupStatus', 'cloudProjectUrl', 'cloudAnonKey', 'cloudEmail', 'cloudPassword',
    'cloudLoginButton', 'cloudSignupButton', 'cloudSyncButton', 'cloudLogoutButton', 'cloudSyncStatus']) {
    elements.set(id, element(id));
  }
  const store = new Map();
  const localStorage = {
    getItem: key => store.get(key) || null,
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key)
  };
  const app = {
    data,
    hasLoadError: false,
    clean: value => value,
    validate: value => assert.ok(Array.isArray(value.products)),
    save(value) { this.data = value; return true; }
  };
  const document = { getElementById: id => elements.get(id) || (elements.set(id, element(id)), elements.get(id)) };
  let remote = null;
  const requests = [];
  const fetch = async (input, options = {}) => {
    const url = new URL(input);
    requests.push({ url, options });
    const response = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    if (url.pathname.endsWith('/auth/v1/token')) {
      return response({ access_token: 'access-token', refresh_token: 'refresh-token', expires_in: 3600, user: { id: 'user-1', email: 'test@example.com' } });
    }
    if (url.pathname.endsWith('/rest/v1/app_data') && options.method === 'POST') {
      remote = { ...JSON.parse(options.body), updated_at: '2026-12-29T00:00:00.000Z' };
      return response([remote]);
    }
    if (url.pathname.endsWith('/rest/v1/app_data') && options.method === 'PATCH') {
      if (url.searchParams.get('updated_at') !== `eq.${remote.updated_at}`) return response([], 200);
      remote = { ...remote, ...JSON.parse(options.body), updated_at: '2026-12-29T00:00:01.000Z' };
      return response([remote]);
    }
    if (url.pathname.endsWith('/rest/v1/app_data')) return response(remote ? [remote] : []);
    throw new Error(`Unexpected request: ${input}`);
  };
  const context = {
    window: { ForooshyarApp: app },
    document,
    localStorage,
    fetch,
    URL,
    URLSearchParams,
    Date,
    JSON,
    Math,
    atob: globalThis.atob,
    confirm: () => true,
    prompt: () => null
  };
  vm.runInNewContext(source, context);
  elements.get('cloudProjectUrl').value = 'https://test.supabase.co';
  elements.get('cloudAnonKey').value = 'public-anon-key';
  elements.get('cloudEmail').value = 'test@example.com';
  elements.get('cloudPassword').value = 'password123';
  return { app, elements, localStorage, requests, setRemote: value => { remote = value; }, getRemote: () => remote, context };
}

test('rejects project URLs outside Supabase before sending credentials', async () => {
  const harness = makeApp({ products: [], sales: [], purchases: [], expenses: [], settings: {} });
  harness.elements.get('cloudProjectUrl').value = 'https://example.com';
  await harness.elements.get('cloudLoginButton').handlers.click();
  assert.equal(harness.requests.length, 0);
  assert.match(harness.elements.get('cloudSyncStatus').textContent, /نشانی باید HTTPS/);
});

test('rejects a service-role JWT before sending credentials', async () => {
  const harness = makeApp({ products: [], sales: [], purchases: [], expenses: [], settings: {} });
  const payload = Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url');
  harness.elements.get('cloudAnonKey').value = `header.${payload}.signature`;
  await harness.elements.get('cloudLoginButton').handlers.click();
  assert.equal(harness.requests.length, 0);
  assert.match(harness.elements.get('cloudSyncStatus').textContent, /کلید service_role/);
});

test('logs in and uploads local data to a new cloud account', async () => {
  const data = { products: [{ id: 'p1', stock: 4 }], sales: [], purchases: [], expenses: [], settings: {} };
  const harness = makeApp(data);
  await harness.elements.get('cloudLoginButton').handlers.click();
  assert.equal(harness.elements.get('cloudPassword').value, '');
  await harness.elements.get('cloudSyncButton').handlers.click();
  assert.deepEqual(harness.getRemote().data.products, data.products);
  assert.match(harness.elements.get('cloudSyncStatus').textContent, /همگام‌سازی انجام شد/);
});

test('downloads an existing cloud copy when local data is empty', async () => {
  const cloudData = { products: [{ id: 'p1', stock: 7 }], sales: [], purchases: [], expenses: [], settings: {} };
  const harness = makeApp({ products: [], sales: [], purchases: [], expenses: [], settings: {} });
  harness.localStorage.setItem('foroshyar_cloud_config_v1', JSON.stringify({ url: 'https://test.supabase.co', anonKey: 'public-anon-key' }));
  harness.localStorage.setItem('foroshyar_cloud_session_v1', JSON.stringify({
    access_token: 'access-token',
    refresh_token: 'refresh-token',
    expires_at: Date.now() + 3600000,
    user: { id: 'user-1' }
  }));
  harness.setRemote({ user_id: 'user-1', data: cloudData, updated_at: '2026-12-29T00:00:00.000Z' });
  await harness.elements.get('cloudSyncButton').handlers.click();
  assert.deepEqual(harness.app.data.products, cloudData.products);
  assert.match(harness.elements.get('cloudSyncStatus').textContent, /نسخهٔ محلی قبلی/);
});

test('asks before resolving edits made on both local and cloud copies', async () => {
  const base = { products: [{ id: 'p1', stock: 4 }], sales: [], purchases: [], expenses: [], settings: {} };
  const local = structuredClone(base);
  local.products[0].stock = 5;
  const remoteData = structuredClone(base);
  remoteData.products[0].stock = 6;
  const harness = makeApp(local);
  const session = { access_token: 'access-token', refresh_token: 'refresh-token', expires_at: Date.now() + 3600000, user: { id: 'user-1' } };
  harness.localStorage.setItem('foroshyar_cloud_config_v1', JSON.stringify({ url: 'https://test.supabase.co', anonKey: 'public-anon-key' }));
  harness.localStorage.setItem('foroshyar_cloud_session_v1', JSON.stringify(session));
  harness.localStorage.setItem('foroshyar_cloud_meta_v1_user-1', JSON.stringify({
    localFingerprint: fingerprint(base),
    remoteFingerprint: fingerprint(base)
  }));
  harness.setRemote({ user_id: 'user-1', data: remoteData, updated_at: '2026-12-29T00:00:00.000Z' });
  harness.context.prompt = () => 'LOCAL';
  await harness.elements.get('cloudSyncButton').handlers.click();
  assert.equal(harness.getRemote().data.products[0].stock, 5);
  assert.match(harness.elements.get('cloudSyncStatus').textContent, /همگام‌سازی انجام شد/);
});
