/* Tasks — PWA companion to the Android app (com.cassey88.tasks).
   Data lives in localStorage; the export format matches the Android app exactly. */

const APP_VERSION = '1.0';
const STORE_KEY = 'tasks_pwa_data';
const PREF_KEY = 'tasks_pwa_prefs';

const SORTS = [
  ['MANUAL', 'My order'],
  ['CREATED_DESC', 'Date created (newest)'],
  ['CREATED_ASC', 'Date created (oldest)'],
  ['ALPHA', 'Alphabetical'],
];

/* ---------------- state ---------------- */

let data = { lists: [], tasks: [] };
let prefs = { sort: 'MANUAL', hideCompleted: false };
let selectedListId = null;      // null = My Tasks (everything)
let query = '';
let collapsedCompleted = false;
let editingId = null;

const $ = (id) => document.getElementById(id);
const uid = () => Date.now() + Math.floor(Math.random() * 100000);
const capitalise = (s) => {
  const t = (s || '').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
};

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) data = JSON.parse(raw);
  } catch (e) { /* start fresh if corrupt */ }
  try {
    const p = localStorage.getItem(PREF_KEY);
    if (p) prefs = Object.assign(prefs, JSON.parse(p));
  } catch (e) { /* defaults */ }

  if (!Array.isArray(data.lists)) data.lists = [];
  if (!Array.isArray(data.tasks)) data.tasks = [];
  if (data.lists.length === 0) {
    data.lists.push({ id: uid(), name: 'Grocery' });
    save();
  }
  if (selectedListId === null && data.lists.length) selectedListId = data.lists[0].id;
}

function save() {
  localStorage.setItem(STORE_KEY, JSON.stringify(data));
}
function savePrefs() {
  localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
}

/* ---------------- derived ---------------- */

function visibleTasks() {
  let list = data.tasks.filter((t) => selectedListId === null || t.listId === selectedListId);
  if (query.trim()) {
    const q = query.trim().toLowerCase();
    list = list.filter(
      (t) => t.title.toLowerCase().includes(q) || (t.notes || '').toLowerCase().includes(q)
    );
  }
  if (prefs.hideCompleted) list = list.filter((t) => !t.completed);

  const cmp = {
    MANUAL: (a, b) => (a.position - b.position) || (a.createdAt - b.createdAt),
    CREATED_DESC: (a, b) => b.createdAt - a.createdAt,
    CREATED_ASC: (a, b) => a.createdAt - b.createdAt,
    ALPHA: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }),
  }[prefs.sort] || ((a, b) => a.position - b.position);

  return list.sort(cmp);
}

function nextPosition(listId) {
  const inList = data.tasks.filter((t) => t.listId === listId);
  return inList.length ? Math.max(...inList.map((t) => t.position || 0)) + 1 : 1;
}

/* ---------------- rendering ---------------- */

function render() {
  const list = data.lists.find((l) => l.id === selectedListId);
  $('listTitle').textContent = selectedListId === null ? 'My Tasks' : (list ? list.name : 'Tasks');

  const all = visibleTasks();
  const active = all.filter((t) => !t.completed);
  const done = all.filter((t) => t.completed);

  const box = $('taskList');
  box.innerHTML = '';

  active.forEach((t) => box.appendChild(taskRow(t, true)));

  if (done.length) {
    const h = document.createElement('div');
    h.className = 'group-header';
    h.innerHTML = `<span>Completed</span><span class="chev">${collapsedCompleted ? '&#9660;' : '&#9650;'}</span>`;
    h.onclick = () => { collapsedCompleted = !collapsedCompleted; render(); };
    box.appendChild(h);
    if (!collapsedCompleted) done.forEach((t) => box.appendChild(taskRow(t, false)));
  }

  $('emptyState').hidden = all.length > 0;
  $('activeCount').textContent = data.tasks.filter((t) => !t.completed).length;
  $('hideLabel').textContent = prefs.hideCompleted ? 'Show completed' : 'Hide completed';
  renderLists();
}

function taskRow(task, draggable) {
  const row = document.createElement('div');
  row.className = 'task' + (task.completed ? ' done' : '');
  row.dataset.id = task.id;

  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.className = 'cb';
  cb.checked = !!task.completed;
  cb.onclick = (e) => {
    e.stopPropagation();
    task.completed = cb.checked;
    save();
    render();
  };

  const name = document.createElement('div');
  name.className = 'name';
  name.textContent = task.title;

  row.appendChild(cb);
  row.appendChild(name);
  row.onclick = () => openEditor(task.id);

  if (draggable && prefs.sort === 'MANUAL') attachDrag(row, task);
  return row;
}

function renderLists() {
  const box = $('listContainer');
  box.innerHTML = '';
  data.lists.forEach((l) => {
    const row = document.createElement('div');
    row.className = 'list-row' + (l.id === selectedListId ? ' active' : '');
    const label = document.createElement('span');
    label.textContent = l.name;
    label.style.flex = '1';
    label.onclick = () => { selectedListId = l.id; closeDrawer(); render(); };
    const del = document.createElement('span');
    del.className = 'del';
    del.innerHTML = '&#128465;';
    del.onclick = (e) => {
      e.stopPropagation();
      if (!confirm(`Delete list "${l.name}" and its tasks?`)) return;
      data.tasks = data.tasks.filter((t) => t.listId !== l.id);
      data.lists = data.lists.filter((x) => x.id !== l.id);
      if (selectedListId === l.id) selectedListId = data.lists[0] ? data.lists[0].id : null;
      save();
      render();
    };
    row.appendChild(label);
    row.appendChild(del);
    box.appendChild(row);
  });
}

/* ---------------- drag to reorder ---------------- */

function attachDrag(row, task) {
  let timer = null;
  let dragging = false;
  let startY = 0;
  let offset = 0;
  let height = 0;
  let order = [];

  const begin = () => {
    dragging = true;
    height = row.offsetHeight;
    row.classList.add('dragging');
    order = Array.from(row.parentNode.querySelectorAll('.task')).filter(
      (el) => !el.classList.contains('done')
    );
    if (navigator.vibrate) navigator.vibrate(12);
  };

  const move = (y) => {
    offset = y - startY;
    row.style.transform = `translateY(${offset}px)`;
    const idx = order.indexOf(row);
    if (offset > height / 2 && idx < order.length - 1) {
      const other = order[idx + 1];
      row.parentNode.insertBefore(row, other.nextSibling);
      order.splice(idx, 1);
      order.splice(idx + 1, 0, row);
      startY += height;
      offset -= height;
      row.style.transform = `translateY(${offset}px)`;
    } else if (offset < -height / 2 && idx > 0) {
      const other = order[idx - 1];
      row.parentNode.insertBefore(row, other);
      order.splice(idx, 1);
      order.splice(idx - 1, 0, row);
      startY -= height;
      offset += height;
      row.style.transform = `translateY(${offset}px)`;
    }
  };

  const finish = () => {
    clearTimeout(timer);
    if (!dragging) return;
    dragging = false;
    row.classList.remove('dragging');
    row.style.transform = '';
    // Persist the on-screen order
    order.forEach((el, i) => {
      const t = data.tasks.find((x) => String(x.id) === el.dataset.id);
      if (t) t.position = i + 1;
    });
    prefs.sort = 'MANUAL';
    savePrefs();
    save();
    render();
  };

  row.addEventListener('touchstart', (e) => {
    startY = e.touches[0].clientY;
    timer = setTimeout(begin, 380);
  }, { passive: true });

  row.addEventListener('touchmove', (e) => {
    if (!dragging) {
      // moved before the long-press fired -> it's a scroll, not a drag
      if (Math.abs(e.touches[0].clientY - startY) > 8) clearTimeout(timer);
      return;
    }
    e.preventDefault();
    move(e.touches[0].clientY);
  }, { passive: false });

  row.addEventListener('touchend', finish);
  row.addEventListener('touchcancel', finish);

  // Mouse support, handy when testing in a desktop browser
  row.addEventListener('mousedown', (e) => {
    startY = e.clientY;
    timer = setTimeout(begin, 380);
    const mm = (ev) => { if (dragging) { ev.preventDefault(); move(ev.clientY); } };
    const mu = () => {
      document.removeEventListener('mousemove', mm);
      document.removeEventListener('mouseup', mu);
      finish();
    };
    document.addEventListener('mousemove', mm);
    document.addEventListener('mouseup', mu);
  });
}

/* ---------------- editor ---------------- */

function openEditor(id) {
  editingId = id;
  const t = data.tasks.find((x) => x.id === id);
  $('editTitle').value = t ? t.title : '';
  $('editNotes').value = t ? (t.notes || '') : '';
  $('editDone').checked = t ? !!t.completed : false;
  $('editDelete').style.visibility = t ? 'visible' : 'hidden';
  $('editor').hidden = false;
}

function closeEditor() {
  $('editor').hidden = true;
  editingId = null;
}

function saveEditor() {
  const title = capitalise($('editTitle').value);
  const notes = $('editNotes').value;
  if (!title && !notes.trim()) { closeEditor(); render(); return; }

  let t = data.tasks.find((x) => x.id === editingId);
  if (t) {
    t.title = title;
    t.notes = notes;
    t.completed = $('editDone').checked;
  } else {
    const listId = selectedListId || (data.lists[0] && data.lists[0].id);
    data.tasks.push({
      id: uid(), listId, title, notes,
      completed: $('editDone').checked,
      position: nextPosition(listId),
      createdAt: Date.now(),
    });
  }
  save();
  closeEditor();
  render();
}

/* ---------------- import / export ---------------- */

function pad(n) { return String(n).padStart(2, '0'); }
function stamp(d) {
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ` +
         `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fileStamp(d) {
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
}

function buildExport() {
  return JSON.stringify({
    format: 'com.cassey88.tasks',
    formatVersion: 1,
    exportedAt: stamp(new Date()),
    lists: data.lists.map((l) => ({
      name: l.name,
      tasks: data.tasks.filter((t) => t.listId === l.id).map((t) => ({
        title: t.title,
        notes: t.notes || '',
        completed: !!t.completed,
        priority: 0,
        repeatMode: 'NONE',
        tags: '',
        createdAt: t.createdAt,
      })),
    })),
  }, null, 2);
}

function doExport() {
  const blob = new Blob([buildExport()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `tasks-backup-${fileStamp(new Date())}.json`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast('Tasks exported');
}

function doImport(text) {
  let root;
  try { root = JSON.parse(text); } catch (e) { toast('Import failed: not a valid file'); return; }
  const incoming = Array.isArray(root.lists) ? root.lists : [];
  let imported = 0;
  let skipped = 0;

  incoming.forEach((lo) => {
    const name = capitalise(lo.name || 'Imported');
    let list = data.lists.find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (!list) { list = { id: uid(), name }; data.lists.push(list); }

    const seen = new Set(
      data.tasks.filter((t) => t.listId === list.id).map((t) => t.title.trim().toLowerCase())
    );
    (lo.tasks || []).forEach((to) => {
      const title = capitalise(to.title || '');
      if (!title) return;
      const key = title.trim().toLowerCase();
      if (seen.has(key)) { skipped++; return; }   // same name in the same list
      seen.add(key);
      data.tasks.push({
        id: uid(),
        listId: list.id,
        title,
        notes: to.notes || '',
        completed: !!to.completed,
        position: nextPosition(list.id),
        createdAt: to.createdAt || Date.now(),
      });
      imported++;
    });
  });

  save();
  render();
  let msg = `Imported ${imported} task${imported === 1 ? '' : 's'}`;
  if (skipped) msg += `, skipped ${skipped} duplicate${skipped === 1 ? '' : 's'}`;
  toast(msg);
}

/* ---------------- ui plumbing ---------------- */

let toastTimer = null;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

function openDrawer() {
  $('drawer').classList.add('open');
  $('scrim').hidden = false;
}
function closeDrawer() {
  $('drawer').classList.remove('open');
  $('scrim').hidden = true;
}
function closeMenus() {
  $('sortMenu').hidden = true;
  $('moreMenu').hidden = true;
}

function buildSortMenu() {
  const box = $('sortMenu');
  box.innerHTML = '';
  SORTS.forEach(([key, label]) => {
    const b = document.createElement('button');
    b.textContent = label;
    if (prefs.sort === key) b.className = 'selected';
    b.onclick = () => {
      prefs.sort = key;
      savePrefs();
      closeMenus();
      render();
    };
    box.appendChild(b);
  });
}

function wire() {
  $('version').textContent = APP_VERSION;

  $('menuBtn').onclick = openDrawer;
  $('gearBtn').onclick = openDrawer;
  $('scrim').onclick = () => { closeDrawer(); closeMenus(); };

  $('allTasksBtn').onclick = () => { selectedListId = null; closeDrawer(); render(); };

  $('addListBtn').onclick = () => {
    const name = prompt('New list name');
    if (!name || !name.trim()) return;
    const l = { id: uid(), name: capitalise(name) };
    data.lists.push(l);
    selectedListId = l.id;
    save();
    render();
  };

  // search
  $('searchBtn').onclick = () => {
    const w = $('searchWrap');
    w.hidden = !w.hidden;
    if (w.hidden) { query = ''; $('searchInput').value = ''; render(); }
    else $('searchInput').focus();
  };
  $('searchInput').oninput = (e) => { query = e.target.value; render(); };

  // sort + overflow
  $('sortBtn').onclick = () => {
    const open = $('sortMenu').hidden;
    closeMenus();
    if (open) { buildSortMenu(); $('sortMenu').hidden = false; $('scrim').hidden = false; }
    else $('scrim').hidden = true;
  };
  $('moreBtn').onclick = () => {
    const open = $('moreMenu').hidden;
    closeMenus();
    if (open) { $('moreMenu').hidden = false; $('scrim').hidden = false; }
    else $('scrim').hidden = true;
  };

  $('moreMenu').onclick = (e) => {
    const act = e.target.closest('button') && e.target.closest('button').dataset.act;
    if (!act) return;
    closeMenus();
    $('scrim').hidden = true;
    if (act === 'toggleCompleted') {
      prefs.hideCompleted = !prefs.hideCompleted;
      savePrefs();
      render();
    } else if (act === 'export') {
      doExport();
    } else if (act === 'import') {
      $('importFile').click();
    } else if (act === 'deleteCompleted') {
      data.tasks = data.tasks.filter((t) => !t.completed);
      save();
      render();
    }
  };

  $('importFile').onchange = (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => doImport(String(r.result));
    r.onerror = () => toast('Import failed: could not read file');
    r.readAsText(f);
    e.target.value = '';
  };

  // inline add
  const addTask = () => {
    const input = $('quickAddInput');
    const title = capitalise(input.value);
    if (!title) return;
    const listId = selectedListId || (data.lists[0] && data.lists[0].id);
    data.tasks.push({
      id: uid(), listId, title, notes: '',
      completed: false, position: nextPosition(listId), createdAt: Date.now(),
    });
    save();
    input.value = '';
    render();
    input.focus();
  };

  $('fab').onclick = () => {
    const q = $('quickAdd');
    q.hidden = !q.hidden;
    if (!q.hidden) $('quickAddInput').focus();
  };
  $('quickAddSend').onclick = addTask;
  $('quickAddInput').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addTask(); } };
  $('quickAddClose').onclick = () => { $('quickAdd').hidden = true; $('quickAddInput').value = ''; };

  // editor
  $('editSave').onclick = saveEditor;
  $('editDelete').onclick = () => {
    if (editingId && confirm('Delete this task?')) {
      data.tasks = data.tasks.filter((t) => t.id !== editingId);
      save();
    }
    closeEditor();
    render();
  };
}

/* ---------------- boot ---------------- */

load();
wire();
render();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline cache is optional */ });
  });
}
