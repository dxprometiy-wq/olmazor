/* NANO BURGER - kitchen display */
(function () {
  'use strict';

  const { t, icon, money, escapeHtml, api, state, toast } = window.NB;

  const COLUMNS = [
    { status: 'NEW', title: 'Yangi buyurtmalar' },
    { status: 'ACCEPTED', title: 'Qabul qilingan' },
    { status: 'COOKING', title: 'Tayyorlanmoqda' },
    { status: 'READY', title: 'Tayyor' },
    { status: 'READY_FOR_PICKUP', title: 'Kuryer kutilmoqda' },
    { status: 'AT_RESTAURANT', title: 'Kuryer keldi' }
  ];

  let orders = [];
  let counts = {};
  let socket = null;
  let audioContext = null;
  let soundOn = true;
  let refreshTimer = null;

  const board = document.getElementById('kitchen-board');

  // --------------------------------------------------------------- helpers ---
  function elapsed(from) {
    const seconds = Math.max(0, Math.floor((Date.now() - new Date(from).getTime()) / 1000));
    return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  }

  function beep(times) {
    if (!soundOn) return;
    try {
      if (!audioContext) audioContext = new (window.AudioContext || window.webkitAudioContext)();
      if (audioContext.state === 'suspended') audioContext.resume();
      const now = audioContext.currentTime;
      for (let i = 0; i < (times || 3); i += 1) {
        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        oscillator.type = 'sine';
        oscillator.frequency.value = i % 2 === 0 ? 880 : 1180;
        gain.gain.setValueAtTime(0.0001, now + i * 0.28);
        gain.gain.exponentialRampToValueAtTime(0.18, now + i * 0.28 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.28 + 0.24);
        oscillator.connect(gain).connect(audioContext.destination);
        oscillator.start(now + i * 0.28);
        oscillator.stop(now + i * 0.28 + 0.26);
      }
    } catch (_) { /* audio not available */ }
  }

  function flash(message) {
    const node = document.getElementById('chef-toast');
    node.textContent = message;
    node.hidden = false;
    clearTimeout(node.hideTimer);
    node.hideTimer = setTimeout(() => { node.hidden = true; }, 3500);
  }

  // --------------------------------------------------------------- actions ---
  async function act(orderId, action) {
    try {
      const response = await api(`/chef/orders/${orderId}/${action}`, { method: 'POST' });
      if (action === 'handover') {
        if (response.waiting) {
          flash('Onlayn kuryer yo‘q — buyurtma navbatda qoldi. Administratorga xabar berildi.');
        } else if (response.invited && response.invited.length) {
          flash(`${response.invited.length} kuryerga taklif yuborildi.`);
        }
      } else {
        flash('Yangilandi');
      }
      load();
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  // ---------------------------------------------------------------- render ---
  function card(order) {
    const items = (order.items || []).map((item) => {
      const options = (item.options || []).map((option) => option.name_uz).join(', ');
      return `<li><span class="qty">${item.quantity}×</span>
        <span>${escapeHtml(item.name_uz)}${options ? `<span class="opts">${escapeHtml(options)}</span>` : ''}</span></li>`;
    }).join('');

    const timeSource = order.accepted_at || order.created_at;
    const late = (Date.now() - new Date(timeSource).getTime()) > 20 * 60 * 1000;

    let actions = '';
    if (order.status === 'NEW') {
      actions = `<button class="btn btn-primary" data-action="accept">QABUL QILISH</button>`;
    } else if (order.status === 'ACCEPTED') {
      actions = `<button class="btn btn-dark" data-action="cooking">TAYYORLASHNI BOSHLASH</button>`;
    } else if (order.status === 'COOKING') {
      actions = `<button class="btn btn-primary" data-action="ready">TAYYOR</button>`;
    } else if (order.status === 'READY') {
      actions = `<button class="btn btn-dark" data-action="handover">KURYERGA TOPSHIRISH</button>`;
    } else if (order.status === 'READY_FOR_PICKUP') {
      actions = order.courier_id
        ? `<div class="kitchen-courier">${icon('bike', 13)} ${escapeHtml(order.courier_name || 'Kuryer')} · ${order.pickup_confirmed_at ? 'Topshirildi' : 'Yo‘lda'}</div>`
        : `<div class="kitchen-courier">${icon('clock', 13)} Kuryer qidirilmoqda...</div>
           <button class="btn btn-outline" data-action="handover">QAYTA YUBORISH</button>`;
    } else if (order.status === 'AT_RESTAURANT') {
      actions = `
        <div class="kitchen-courier">${icon('scooter', 13)} ${escapeHtml(order.courier_name || 'Kuryer')} restoranda</div>
        <button class="btn btn-primary" data-action="confirm-pickup">TOPShIRISHNI TASDIQLASH</button>`;
    }

    return `
      <article class="kitchen-card ${order.status === 'NEW' ? 'is-new' : ''}" data-order="${order.id}">
        <div class="kitchen-card-top">
          <div>
            <div class="kitchen-order-num">${escapeHtml(order.order_number)}</div>
            <div class="kitchen-customer">${escapeHtml(order.customer_name || '')} · ${escapeHtml(order.phone || order.customer_phone || '')}</div>
          </div>
          <span class="kitchen-timer ${late ? 'late' : ''}" data-timer="${order.id}" data-start="${timeSource}">${elapsed(timeSource)}</span>
        </div>
        <ul class="kitchen-items">${items}</ul>
        ${order.delivery_note ? `<div class="kitchen-note">${escapeHtml(order.delivery_note)}</div>` : ''}
        <div class="kitchen-total"><span>${escapeHtml(order.address || '')}</span><strong>${money(order.total)}</strong></div>
        <div class="kitchen-actions">${actions}</div>
        <div class="kitchen-hint">${order.payment_method === 'cash' ? 'NAQD' : order.payment_method.toUpperCase()} · ${order.item_count || ''}</div>
      </article>`;
  }

  function render() {
    board.innerHTML = COLUMNS.map((column) => {
      const list = orders.filter((order) => order.status === column.status);
      return `
        <section class="kitchen-col col-${column.status.toLowerCase()}">
          <header class="kitchen-col-head">
            <h3>${column.title}</h3>
            <span class="col-count">${list.length}</span>
          </header>
          ${list.length ? list.map(card).join('') : '<div class="kitchen-col-empty">Bo‘sh</div>'}
        </section>`;
    }).join('');

    board.querySelectorAll('[data-order]').forEach((node) => {
      const orderId = node.dataset.order;
      node.querySelectorAll('[data-action]').forEach((button) => {
        button.addEventListener('click', () => act(orderId, button.dataset.action));
      });
    });

    document.getElementById('chef-summary').innerHTML = `
      <div class="chef-stat"><strong>${counts.new_orders || 0}</strong><span>Yangi</span></div>
      <div class="chef-stat"><strong>${counts.cooking || 0}</strong><span>Tayyorlanmoqda</span></div>
      <div class="chef-stat"><strong>${counts.ready || 0}</strong><span>Tayyor</span></div>
      <div class="chef-stat"><strong>${counts.waiting_courier || 0}</strong><span>Kuryer kutmoqda</span></div>
      <div class="chef-stat"><strong>${counts.delivered_today || 0}</strong><span>Bugun yetkazildi</span></div>`;
  }

  function tick() {
    document.querySelectorAll('[data-timer]').forEach((node) => {
      node.textContent = elapsed(node.dataset.start);
    });
  }

  // ------------------------------------------------------------------ load ---
  async function load() {
    try {
      const data = await api('/chef/orders');
      const previousNew = counts.new_orders || 0;
      orders = data.orders || [];
      counts = data.counts || {};
      render();
      if ((counts.new_orders || 0) > previousNew) {
        beep(3);
        if (navigator.vibrate) navigator.vibrate([120, 80, 120]);
      }
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        window.location.href = '/staff-login.html?next=chef';
        return;
      }
      toast(error.message, 'error');
    }
  }

  function scheduleLoad() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(load, 300);
  }

  async function boot() {
    await window.NB.loadUser();
    await window.NB.loadConfig();
    if (!state.user || !['chef', 'admin', 'super_admin', 'manager'].includes(state.user.role)) {
      window.location.href = '/staff-login.html?next=chef';
      return;
    }
    document.getElementById('chef-name').textContent = state.user.full_name || state.user.email || '';

    const clock = () => {
      document.getElementById('chef-clock').textContent = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    };
    clock();
    setInterval(clock, 1000);
    setInterval(tick, 1000);

    document.getElementById('sound-toggle').addEventListener('click', (event) => {
      soundOn = !soundOn;
      event.currentTarget.textContent = soundOn ? 'Ovoz: yoniq' : 'Ovoz: o‘chiq';
      if (soundOn) beep(1);
    });
    document.getElementById('profile-btn').addEventListener('click', () => {
      window.NBStaffProfile.open({
        onSaved: (user) => { document.getElementById('chef-name').textContent = user.full_name || user.email || ''; }
      });
    });
    document.getElementById('logout').addEventListener('click', async () => {
      await api('/auth/logout', { method: 'POST' });
      window.location.href = '/staff-login.html';
    });

    await load();
    setInterval(load, 20000);

    socket = io({ transports: ['websocket', 'polling'] });
    ['NEW_ORDER', 'ORDER_UPDATED', 'COURIER_AT_RESTAURANT', 'PICKUP_CONFIRMED'].forEach((eventName) => {
      socket.on(eventName, () => {
        if (eventName === 'NEW_ORDER') {
          beep(3);
          if (navigator.vibrate) navigator.vibrate([120, 80, 120]);
          flash('Yangi buyurtma keldi!');
        }
        scheduleLoad();
      });
    });
  }

  boot();
})();
