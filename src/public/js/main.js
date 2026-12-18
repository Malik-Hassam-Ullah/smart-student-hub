(function () {
  // 1. Dark Mode Toggle
  const root = document.documentElement;
  const themeBtn = document.getElementById('themeToggle');
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem('sh_theme', next); } catch {}
    });
  }

  // 2. Mobile Nav Drawer
  const navBtn = document.getElementById('navToggle');
  const drawer = document.getElementById('mobileDrawer');
  const account = document.querySelector('.account-menu');
  if (account) {
    document.addEventListener('click', event => {
      if (!account.contains(event.target)) account.open = false;
    });
    document.addEventListener('focusin', event => {
      if (!account.contains(event.target)) account.open = false;
    });
    account.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        account.open = false;
        account.querySelector('summary').focus();
      }
    });
  }
  if (navBtn && drawer) {
    const bar = navBtn.closest('.header-inner');
    const nav = bar.querySelector('.main-nav');
    // Custom menu labels can exceed the available width even on desktop.
    function fitNavigation() {
      bar.classList.remove('compact');
      if (nav.scrollWidth > nav.clientWidth + 1) bar.classList.add('compact');
      if (!navBtn.offsetWidth && drawer.classList.contains('open')) navBtn.click();
      if (account && !account.offsetWidth) account.open = false;
    }
    window.addEventListener('resize', fitNavigation);
    document.fonts?.ready.then(fitNavigation);
    bar.querySelector('img.brand-custom-img')?.addEventListener('load', fitNavigation);
    navBtn.addEventListener('click', () => {
      const open = drawer.classList.toggle('open');
      if (open && account) account.open = false;
      navBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      navBtn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    });
    fitNavigation();
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && drawer.classList.contains('open')) {
        navBtn.click();
        navBtn.focus();
      }
    });
    document.addEventListener('click', (event) => {
      if (drawer.classList.contains('open') && !drawer.contains(event.target) && !navBtn.contains(event.target)) navBtn.click();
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

  // 6. Live Course-Code & Resource Autocomplete
  const liveInput = document.getElementById('liveSearchInput');
  const acBox = document.getElementById('liveAutocompleteBox');
  if (liveInput && acBox) {
    let acTimer = null;
    let sequence = 0;
    function dismiss() {
      sequence++;
      clearTimeout(acTimer);
      acBox.classList.remove('open');
    }
    liveInput.form.parentElement.addEventListener('keydown', (event) => {
      if (!acBox.classList.contains('open')) return;
      if (event.key === 'Escape') {
        dismiss();
        liveInput.focus();
      }
      if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        const links = [liveInput, ...acBox.querySelectorAll('a')];
        const index = links.indexOf(document.activeElement);
        links[(index + (event.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length].focus();
      }
    });
    function esc(s) {
      const d = document.createElement('div');
      d.textContent = s == null ? '' : String(s);
      return d.innerHTML;
    }
    liveInput.addEventListener('input', () => {
      dismiss();
      const current = sequence;
      const val = liveInput.value.trim();
      if (val.length < 2) {
        acBox.classList.remove('open');
        acBox.innerHTML = '';
        return;
      }
      acTimer = setTimeout(async () => {
        try {
          const res = await fetch('/api/autocomplete?q=' + encodeURIComponent(val));
          const json = await res.json();
          if (!json.ok || current !== sequence) return;
          const { codes, resources, quizzes } = json.data;
          if (!codes.length && !resources.length && !quizzes.length) {
            acBox.innerHTML = `<div class="ac-item"><span>No instant match for "${esc(val)}"</span><a href="/requests?code=${encodeURIComponent(val)}">Request it →</a></div>`;
            acBox.classList.add('open');
            return;
          }
          let html = '';
          if (codes.length) {
            html += '<div class="ac-group-title">Course Hubs (All Materials + Quizzes)</div>';
            codes.forEach((c) => {
              html += `<a class="ac-item" href="/course/${encodeURIComponent(c)}"><strong>📚 Course Code ${esc(c)} Hub</strong><span class="badge">Open All</span></a>`;
            });
          }
          if (resources.length) {
            html += '<div class="ac-group-title">Resources</div>';
            resources.forEach((r) => {
              html += `<a class="ac-item" href="/resource/${encodeURIComponent(r.slug)}"><span>${esc(r.title)}</span><span class="badge">${esc(r.format || 'PDF')}</span></a>`;
            });
          }
          if (quizzes.length) {
            html += '<div class="ac-group-title">Workshop Quizzes</div>';
            quizzes.forEach((q) => {
              html += `<a class="ac-item" href="/quiz/${encodeURIComponent(q.slug)}"><span>📝 ${esc(q.title)}</span><span class="badge badge-accent">${esc(q.course_code || 'Quiz')}</span></a>`;
            });
          }
          acBox.innerHTML = html;
          acBox.classList.add('open');
        } catch {}
      }, 220);
    });
    document.addEventListener('click', (e) => {
      if (!liveInput.contains(e.target) && !acBox.contains(e.target)) dismiss();
    });
  }

  // 7. Bookmark ("Save to Study Folder") Toggle
  document.querySelectorAll('[data-bookmark-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const csrf = document.querySelector('meta[name="csrf-token"]')?.content || '';
      const itemId = btn.getAttribute('data-bookmark-id');
      const itemType = btn.getAttribute('data-bookmark-type') || 'resource';
      btn.disabled = true;
      try {
      const res = await fetch('/api/bookmarks/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ item_id: itemId, item_type: itemType }),
      });
      if (res.status === 401) {
        window.location.href = '/login?next=' + encodeURIComponent(window.location.pathname);
        return;
      }
      const json = await res.json();
      if (json.ok) {
        const saved = json.data.bookmarked;
        btn.textContent = saved ? '★ Saved in Study Folder' : '☆ Save to Study Folder';
        btn.setAttribute('aria-pressed', String(saved));
        window.showToast(saved ? 'Saved to My Study Folder!' : 'Removed from Study Folder.');
      } else {
        window.showToast(json.error || 'Could not update your study folder.');
      }
      } catch {
        window.showToast('Could not update your study folder. Please try again.');
      } finally {
        btn.disabled = false;
      }
    });
  });

  // 8. PWA Service Worker Registration
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
})();
