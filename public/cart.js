/* NANO BURGER - cart & checkout */
(function () {
  'use strict';

  const { t, icon, money, escapeHtml, api, state, toast } = window.NB;
  const root = document.getElementById('cart-root');

  let cart = { items: [], subtotal: 0, delivery_fee: 0, total: 0, item_count: 0, min_order: 0 };
  let promoCode = '';
  let coords = null;

  function emptyState() {
    root.innerHTML = `
      <div class="empty-state">
        <span class="empty-icon">${icon('cart', 30)}</span>
        <h3>${t('cart.empty')}</h3>
        <p>${t('cart.emptyText')}</p>
        <a class="btn btn-dark" href="/menu.html">${t('cart.toMenu')}</a>
      </div>`;
  }

  function itemMarkup(item) {
    const name = state.lang === 'ru' ? item.name_ru : item.name_uz;
    const options = (item.options || []).map((option) => state.lang === 'ru' ? option.name_ru : option.name_uz).join(', ');
    return `
      <div class="cart-item" data-item="${item.id}">
        <img src="${escapeHtml(item.image_url || '/assets/images/burger.jpg')}" alt="${escapeHtml(name)}">
        <div>
          <h4>${escapeHtml(name)}</h4>
          ${options ? `<div class="cart-options">${escapeHtml(options)}</div>` : ''}
          <div class="cart-item-foot">
            <div class="qty-control">
              <button type="button" data-step="-1" aria-label="minus">${icon('minus', 15)}</button>
              <input type="text" value="${item.quantity}" readonly aria-label="quantity">
              <button type="button" data-step="1" aria-label="plus">${icon('plus', 15)}</button>
            </div>
            <strong class="cart-item-price">${money(item.line_total)}</strong>
          </div>
        </div>
        <button class="cart-remove" type="button" data-remove aria-label="remove">${icon('trash', 18)}</button>
      </div>`;
  }

  function addressForm() {
    return `
      <div class="panel">
        <h3>${t('cart.details')}</h3>
        <p class="panel-sub">${t('cart.address')}</p>
        <form id="checkout-form" class="mt-16" novalidate>
          <div class="field-row">
            <label class="field"><span>${t('cart.name')}</span>
              <input name="customer_name" required value="${escapeHtml((state.user && state.user.full_name) || '')}">
            </label>
            <label class="field"><span>${t('cart.phone')}</span>
              <input name="phone" type="tel" required value="${escapeHtml((state.user && state.user.phone) || '')}" placeholder="+998 90 123 45 67">
            </label>
          </div>
          <label class="field"><span>${t('cart.address')}</span>
            <input name="address" required placeholder="Toshkent, ko'cha nomi">
          </label>
          <div class="field-row-3">
            <label class="field"><span>${t('cart.house')}</span><input name="house"></label>
            <label class="field"><span>${t('cart.entrance')}</span><input name="entrance"></label>
            <label class="field"><span>${t('cart.floor')}</span><input name="floor"></label>
          </div>
          <div class="field-row">
            <label class="field"><span>${t('cart.apartment')}</span><input name="apartment"></label>
            <label class="field"><span>${t('contact.delivery')}</span>
              <button class="btn btn-outline btn-sm" type="button" id="geo-btn" style="justify-content:flex-start">
                ${icon('pin', 16)} <span id="geo-label">${t('cart.address')}</span>
              </button>
            </label>
          </div>
          <label class="field"><span>${t('cart.note')}</span>
            <textarea name="delivery_note" rows="2" placeholder="Domofon, qo'shimcha ko'rsatmalar"></textarea>
          </label>
        </form>
      </div>`;
  }

  function paymentForm() {
    const enabled = (state.config && state.config.payments) || { cash: true, click: false, payme: false, uzum: false };
    const options = [
      { id: 'cash', label: t('cart.cash'), ready: true },
      { id: 'click', label: 'Click', ready: enabled.click },
      { id: 'payme', label: 'Payme', ready: enabled.payme },
      { id: 'uzum', label: 'Uzum', ready: enabled.uzum }
    ];
    return `
      <div class="panel">
        <h3>${t('cart.payment')}</h3>
        <div class="payment-options">
          ${options.map((option) => `
            <label class="payment-option">
              <input type="radio" name="payment_method" value="${option.id}" ${option.id === 'cash' ? 'checked' : ''} ${option.ready ? '' : 'disabled'}>
              <span>${escapeHtml(option.label)}</span>
              ${option.ready ? '' : `<span class="soon">TEZ ORADA</span>`}
            </label>`).join('')}
        </div>
      </div>`;
  }

  function summaryMarkup() {
    const isLoggedIn = Boolean(state.user);
    return `
      <div class="panel cart-aside">
        <h3>${t('cart.summary')}</h3>
        <div class="mt-16">
          <div class="summary-row"><span>${t('cart.subtotal')}</span><strong>${money(cart.subtotal)}</strong></div>
          <div class="summary-row"><span>${t('cart.delivery')}</span><strong>${cart.delivery_fee ? money(cart.delivery_fee) : t('cart.free')}</strong></div>
          <div class="summary-row" id="discount-row" hidden><span>${t('cart.discount')}</span><strong id="discount-value">—</strong></div>
          <div class="summary-row summary-total"><span>${t('cart.total')}</span><strong id="total-value">${money(cart.total)}</strong></div>
        </div>
        <div class="promo-row">
          <input id="promo-input" placeholder="${t('cart.promo')}" value="${escapeHtml(promoCode)}" autocomplete="off">
          <button class="btn btn-outline btn-sm" type="button" id="promo-apply">${t('cart.apply')}</button>
        </div>
        <p class="muted" style="font-size:11.5px;margin-top:10px">
          ${t('cart.minOrder')}: ${money(cart.min_order)}
        </p>
        ${isLoggedIn
          ? `<button class="btn btn-primary btn-block mt-16" id="place-order" type="button">${t('cart.checkout')}</button>`
          : `<button class="btn btn-dark btn-block mt-16" id="login-to-order" type="button">${t('cart.loginFirst')}</button>`}
        <p class="muted" style="font-size:11px;text-align:center;margin-top:12px">
          ${icon('shield', 13)} ${t('call.secure')}
        </p>
      </div>`;
  }

  function render() {
    if (!cart.items.length) return emptyState();
    root.innerHTML = `
      <div class="cart-layout">
        <div>
          <div class="panel">
            <div class="row-between">
              <h3>${t('cart.title')}</h3>
              <span class="muted" style="font-size:12.5px">${cart.item_count} ${t('common.menu').toLowerCase()}</span>
            </div>
            <div class="mt-16">${cart.items.map(itemMarkup).join('')}</div>
          </div>
          ${addressForm()}
          ${paymentForm()}
        </div>
        ${summaryMarkup()}
      </div>`;

    bindItems();
    bindCheckout();
    window.NB.applyI18n();
  }

  function recalc() {
    const subtotal = cart.items.reduce((sum, item) => sum + item.line_total, 0);
    const fee = cart.delivery_fee_total !== undefined ? cart.delivery_fee_total : cart.delivery_fee;
    document.getElementById('total-value').textContent = money(subtotal + fee);
  }

  function bindItems() {
    root.querySelectorAll('[data-item]').forEach((node) => {
      const item = cart.items.find((entry) => entry.id === node.dataset.item);
      if (!item) return;

      node.querySelectorAll('[data-step]').forEach((button) => {
        button.addEventListener('click', async () => {
          const next = item.quantity + Number(button.dataset.step);
          if (next < 1) return removeItem(item);
          try {
            cart = await api(`/cart/items/${item.id}`, { method: 'PATCH', body: { quantity: next } });
            await window.NB.refreshCart();
            render();
          } catch (error) {
            toast(error.message, 'error');
          }
        });
      });

      node.querySelector('[data-remove]').addEventListener('click', () => removeItem(item));
    });
  }

  async function removeItem(item) {
    try {
      cart = await api(`/cart/items/${item.id}`, { method: 'DELETE' });
      await window.NB.refreshCart();
      toast(t('cart.removed'));
      if (!cart.items.length) emptyState(); else render();
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  function bindCheckout() {
    const geoButton = document.getElementById('geo-btn');
    if (geoButton) {
      geoButton.addEventListener('click', () => {
        if (!navigator.geolocation) return toast(t('common.error'), 'error');
        geoButton.disabled = true;
        navigator.geolocation.getCurrentPosition((position) => {
          coords = { lat: position.coords.latitude, lng: position.coords.longitude };
          document.getElementById('geo-label').textContent = `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`;
          geoButton.disabled = false;
        }, () => {
          geoButton.disabled = false;
          toast(t('common.error'), 'error');
        }, { timeout: 8000 });
      });
    }

    const promoButton = document.getElementById('promo-apply');
    if (promoButton) {
      promoButton.addEventListener('click', () => {
        promoCode = document.getElementById('promo-input').value.trim().toUpperCase();
        toast(promoCode ? `${t('cart.promo')}: ${promoCode}` : t('common.error'), promoCode ? '' : 'error');
      });
    }

    const loginButton = document.getElementById('login-to-order');
    if (loginButton) {
      loginButton.addEventListener('click', () => {
        window.NB.openAuthModal({ onSuccess: () => placeOrder() });
      });
    }

    const placeButton = document.getElementById('place-order');
    if (placeButton) placeButton.addEventListener('click', placeOrder);
  }

  async function placeOrder() {
    const button = document.getElementById('place-order');
    if (button) button.disabled = true;

    const form = document.getElementById('checkout-form');
    const data = new FormData(form);
    const payload = {
      customer_name: String(data.get('customer_name') || '').trim(),
      phone: String(data.get('phone') || '').trim(),
      address: String(data.get('address') || '').trim(),
      house: String(data.get('house') || '').trim(),
      entrance: String(data.get('entrance') || '').trim(),
      floor: String(data.get('floor') || '').trim(),
      apartment: String(data.get('apartment') || '').trim(),
      delivery_note: String(data.get('delivery_note') || '').trim(),
      payment_method: (document.querySelector('input[name="payment_method"]:checked') || {}).value || 'cash',
      promo_code: promoCode || undefined,
      items: cart.items.map((item) => ({
        product_id: item.product_id,
        quantity: item.quantity,
        options: (item.options || []).map((option) => option.id)
      })),
      lat: coords ? coords.lat : null,
      lng: coords ? coords.lng : null
    };

    if (!payload.address || payload.address.length < 5) {
      toast(t('cart.address') + ' — ' + t('common.error'), 'error');
      if (button) button.disabled = false;
      return;
    }
    if (!payload.phone) {
      toast(t('cart.phone'), 'error');
      if (button) button.disabled = false;
      return;
    }

    try {
      const result = await api('/orders', { method: 'POST', body: payload });
      const order = result.order;
      await window.NB.refreshCart();

      if (payload.payment_method !== 'cash') {
        try {
          const payment = await api(`/payments/${order.id}/init`, { method: 'POST', body: { provider: payload.payment_method } });
          if (payment.redirect_url) {
            window.location.href = payment.redirect_url;
            return;
          }
        } catch (error) {
          toast(error.message, 'error');
        }
      }
      window.location.href = `/tracking.html?id=${order.id}&new=1`;
    } catch (error) {
      toast(error.message || t('common.error'), 'error');
      if (button) button.disabled = false;
    }
  }

  async function load() {
    try {
      await window.NB.loadUser();
      await window.NB.loadConfig();
      cart = await api('/cart');
      if (!state.user) {
        try {
          const me = await api('/auth/me');
          if (me.addresses && me.addresses.length) window.NB.state.addresses = me.addresses;
        } catch (_) { /* not logged in */ }
      }
      window.NB.mountFooter();
      if (!cart.items.length) emptyState(); else render();
    } catch (error) {
      root.innerHTML = `<div class="empty-state"><h3>${t('common.error')}</h3><p>${escapeHtml(error.message)}</p></div>`;
    }
  }

  load();
})();
