/* NANO BURGER - staff login */
(function () {
  'use strict';

  const { api, toast } = window.NB;
  const params = new URLSearchParams(window.location.search);
  const next = params.get('next');

  const loginForm = document.getElementById('login-form');
  const setupForm = document.getElementById('setup-form');

  function redirectFor(role) {
    if (next === 'chef' || next === 'courier' || next === 'admin') {
      window.location.href = `/${next}`;
      return;
    }
    if (role === 'chef') window.location.href = '/chef.html';
    else if (role === 'courier') window.location.href = '/courier.html';
    else window.location.href = '/admin.html';
  }

  async function checkSetup() {
    try {
      const status = await api('/auth/setup/status');
      if (status.needs_setup) {
        loginForm.hidden = true;
        setupForm.hidden = false;
        document.getElementById('form-eyebrow').textContent = 'Birinchi sozlash';
        document.getElementById('form-title').textContent = 'Bosh administrator';
        document.getElementById('form-sub').textContent = 'Tizimda hali xodim yo‘q. Birinchi super adminni yarating.';
      }
    } catch (_) { /* keep login form */ }
  }

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(loginForm);
    const button = document.getElementById('login-submit');
    button.disabled = true;
    try {
      const result = await api('/auth/staff/login', {
        method: 'POST',
        body: { identifier: data.get('identifier'), password: data.get('password') }
      });
      await window.NB.loadUser();
      redirectFor(result.user.role);
    } catch (error) {
      toast(error.message, 'error');
      button.disabled = false;
    }
  });

  setupForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(setupForm);
    try {
      await api('/auth/staff/setup', {
        method: 'POST',
        body: {
          full_name: data.get('full_name'),
          email: data.get('email'),
          password: data.get('password')
        }
      });
      await window.NB.loadUser();
      window.location.href = '/admin.html';
    } catch (error) {
      toast(error.message, 'error');
    }
  });

  checkSetup();
})();
