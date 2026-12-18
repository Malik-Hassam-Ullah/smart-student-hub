(function () {
  const dropdown = document.querySelector('.wp-dropdown');
  const menuButton = dropdown.querySelector('button');
  function setMenu(open) {
    dropdown.classList.toggle('open', open);
    menuButton.setAttribute('aria-expanded', String(open));
  }
  menuButton.addEventListener('click', () => setMenu(!dropdown.classList.contains('open')));
  document.addEventListener('click', event => {
    if (!dropdown.contains(event.target)) setMenu(false);
    if (!event.target.closest('#wpSidebar, #wpSidebarToggle')) sidebar?.classList.remove('open');
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (dropdown.classList.contains('open')) menuButton.focus();
    setMenu(false);
    sidebar?.classList.remove('open');
  });

  // Add a missing choice without leaving an unfinished form.
  function attachCreator(select, kind) {
    if (!select || document.body.dataset.role !== 'admin') return;
    const label = kind === 'program' ? 'program' : 'category';
    const details = document.createElement('details');
    details.className = 'inline-create';
    details.innerHTML = '<summary>+ New ' + label + '</summary>' +
      '<div><input class="wp-input" dir="auto" maxlength="100" aria-label="New ' + label +
      ' name" placeholder="Name"><button class="wp-btn" type="button">Add</button></div><small role="status"></small>';
    select.after(details);
    const input = details.querySelector('input');
    const add = details.querySelector('button');
    const status = details.querySelector('small');
    details.addEventListener('toggle', () => { if (details.open) input.focus(); });
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); add.click(); }
    });
    add.addEventListener('click', async () => {
      if (!input.value.trim()) { status.textContent = 'Enter a name first.'; return; }
      add.disabled = true;
      status.textContent = 'Saving…';
      try {
        const response = await fetch('/admin/catalog/' + kind + '/save', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]').content },
          body: JSON.stringify({ name: input.value.trim() }),
        });
        const result = await response.json();
        if (!result.ok) { status.textContent = result.error; return; }
        const item = result.item;
        select.add(new Option(item.name, kind === 'resource' ? item.slug : item.id, false, true));
        status.textContent = input.value = '';
        details.open = false;
        select.focus();
      } catch {
        status.textContent = 'Unable to save. Check your connection and try again.';
      } finally {
        add.disabled = false;
      }
    });
  }
  attachCreator(document.querySelector('#resourceForm [name=category]'), 'resource');
  attachCreator(document.querySelector('#resourceForm [name=program_id], #quizAdminForm [name=program_id]'), 'program');
  attachCreator(document.querySelector('#postForm [name=category_id]'), 'blog');

  document.querySelectorAll('.wp-editor-layout [name=status]').forEach(select => {
    const button = select.form.querySelector('button[type=submit]');
    const original = button.textContent;
    function syncLabel() {
      button.textContent = select.value === 'draft' ? 'Save draft' : select.value === 'trash' ? 'Move to trash' : original;
    }
    select.addEventListener('change', syncLabel);
    syncLabel();
  });
  const file = document.getElementById('r_file_upload');
  function fillFileDetails(upload) {
    const ext = upload.name.split('.').pop().toLowerCase();
    const formats = { pdf:'PDF', doc:'MS Word (DOCX)', docx:'MS Word (DOCX)', ppt:'Slides', pptx:'Slides' };
    document.getElementById('r_format').value = formats[ext] || 'Other';
    document.getElementById('r_size').value = upload.size > 1048576 ? (upload.size / 1048576).toFixed(1) + ' MB' : Math.ceil(upload.size / 1024) + ' KB';
    const title = document.getElementById('r_title');
    if (!title.value.trim()) title.value = upload.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  }
  file?.addEventListener('change', () => {
    if (file.files[0]) fillFileDetails(file.files[0]);
  });
  document.getElementById('r_file_url')?.addEventListener('input', event => {
    event.target.form.elements.file_path.value = '';
  });
  document.querySelectorAll('input[type=file]:not([multiple])').forEach(upload => {
    const field = { resource_file:'file_url', thumbnail_file:'thumbnail_url', cover_file:'cover_url',
      logo_file:'logo_url', favicon_file:'favicon_url' }[upload.name];
    const target = field && upload.form.elements[field];
    if (!target) return;
    const choose = document.createElement('button');
    choose.type = 'button';
    choose.className = 'wp-btn pick-media';
    choose.textContent = 'Choose from library';
    upload.after(choose);
    choose.addEventListener('click', () => {
      const dialog = document.createElement('dialog');
      dialog.className = 'file-picker';
      dialog.setAttribute('aria-label', 'Media library');
      dialog.innerHTML = '<header><strong>Media library</strong><button class="wp-btn">Close</button></header>' +
        '<input type="search" aria-label="Search files" placeholder="Search file names" class="wp-input">' +
        '<div role="status"></div><section></section><footer><button class="wp-btn">Previous</button><button class="wp-btn">Next</button></footer>';
      const [close, prev, next] = dialog.querySelectorAll('button');
      const search = dialog.querySelector('input');
      const results = dialog.querySelector('section');
      const status = dialog.querySelector('[role=status]');
      let page = 1, timer, sequence = 0;
      async function loadPage() {
        const current = ++sequence;
        results.replaceChildren();
        status.textContent = 'Loading…';
        prev.disabled = next.disabled = true;
        try {
          const query = new URLSearchParams({ picker:1, q:search.value, page, type:upload === file ? 'all' : 'image' });
          const response = await fetch('/admin/media?' + query);
          const listing = await response.json();
          if (current !== sequence) return;
          if (!response.ok) throw new Error();
          status.textContent = listing.total ? 'Page ' + page + ' of ' + listing.totalPages : 'No files found. Upload a file from your device.';
          prev.disabled = page === 1;
          next.disabled = page >= listing.totalPages;
          listing.items.forEach(item => {
            const row = document.createElement('button');
            row.type = 'button';
            row.textContent = item.file_name;
            if (item.mime?.startsWith('image/')) {
              const img = document.createElement('img');
              img.src = item.url;
              img.alt = '';
              row.prepend(img);
            }
            row.onclick = () => {
              upload.value = '';
              target.value = item.url;
              if (upload === file) {
                upload.form.elements.file_path.value = item.path;
                fillFileDetails({ name:item.file_name, size:item.size });
              }
              dialog.close();
              target.focus();
            };
            results.append(row);
          });
        } catch {
          if (current === sequence) status.textContent = 'Could not load files. Reopen the library to retry.';
        }
      }
      close.onclick = () => dialog.close();
      prev.onclick = () => { page--; loadPage(); };
      next.onclick = () => { page++; loadPage(); };
      search.oninput = () => {
        clearTimeout(timer);
        timer = setTimeout(() => { page = 1; loadPage(); }, 220);
      };
      dialog.onclose = () => { clearTimeout(timer); dialog.remove(); };
      document.body.append(dialog);
      dialog.showModal();
      search.focus();
      loadPage();
    });
  });
  document.getElementById('r_video_url')?.addEventListener('input', event => {
    if (event.target.value && !file.files.length) document.getElementById('r_format').value = 'Video';
  });
  document.querySelectorAll('details input').forEach(input => input.addEventListener('invalid', () => {
    input.closest('details').open = true;
  }));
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
