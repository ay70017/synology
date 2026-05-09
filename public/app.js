/* ============================================================
   GraphQL helper — ส่ง request ไปที่ /graphql (same origin)
   Cookie ถูกส่งอัตโนมัติโดย browser (credentials: include)
   ============================================================ */
async function gql(query, variables = {}) {
  const res = await fetch('/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (json.errors?.length) throw new Error(json.errors[0].message);
  return json.data;
}

/* ============================================================
   DOM refs
   ============================================================ */
const $ = id => document.getElementById(id);

const loginScreen  = $('login-screen');
const appScreen    = $('app-screen');
const loginForm    = $('login-form');
const loginError   = $('login-error');
const loginBtn     = $('login-btn');
const lblUser      = $('lbl-user');
const btnLogout    = $('btn-logout');
const btnRefresh   = $('btn-refresh');
const folderList   = $('folder-list');
const sidebarStatus= $('sidebar-status');
const breadcrumb   = $('breadcrumb');
const fileInput    = $('file-input');
const uploadArea   = $('upload-area');
const uploadList   = $('upload-list');
const fileStatus   = $('file-status');
const fileEmpty    = $('file-empty');
const filePanel    = $('file-panel');
const fileTbody    = $('file-tbody');

let currentPath = null;

/* ============================================================
   Screens
   ============================================================ */
function showLogin() {
  loginScreen.classList.remove('hidden');
  appScreen.classList.add('hidden');
}
function showApp(account) {
  loginScreen.classList.add('hidden');
  appScreen.classList.remove('hidden');
  lblUser.textContent = account;
}

/* ============================================================
   Login
   ============================================================ */
loginForm.addEventListener('submit', async e => {
  e.preventDefault();
  loginError.classList.add('hidden');
  loginBtn.disabled = true;
  loginBtn.querySelector('.btn-label').classList.add('hidden');
  loginBtn.querySelector('.spinner').classList.remove('hidden');

  try {
    const data = await gql(`
      mutation Login($account: String!, $password: String!) {
        login(account: $account, password: $password) { success message }
      }
    `, {
      account: $('inp-account').value.trim(),
      password: $('inp-password').value,
    });

    if (!data.login.success) throw new Error(data.login.message);
    showApp($('inp-account').value.trim());
    loadFolders();
  } catch {
    loginError.textContent = 'เข้าสู่ระบบไม่สำเร็จ — ตรวจสอบชื่อผู้ใช้และรหัสผ่าน';
    loginError.classList.remove('hidden');
  } finally {
    loginBtn.disabled = false;
    loginBtn.querySelector('.btn-label').classList.remove('hidden');
    loginBtn.querySelector('.spinner').classList.add('hidden');
  }
});

/* ============================================================
   Logout
   ============================================================ */
btnLogout.addEventListener('click', async () => {
  try { await gql(`mutation { logout }`); } catch (_) {}
  currentPath = null;
  showLogin();
  $('inp-account').value = '';
  $('inp-password').value = '';
});

/* ============================================================
   Load Shared Folders
   ============================================================ */
async function loadFolders() {
  folderList.innerHTML = '';
  sidebarStatus.textContent = 'กำลังโหลด...';
  sidebarStatus.classList.remove('hidden');

  try {
    const data = await gql(`
      query { listSharedFolders { name path } }
    `);
    sidebarStatus.classList.add('hidden');

    data.listSharedFolders.forEach(f => {
      const li = document.createElement('li');
      li.innerHTML = `<span>📁</span><span>${f.name}</span>`;
      li.dataset.path = f.path;
      li.addEventListener('click', () => openFolder(f.path, li));
      folderList.appendChild(li);
    });
  } catch (err) {
    sidebarStatus.textContent = 'โหลดไม่สำเร็จ: ' + err.message;
  }
}

btnRefresh.addEventListener('click', loadFolders);

/* ============================================================
   Open Folder / List Files
   ============================================================ */
async function openFolder(path, liEl) {
  folderList.querySelectorAll('li').forEach(l => l.classList.remove('active'));
  liEl?.classList.add('active');

  currentPath = path;
  breadcrumb.textContent = path;

  filePanel.classList.add('hidden');
  fileEmpty.classList.add('hidden');
  fileStatus.textContent = 'กำลังโหลด...';
  fileStatus.classList.remove('hidden');
  fileTbody.innerHTML = '';

  try {
    const data = await gql(`
      query ListFiles($folderPath: String!) {
        listFiles(folderPath: $folderPath) {
          name path isdir size time { mtime }
        }
      }
    `, { folderPath: path });

    fileStatus.classList.add('hidden');
    const files = data.listFiles;

    if (!files.length) {
      fileEmpty.textContent = 'โฟลเดอร์นี้ว่างเปล่า';
      fileEmpty.classList.remove('hidden');
      return;
    }

    files.forEach(f => {
      const tr = document.createElement('tr');
      if (f.isdir) tr.classList.add('is-dir');
      tr.innerHTML = `
        <td>${f.isdir ? '📁' : fileIcon(f.name)} ${f.name}</td>
        <td class="td-muted">${f.isdir ? 'โฟลเดอร์' : ext(f.name)}</td>
        <td class="td-muted">${f.isdir ? '—' : fmtSize(f.size)}</td>
        <td class="td-muted">${fmtDate(f.time?.mtime)}</td>
      `;
      if (f.isdir) tr.addEventListener('click', () => openFolder(f.path, null));
      fileTbody.appendChild(tr);
    });

    filePanel.classList.remove('hidden');
  } catch (err) {
    fileStatus.textContent = 'โหลดไม่สำเร็จ: ' + err.message;
  }
}

/* ============================================================
   Upload
   ============================================================ */
fileInput.addEventListener('change', async () => {
  const files = Array.from(fileInput.files);
  if (!files.length) return;
  if (!currentPath) {
    alert('กรุณาเลือกโฟลเดอร์ปลายทางก่อนอัปโหลด');
    return;
  }

  uploadArea.classList.remove('hidden');
  uploadList.innerHTML = '';

  for (const file of files) {
    const item = document.createElement('div');
    item.className = 'upload-item';
    item.innerHTML = `
      <span>📄</span>
      <span class="u-name">${file.name}</span>
      <span class="u-status wait">รอ...</span>
    `;
    uploadList.appendChild(item);

    const statusEl = item.querySelector('.u-status');

    try {
      statusEl.textContent = 'กำลังอัปโหลด...';
      const form = new FormData();
      form.append('file', file);
      form.append('dest_folder_path', currentPath);

      const res = await fetch('/upload', {
        method: 'POST',
        credentials: 'include',
        body: form,
      });
      const json = await res.json();

      if (json.success) {
        statusEl.textContent = '✓ สำเร็จ';
        statusEl.className = 'u-status ok';
      } else {
        throw new Error(json.message);
      }
    } catch (err) {
      statusEl.textContent = '✗ ' + err.message;
      statusEl.className = 'u-status err';
    }
  }

  // รีเฟรชรายการไฟล์หลังอัปโหลดเสร็จ
  if (currentPath) openFolder(currentPath, null);
  fileInput.value = '';
});

/* ============================================================
   Utilities
   ============================================================ */
function ext(name) {
  const e = name.split('.').pop().toLowerCase();
  return e ? e.toUpperCase() : 'ไฟล์';
}

function fileIcon(name) {
  const e = name.split('.').pop().toLowerCase();
  return { jpg:'🖼️',jpeg:'🖼️',png:'🖼️',gif:'🖼️',webp:'🖼️',
           mp4:'🎬',mkv:'🎬',avi:'🎬',mov:'🎬',
           mp3:'🎵',flac:'🎵',wav:'🎵',
           pdf:'📄',doc:'📝',docx:'📝',xls:'📊',xlsx:'📊',
           zip:'🗜️',rar:'🗜️','7z':'🗜️' }[e] ?? '📄';
}

function fmtSize(b) {
  if (!b) return '—';
  const n = parseInt(b, 10);
  if (isNaN(n)) return b;
  if (n < 1024) return `${n} B`;
  if (n < 1024**2) return `${(n/1024).toFixed(1)} KB`;
  if (n < 1024**3) return `${(n/1024**2).toFixed(1)} MB`;
  return `${(n/1024**3).toFixed(2)} GB`;
}

function fmtDate(mtime) {
  if (!mtime) return '—';
  return new Date(mtime * 1000).toLocaleString('th-TH', {
    year:'numeric', month:'short', day:'numeric',
    hour:'2-digit', minute:'2-digit',
  });
}

/* ============================================================
   Auto-login check — ถ้า session ยังอยู่ข้าม login ได้เลย
   ============================================================ */
(async () => {
  try {
    const data = await gql(`query { me }`);
    if (data.me) {
      showApp(data.me);
      loadFolders();
    } else {
      showLogin();
    }
  } catch {
    showLogin();
  }
})();
