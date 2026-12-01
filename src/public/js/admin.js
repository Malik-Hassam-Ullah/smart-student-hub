(function () {
  // Sidebar mobile toggle
  const sidebarToggle = document.getElementById('wpSidebarToggle');
  const sidebar = document.getElementById('wpSidebar');
  if (sidebarToggle && sidebar) {
    sidebarToggle.addEventListener('click', () => {
      sidebar.classList.toggle('open');
    });
  }

  // Collapsible submenu headers
  document.querySelectorAll('.wp-menu-toggle').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      btn.closest('.wp-menu-group')?.classList.toggle('open');
    });
  });

  // Select-all checkboxes in WP tables
  document.querySelectorAll('.wp-select-all').forEach((master) => {
    master.addEventListener('change', () => {
      const form = master.closest('form') || document;
      form.querySelectorAll('.wp-row-check').forEach((cb) => {
        cb.checked = master.checked;
      });
    });
  });

  // Confirm dialogs on destructive buttons
  document.querySelectorAll('[data-confirm]').forEach((el) => {
    el.addEventListener('click', (e) => {
      const msg = el.getAttribute('data-confirm') || 'Are you sure?';
      if (!window.confirm(msg)) {
        e.preventDefault();
      }
    });
  });

  // Quick Edit toggle in Resources table
  document.querySelectorAll('.js-quick-edit-open').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const id = btn.getAttribute('data-id');
      const row = document.getElementById(`quick-edit-${id}`);
      if (row) row.style.display = row.style.display === 'none' ? 'table-row' : 'none';
    });
  });

  document.querySelectorAll('.js-quick-edit-save').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      const row = document.getElementById(`quick-edit-${id}`);
      const csrf = document.querySelector('meta[name="csrf-token"]')?.content || '';
      const payload = {
        title: row.querySelector('[name="qe_title"]').value,
        course_code: row.querySelector('[name="qe_course_code"]').value,
        semester: row.querySelector('[name="qe_semester"]').value,
        status: row.querySelector('[name="qe_status"]').value,
      };
      const res = await fetch(`/admin/resources/${id}/quick-edit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (json.ok) {
        window.location.reload();
      } else {
        window.alert(json.error || 'Quick edit failed');
      }
    });
  });

  // Copy URL buttons in Media Library
  document.querySelectorAll('.js-copy-url').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const url = btn.getAttribute('data-url');
      try {
        await navigator.clipboard.writeText(url);
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = 'Copy URL'; }, 1500);
      } catch {
        window.prompt('Copy URL:', url);
      }
    });
  });
})();
