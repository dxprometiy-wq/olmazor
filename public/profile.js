/* NANO BURGER - customer profile */
(function () {
  'use strict';

  const { t, icon, money, escapeHtml, api, state, toast, productCard } = window.NB;
  const root = document.getElementById('profile-root');
  const params = new URLSearchParams(window.location.search);
  let tab = params.get('tab') || 'orders';

  const TABS = [
    { id: 'orders', key: 'profile.orders', iconName: 'bag' },
    { id: 'addresses', key: 'profile.addresses', iconName: 'pin' },
    { id: 'favorites', key: 'profile.favorites', iconName: 'heart' },
    { id: 'info', key: 'profile.info', iconName: 'user' }
  ];

  function loginView() {
    root.innerHTML = `
      <div class="empty-state">
        <span class="empty-icon">${icon('user', 30)}</span>
        <h3>${t('profile.loginTitle')}</h3>
        <p>${t('profile.loginText')}</p>
        <button class="btn btn-dark" id="profile-login">${t('common.login')}</button>
      </div>`;
    document.getElementById('profile-login').addEventListener('click', () => {
      window.NB.openAuthModal({ onSuccess: () => load() });
    });
  }

  function statusChip(status) {
    const map = {
      NEW: 'status-chip', ACCEPTED: 'status-chip', COOKING: 'status-chip', READY: 'status-chip',
      READY_FOR_PICKUP: 'status-chip', COURIER_ASSIGNED: 'status-chip', AT_RESTAURANT: 'status-chip',
      PICKED_UP: 'status-chip', ARRIVED: 'status-chip',
      DELIVERED: 'status-chip delivered', CANCELLED: 'status-chip cancelled'
    };
    const labels = {
      NEW: 'Yangi', ACCEPTED: 'Qabul qilindi', COOKING: 'Tayyorlanmoqda', READY: 'Tayyor',
      READY_FOR_PICKUP: 'Kuryer kutilmoqda', COURIER_ASSIGNED: 'Kuryer biriktirildi',
      AT_RESTAURANT: 'Kuryer restoranda', PICKED_UP: "Yo'lda", ARRIVED: 'Yetib keldi',
      DELIVERED: 'Yetkazildi', CANCELLED: 'Bekor qilindi'
    };
    return `<span class="${map[status] || 'status-chip'}">${labels[status] || status}</span>`;
  }

  async function ordersTab() {
    const data = await api('/orders?limit=30');
    if (!data.orders.length) {
      return `<div class="empty-state" style="padding:40px"><span class="empty-icon">${icon('bag', 26)}</span>
        <h3>${t('profile.noOrders')}</h3><a class="btn btn-dark" href="/menu.html">${t('cart.toMenu')}</a></div>`;
    }
    return data.orders.map((order) => {
      const items = (order.items || []).map((item) => `${item.quantity}× ${item.name_uz}`).join(', ');
      const date = new Date(order.created_at).toLocaleString(state.lang === 'ru' ? 'ru-RU' : 'uz-UZ', { dateStyle: 'short', timeStyle: 'short' });
      return `
        <article class="order-card">
          <div class="order-card-top">
            <div>
              <div class="order-number">${escapeHtml(order.order_number)}</div>
              <div class="order-date">${date}</div>
            </div>
            ${statusChip(order.status)}
          </div>
          <div class="order-items-line">${escapeHtml(items)}</div>
          <div class="order-card-foot">
            <strong>${money(order.total)}</strong>
            <div style="display:flex;gap:8px">
              ${order.status === 'DELIVERED' ? `<a class="btn btn-outline btn-sm" href="/tracking.html?id=${order.id}#review">${t('tracking.review')}</a>` : ''}
              <a class="btn btn-dark btn-sm" href="/tracking.html?id=${order.id}">${t('tracking.title')}</a>
            </div>
          </div>
        </article>`;
    }).join('');
  }

  async function addressesTab() {
    const data = await api('/auth/addresses');
    const list = data.addresses.map((address) => `
      <div class="address-card">
        <div>
          <strong>${escapeHtml(address.label || address.address)}</strong>
          <p>${escapeHtml(address.address)}${address.house ? `, ${address.house}` : ''}${address.apartment ? `, ${address.apartment}` : ''}</p>
        </div>
        <button class="cart-remove" type="button" data-delete-address="${address.id}" aria-label="delete">${icon('trash', 17)}</button>
      </div>`).join('');

    return `
      ${list || `<p class="muted">${t('profile.noAddresses')}</p>`}
      <form id="address-form" class="mt-24">
        <h3 style="font-size:20px;margin-bottom:12px">${t('profile.addAddress')}</h3>
        <div class="field-row">
          <label class="field"><span>${t('cart.name')}</span><input name="label" placeholder="Uy / Ish"></label>
          <label class="field"><span>${t('cart.house')}</span><input name="house"></label>
        </div>
        <label class="field"><span>${t('cart.address')}</span><input name="address" required></label>
        <div class="field-row-3">
          <label class="field"><span>${t('cart.entrance')}</span><input name="entrance"></label>
          <label class="field"><span>${t('cart.floor')}</span><input name="floor"></label>
          <label class="field"><span>${t('cart.apartment')}</span><input name="apartment"></label>
        </div>
        <button class="btn btn-dark btn-sm" type="submit">${t('profile.save')}</button>
      </form>`;
  }

  async function favoritesTab() {
    const data = await api('/catalog/favorites');
    if (!data.products.length) {
      return `<div class="empty-state" style="padding:40px"><span class="empty-icon">${icon('heart', 26)}</span>
        <h3>${t('profile.noFavorites')}</h3><a class="btn btn-dark" href="/menu.html">${t('cart.toMenu')}</a></div>`;
    }
    return `<div class="product-grid">${data.products.map(productCard).join('')}</div>`;
  }

  function infoTab() {
    const user = state.user;
    return `
      <form id="info-form">
        <label class="field"><span>${t('profile.name')}</span>
          <input name="full_name" value="${escapeHtml(user.full_name || '')}">
        </label>
        <label class="field"><span>${t('profile.phone')}</span>
          <div style="display:flex;gap:10px;align-items:center">
            <input value="${escapeHtml(user.phone || '')}" disabled style="flex:1">
            <button class="btn btn-outline btn-sm" id="change-phone" type="button">O‘zgartirish</button>
          </div>
        </label>
        <label class="field"><span>${t('profile.language')}</span>
          <select name="language">
            <option value="uz" ${user.language === 'uz' ? 'selected' : ''}>O‘zbekcha</option>
            <option value="ru" ${user.language === 'ru' ? 'selected' : ''}>Русский</option>
          </select>
        </label>
        <button class="btn btn-dark btn-sm" type="submit">${t('profile.save')}</button>
      </form>
      <div class="mt-24" style="border-top:1px solid var(--line);padding-top:20px">
        <button class="btn btn-danger btn-sm" id="logout-btn" type="button">${t('profile.logout')}</button>
      </div>`;
  }

  async function renderContent() {
    if (!state.user) return loginView();
    const content = root.querySelector('#profile-content');
    content.innerHTML = `<div class="panel"><span class="spinner"></span></div>`;
    let html = '';
    if (tab === 'orders') html = await ordersTab();
    else if (tab === 'addresses') html = await addressesTab();
    else if (tab === 'favorites') html = await favoritesTab();
    else html = infoTab();
    content.innerHTML = `<div class="panel">${html}</div>`;

    if (tab === 'addresses') bindAddresses(content);
    if (tab === 'info') bindInfo(content);
    window.NB.applyI18n();
  }

  function bindAddresses(scope) {
    const form = scope.querySelector('#address-form');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = new FormData(form);
      try {
        await api('/auth/addresses', {
          method: 'POST',
          body: {
            label: data.get('label'),
            address: data.get('address'),
            house: data.get('house'),
            entrance: data.get('entrance'),
            floor: data.get('floor'),
            apartment: data.get('apartment')
          }
        });
        toast(t('profile.save'));
        renderContent();
      } catch (error) {
        toast(error.message, 'error');
      }
    });

    scope.querySelectorAll('[data-delete-address]').forEach((button) => {
      button.addEventListener('click', async () => {
        try {
          await api(`/auth/addresses/${button.dataset.deleteAddress}`, { method: 'DELETE' });
          renderContent();
        } catch (error) {
          toast(error.message, 'error');
        }
      });
    });
  }

  function bindInfo(scope) {
    scope.querySelector('#info-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = new FormData(event.target);
      try {
        const result = await api('/auth/me', {
          method: 'PATCH',
          body: { full_name: data.get('full_name'), language: data.get('language') }
        });
        state.user = result.user;
        toast(t('profile.save'));
        if (data.get('language') !== state.lang) window.NB.setLanguage(data.get('language'));
      } catch (error) {
        toast(error.message, 'error');
      }
    });

    scope.querySelector('#change-phone').addEventListener('click', openPhoneChange);

    scope.querySelector('#logout-btn').addEventListener('click', async () => {
      await api('/auth/logout', { method: 'POST' });
      await window.NB.loadUser();
      toast(t('auth.logout'));
      render();
    });
  }

  // Phone change: new number -> SMS code -> confirm.
  function openPhoneChange() {
    const host = window.NB.openModal(`
      <h3>Telefon raqamni o‘zgartirish</h3>
      <form id="phone-step1" style="margin-top:14px">
        <label class="field"><span>Yangi raqam</span>
          <input name="phone" placeholder="+998901234567" inputmode="tel" required>
        </label>
        <button class="btn btn-dark btn-sm" type="submit">Kod yuborish</button>
      </form>
      <form id="phone-step2" style="margin-top:14px" hidden>
        <p class="muted" id="phone-step2-note" style="margin-bottom:10px"></p>
        <label class="field"><span>SMS kod</span>
          <input name="code" inputmode="numeric" maxlength="6" placeholder="123456" required>
        </label>
        <button class="btn btn-dark btn-sm" type="submit">Tasdiqlash</button>
      </form>`);

    const step1 = host.querySelector('#phone-step1');
    const step2 = host.querySelector('#phone-step2');
    let newPhone = '';

    step1.addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        const result = await api('/auth/phone/request', { method: 'POST', body: { phone: step1.phone.value } });
        newPhone = result.phone;
        step1.hidden = true;
        step2.hidden = false;
        host.querySelector('#phone-step2-note').textContent =
          `${newPhone} raqamiga SMS kod yuborildi.${result.dev_code ? ` (dev kod: ${result.dev_code})` : ''}`;
        step2.code.focus();
      } catch (error) {
        toast(error.message, 'error');
      }
    });

    step2.addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        const result = await api('/auth/phone/confirm', { method: 'POST', body: { phone: newPhone, code: step2.code.value } });
        state.user = result.user;
        window.NB.closeModal();
        toast('Telefon raqam yangilandi');
        render();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  }

  function render() {
    if (!state.user) return loginView();

    const initials = (state.user.full_name || state.user.phone || 'N').trim().charAt(0).toUpperCase();
    root.innerHTML = `
      <div class="profile-layout">
        <aside class="profile-nav">
          <div class="profile-avatar">${escapeHtml(initials)}</div>
          <div class="profile-name">${escapeHtml(state.user.full_name || 'Mijoz')}</div>
          <div class="profile-phone">${escapeHtml(state.user.phone || '')}</div>
          ${TABS.map((item) => `
            <a href="?tab=${item.id}" class="${tab === item.id ? 'active' : ''}" data-tab="${item.id}">
              ${icon(item.iconName, 17)}<span>${t(item.key)}</span>
            </a>`).join('')}
        </aside>
        <div class="profile-content" id="profile-content"></div>
      </div>`;

    root.querySelectorAll('[data-tab]').forEach((link) => {
      link.addEventListener('click', (event) => {
        event.preventDefault();
        tab = link.dataset.tab;
        window.history.replaceState({}, '', `?tab=${tab}`);
        render();
      });
    });

    renderContent().catch((error) => {
      root.querySelector('#profile-content').innerHTML = `<div class="panel">${escapeHtml(error.message)}</div>`;
    });
  }

  async function load() {
    await window.NB.loadUser();
    window.NB.mountFooter();
    render();
  }

  document.addEventListener('nb:lang', () => {
    if (state.user) render();
  });

  load();
})();
