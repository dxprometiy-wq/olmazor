/* NANO BURGER - staff profile dialog (admin / chef / courier). Vanilla JS. */
(function () {
  'use strict';

  const { api, toast, escapeHtml: esc, openModal, closeModal, state } = window.NB;

  const ROLE_LABEL = {
    super_admin: 'Bosh admin', admin: 'Admin', manager: 'Menejer', chef: 'Oshpaz', courier: 'Kuryer'
  };

  /**
   * Opens the profile dialog for the signed-in staff member.
   * options.onSaved(user) runs after a successful save.
   */
  async function open(options) {
    const opts = options || {};
    let user = state.user;
    try {
      const data = await api('/auth/me');
      user = data.user || user;
    } catch (_) { /* keep cached user */ }
    if (!user) return;

    const host = openModal(`
      <h3>Profil</h3>
      <p class="muted" style="margin:4px 0 16px">${esc(ROLE_LABEL[user.role] || user.role || '')}${user.email ? ` · ${esc(user.email)}` : ''}</p>
      <form id="staff-profile-form">
        <label class="field"><span>Ism familiya</span>
          <input name="full_name" value="${esc(user.full_name || '')}" required minlength="2" maxlength="120">
        </label>
        <label class="field"><span>Telefon</span>
          <input name="phone" value="${esc(user.phone || '')}" placeholder="+998901234567" inputmode="tel" autocomplete="tel">
        </label>
        <button class="btn btn-dark btn-sm" type="submit">Saqlash</button>
      </form>`);

    const form = host.querySelector('#staff-profile-form');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      try {
        const body = { full_name: form.full_name.value.trim() };
        const phone = form.phone.value.trim();
        if (phone && phone !== (user.phone || '')) body.phone = phone;
        const result = await api('/auth/me', { method: 'PATCH', body });
        state.user = result.user;
        toast('Saqlandi');
        closeModal();
        if (typeof opts.onSaved === 'function') opts.onSaved(result.user);
      } catch (error) {
        toast(error.message, 'error');
        button.disabled = false;
      }
    });
  }

  window.NBStaffProfile = { open };
})();
