(function () {
  // 1. Dark Mode Toggle
  const root = document.documentElement;
  const savedTheme = localStorage.getItem('sh_theme');
  if (savedTheme === 'dark' || savedTheme === 'light') {
    root.setAttribute('data-theme', savedTheme);
  }
  const themeBtn = document.getElementById('themeToggle');
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      localStorage.setItem('sh_theme', next);
    });
  }

  // 2. Mobile Nav Drawer
  const navBtn = document.getElementById('navToggle');
  const drawer = document.getElementById('mobileDrawer');
  if (navBtn && drawer) {
    navBtn.addEventListener('click', () => {
      const open = drawer.classList.toggle('open');
      navBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  // 3. Toast helper
  window.showToast = function (msg) {
    let container = document.getElementById('toastContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toastContainer';
      container.className = 'toast-container';
      document.body.appendChild(container);
    }
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  };

  // 4. Share Button on Resource / Blog Detail
  document.querySelectorAll('[data-share-url]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const url = btn.getAttribute('data-share-url') || window.location.href;
      const title = btn.getAttribute('data-share-title') || document.title;
      if (navigator.share) {
        try {
          await navigator.share({ title, url });
          return;
        } catch {}
      }
      try {
        await navigator.clipboard.writeText(url);
        window.showToast('Link copied to clipboard!');
      } catch {
        window.prompt('Copy this link:', url);
      }
    });
  });

  // 5. AJAX Comment Submission
  document.querySelectorAll('form[data-ajax-comment]').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const csrf = document.querySelector('meta[name="csrf-token"]')?.content || '';
      const fd = new FormData(form);
      const payload = Object.fromEntries(fd.entries());
      const btn = form.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;

      try {
        const res = await fetch('/api/comments', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrf,
          },
          body: JSON.stringify(payload),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) {
          window.showToast(json.error || 'Could not post comment.');
        } else {
          form.reset();
          if (json.data.pendingModeration) {
            window.showToast('Comment submitted! It will appear once approved by admin.');
          } else {
            window.showToast('Comment posted!');
            window.location.reload();
          }
        }
      } catch {
        window.showToast('Network error submitting comment.');
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  });

  // 6. PWA Service Worker Registration
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
})();
