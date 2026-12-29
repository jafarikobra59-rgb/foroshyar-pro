'use strict';

(() => {
  const CONFIG_KEY = 'foroshyar_cloud_config_v1';
  const SESSION_KEY = 'foroshyar_cloud_session_v1';
  const META_PREFIX = 'foroshyar_cloud_meta_v1_';
  let busy = false;

  const backupCard = document.getElementById('backupStatus')?.closest('.card');
  if (!backupCard) return;
  backupCard.insertAdjacentHTML('afterend', `
    <div class="section-head"><h2>همگام‌سازی ابری اختیاری</h2><span class="pill">Supabase</span></div>
    <div class="card" id="cloudSyncCard">
      <p class="field-note">اطلاعات همیشه نخست روی همین دستگاه ذخیره می‌شود. برای همگام‌سازی، پروژهٔ Supabase خودت را تنظیم کن و پس از تغییرات، «همگام‌سازی اکنون» را بزن. رمز ورود ذخیره نمی‌شود.</p>
      <label for="cloudProjectUrl">نشانی پروژهٔ Supabase</label>
      <input id="cloudProjectUrl" type="url" inputmode="url" autocomplete="url" placeholder="https://project-id.supabase.co">
      <label for="cloudAnonKey">کلید عمومی anon/publishable</label>
      <input id="cloudAnonKey" type="password" autocomplete="off" placeholder="کلید عمومی پروژه">
      <label for="cloudEmail">ایمیل حساب</label>
      <input id="cloudEmail" type="email" autocomplete="username" placeholder="name@example.com">
      <label for="cloudPassword">رمز عبور</label>
      <input id="cloudPassword" type="password" autocomplete="current-password" placeholder="رمز حساب Supabase">
      <div class="buttons">
        <button class="primary" id="cloudLoginButton">ورود</button>
        <button class="secondary" id="cloudSignupButton">ساخت حساب</button>
      </div>
      <div class="buttons">
        <button class="primary" id="cloudSyncButton" disabled>همگام‌سازی اکنون</button>
        <button class="secondary" id="cloudLogoutButton" disabled>خروج از حساب</button>
      </div>
      <p id="cloudSyncStatus" class="field-note" role="status" aria-live="polite"></p>
      <p class="field-note">رمز را فقط در دستگاه خودت وارد کن. روی دستگاه مشترک پس از همگام‌سازی از حساب خارج شو. راهنمای ساخت جدول و سیاست‌های دسترسی در فایل راهنما است.</p>
    </div>`);

  const field = id => document.getElementById(id);
  const status = text => { field('cloudSyncStatus').textContent = text; };
  const readStored = key => {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); }
    catch { return null; }
  };
  const config = () => readStored(CONFIG_KEY);
  const session = () => readStored(SESSION_KEY);
  const setSession = value => {
    try {
      if (value) localStorage.setItem(SESSION_KEY, JSON.stringify(value));
      else localStorage.removeItem(SESSION_KEY);
      updateControls();
    } catch {
      throw new Error('ذخیرهٔ نشست در این مرورگر ممکن نشد؛ فضای ذخیره‌سازی را بررسی کن.');
    }
  };
  const saveConfig = () => {
    let url;
    try { url = new URL(field('cloudProjectUrl').value.trim()); }
    catch { throw new Error('نشانی پروژه معتبر نیست.'); }
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.supabase.co') || url.username || url.password || url.search || url.hash) {
      throw new Error('نشانی باید HTTPS و از دامنهٔ پروژه‌های Supabase باشد.');
    }
    const key = field('cloudAnonKey').value.trim();
    if (!key) throw new Error('کلید عمومی پروژه را وارد کن.');
    let tokenRole = '';
    try {
      const payload = key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      tokenRole = JSON.parse(atob(payload + '='.repeat((4 - payload.length % 4) % 4))).role || '';
    } catch {}
    if (key.startsWith('sb_secret_') || tokenRole === 'service_role') {
      throw new Error('کلید service_role/secret مجاز نیست؛ فقط کلید عمومی anon یا publishable را وارد کن.');
    }
    const next = { url: url.origin, anonKey: key };
    const prior = config();
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(next));
      if (prior && (prior.url !== next.url || prior.anonKey !== next.anonKey)) setSession(null);
    } catch {
      throw new Error('تنظیمات ابری ذخیره نشد؛ فضای ذخیره‌سازی را بررسی کن.');
    }
    return next;
  };
  const endpoint = (cfg, path) => cfg.url.replace(/\/+$/, '') + path;
  const parseResponse = async response => {
    let body;
    try { body = await response.json(); } catch { body = null; }
    if (!response.ok) {
      const message = body?.msg || body?.message || body?.error_description || body?.error || `خطای سرور (${response.status})`;
      throw new Error(String(message));
    }
    return body;
  };
  const authRequest = async (cfg, path, body) => parseResponse(await fetch(endpoint(cfg, path), {
    method: 'POST',
    headers: { apikey: cfg.anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }));
  async function refreshSession(cfg, current) {
    if (!current?.refresh_token) throw new Error('نشست منقضی شده است؛ دوباره وارد شو.');
    const fresh = await authRequest(cfg, '/auth/v1/token?grant_type=refresh_token', { refresh_token: current.refresh_token });
    const next = {
      access_token: fresh.access_token,
      refresh_token: fresh.refresh_token,
      expires_at: Date.now() + Number(fresh.expires_in || 3600) * 1000,
      user: fresh.user || current.user
    };
    setSession(next);
    return next;
  }
  async function cloudRequest(path, options = {}) {
    const cfg = config();
    let active = session();
    if (!cfg || !active?.access_token || !active?.user?.id) throw new Error('ابتدا به حساب ابری وارد شو.');
    if (Number(active.expires_at || 0) < Date.now() + 30000) active = await refreshSession(cfg, active);
    const send = current => fetch(endpoint(cfg, path), {
      ...options,
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${current.access_token}`,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers
      }
    });
    let response = await send(active);
    if (response.status === 401) {
      active = await refreshSession(cfg, active);
      response = await send(active);
    }
    return parseResponse(response);
  }
  function fingerprint(value) {
    const text = JSON.stringify(value);
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16);
  }
  const hasLocalData = data => data.products.length || data.sales.length || data.purchases.length || data.expenses.length;
  const metaKey = () => META_PREFIX + session().user.id;
  const getMeta = () => readStored(metaKey());
  const saveMeta = (local, remote) => localStorage.setItem(metaKey(), JSON.stringify({
    localFingerprint: fingerprint(local),
    remoteFingerprint: fingerprint(remote)
  }));
  async function fetchRemote() {
    const userId = session().user.id;
    const query = new URLSearchParams({ select: 'data,updated_at', user_id: `eq.${userId}`, limit: '1' });
    const rows = await cloudRequest(`/rest/v1/app_data?${query}`);
    return Array.isArray(rows) ? rows[0] || null : null;
  }
  async function writeRemote(data, expectedUpdatedAt) {
    const userId = session().user.id;
    const payload = JSON.stringify({ user_id: userId, data });
    if (!expectedUpdatedAt) {
      await cloudRequest('/rest/v1/app_data', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: payload
      });
    } else {
      const query = new URLSearchParams({ user_id: `eq.${userId}`, updated_at: `eq.${expectedUpdatedAt}` });
      const rows = await cloudRequest(`/rest/v1/app_data?${query}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: payload
      });
      if (!Array.isArray(rows) || rows.length !== 1) {
        throw new Error('اطلاعات ابری هم‌زمان در دستگاه دیگری تغییر کرده؛ دوباره همگام‌سازی کن تا تعارض بررسی شود.');
      }
    }
    return fetchRemote();
  }
  function acceptRemote(remote) {
    const data = window.ForooshyarApp.clean(remote.data);
    window.ForooshyarApp.validate(data);
    if (!window.ForooshyarApp.save(data)) throw new Error('بازیابی اطلاعات ابری در دستگاه انجام نشد.');
    saveMeta(data, remote.data);
    status('اطلاعات ابری دریافت و روی این دستگاه ذخیره شد. نسخهٔ محلی قبلی برای بازیابی حفظ شده است.');
  }
  async function pushLocal(local, remote) {
    const saved = await writeRemote(local, remote?.updated_at);
    if (!saved) throw new Error('تأیید ذخیره‌سازی ابری دریافت نشد.');
    saveMeta(local, saved.data);
    status('همگام‌سازی انجام شد؛ اطلاعات این دستگاه در فضای ابری ذخیره شد.');
  }
  async function syncNow() {
    if (busy) return;
    busy = true;
    field('cloudSyncButton').disabled = true;
    status('در حال بررسی نسخهٔ ابری…');
    try {
      if (window.ForooshyarApp.hasLoadError) {
        throw new Error('اطلاعات محلی معتبر خوانده نشده؛ ابتدا نسخهٔ خودکار یا یک فایل پشتیبان معتبر را بازیابی کن.');
      }
      const local = window.ForooshyarApp.data;
      window.ForooshyarApp.validate(local);
      const remote = await fetchRemote();
      const localHasData = Boolean(hasLocalData(local));
      if (!remote) {
        if (!localHasData) {
          saveMeta(local, local);
          status('حساب ابری آماده است؛ هنوز اطلاعاتی برای همگام‌سازی وجود ندارد.');
          return;
        }
        if (!confirm('هنوز نسخه‌ای در ابر نیست. اطلاعات این دستگاه در حساب ابری ذخیره شود؟')) return;
        await pushLocal(local, null);
        return;
      }
      window.ForooshyarApp.validate(remote.data);
      const remoteData = window.ForooshyarApp.clean(remote.data);
      const localHash = fingerprint(local);
      const remoteHash = fingerprint(remoteData);
      const meta = getMeta();
      if (!meta) {
        if (!localHasData) {
          acceptRemote(remote);
          return;
        }
        const chooseLocal = confirm('این دستگاه و فضای ابری هنوز سابقهٔ همگام‌سازی ندارند. برای فرستادن اطلاعات این دستگاه به ابر «تأیید» را بزن؛ برای دریافت نسخهٔ ابری «لغو» را بزن.');
        if (chooseLocal) await pushLocal(local, remote);
        else acceptRemote(remote);
        return;
      }
      const localChanged = localHash !== meta.localFingerprint;
      const remoteChanged = remoteHash !== meta.remoteFingerprint;
      if (!localChanged && !remoteChanged) {
        status('همین حالا اطلاعات این دستگاه و ابر یکسان است.');
      } else if (localChanged && !remoteChanged) {
        await pushLocal(local, remote);
      } else if (!localChanged && remoteChanged) {
        acceptRemote(remote);
      } else {
        const choice = prompt('هر دو نسخه پس از آخرین همگام‌سازی تغییر کرده‌اند؛ برای جلوگیری از حذف ناخواسته، بنویس LOCAL برای نگه‌داشتن و ارسال نسخهٔ این دستگاه، یا CLOUD برای دریافت نسخهٔ ابری. برای لغو، خالی بگذار.');
        if (choice?.trim().toUpperCase() === 'LOCAL') await pushLocal(local, remote);
        else if (choice?.trim().toUpperCase() === 'CLOUD') acceptRemote(remote);
        else status('همگام‌سازی لغو شد؛ هیچ اطلاعاتی تغییر نکرد.');
      }
    } catch (error) {
      status(`همگام‌سازی انجام نشد: ${error.message}`);
    } finally {
      busy = false;
      updateControls();
    }
  }
  function updateControls() {
    const active = session();
    field('cloudSyncButton').disabled = !active || busy;
    field('cloudLogoutButton').disabled = !active || busy;
    if (active?.user?.email && !field('cloudSyncStatus').textContent) {
      status(`وارد حساب ${active.user.email} شده‌ای. همگام‌سازی را دستی اجرا کن.`);
    }
  }
  async function login(createAccount) {
    try {
      const cfg = saveConfig();
      const email = field('cloudEmail').value.trim();
      const password = field('cloudPassword').value;
      if (!email || password.length < 8) throw new Error('ایمیل و رمز عبور حداقل ۸ حرفی را وارد کن.');
      status(createAccount ? 'در حال ساخت حساب…' : 'در حال ورود…');
      const result = await authRequest(cfg, createAccount ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password', { email, password });
      field('cloudPassword').value = '';
      if (!result.access_token || !result.refresh_token || !result.user?.id) {
        status('حساب ساخته شد. اگر تأیید ایمیل فعال است، ایمیل را تأیید کن و سپس وارد شو.');
        return;
      }
      setSession({
        access_token: result.access_token,
        refresh_token: result.refresh_token,
        expires_at: Date.now() + Number(result.expires_in || 3600) * 1000,
        user: result.user
      });
      status(`ورود انجام شد؛ اکنون همگام‌سازی را اجرا کن. حساب: ${result.user.email || email}`);
    } catch (error) {
      status(`ورود انجام نشد: ${error.message}`);
    }
  }
  field('cloudLoginButton').addEventListener('click', () => login(false));
  field('cloudSignupButton').addEventListener('click', () => login(true));
  field('cloudSyncButton').addEventListener('click', syncNow);
  field('cloudLogoutButton').addEventListener('click', async () => {
    if (!confirm('از حساب ابری در این دستگاه خارج شوی؟ اطلاعات محلی پاک نمی‌شود.')) return;
    let remoteError = '';
    try { await cloudRequest('/auth/v1/logout', { method: 'POST' }); }
    catch (error) { remoteError = error.message; }
    try {
      setSession(null);
      status(remoteError
        ? `نشست این دستگاه پاک شد، اما خروج از سرور تأیید نشد: ${remoteError}`
        : 'از حساب خارج شدی؛ اطلاعات محلی دست‌نخورده باقی ماند.');
    } catch (error) { status(error.message); }
  });
  const savedConfig = config();
  if (savedConfig) {
    field('cloudProjectUrl').value = savedConfig.url || '';
    field('cloudAnonKey').value = savedConfig.anonKey || '';
  }
  updateControls();
})();
