/* Admin editor: autosave, live preview, image uploads and publishing. */

type Campaign = {
  id: number;
  status: 'scheduled' | 'sending' | 'sent' | 'cancelled' | 'failed';
  scheduled_at: string;
  total: number;
  sent_count: number;
  failed_count: number;
  last_error: string | null;
  subject: string;
  preheader: string;
};

type Data = {
  id: number | null;
  title: string;
  slug: string;
  description: string;
  body_md: string;
  cover_url: string;
  cover_alt: string;
  category: string;
  tags: string;
  signers: string[];
  members: { slug: string; name: string }[];
  status: 'draft' | 'published';
  published_at: string | null;
  issue: string;
  words: number;
  minutes: number;
  campaign: Campaign | null;
  activeSubscribers: number;
  adminEmail: string;
  siteUrl: string;
};

const toast = (msg: string, kind: 'ok' | 'error' = 'ok') => (window as any).toast?.(msg, kind);
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const data: Data = JSON.parse($('editor-data').textContent || '{}');

const f = {
  title: $<HTMLInputElement>('f-title'),
  description: $<HTMLTextAreaElement>('f-description'),
  body: $<HTMLTextAreaElement>('f-body'),
  slug: $<HTMLInputElement>('f-slug'),
  category: $<HTMLSelectElement>('f-category'),
  tags: $<HTMLInputElement>('f-tags'),
  coverAlt: $<HTMLInputElement>('f-cover-alt'),
  image: $<HTMLInputElement>('f-image'),
  cover: $<HTMLInputElement>('f-cover'),
};

// getRandomValues is available on LAN HTTP origins too.
const creationKey = Array.from(crypto.getRandomValues(new Uint8Array(18)), b => b.toString(16).padStart(2, '0')).join('');
let coverUrl = data.cover_url;
let dirty = false;
let saving: Promise<boolean> | null = null;
let saveTimer: number | undefined;

f.title.value = data.title;
f.description.value = data.description;
f.body.value = data.body_md;
f.slug.value = data.slug;
f.category.value = data.category;
f.tags.value = data.tags;
const signerBoxes = Array.from(document.querySelectorAll<HTMLInputElement>('#f-signers input[type=checkbox]'));
signerBoxes.forEach((box) => (box.checked = data.signers.includes(box.value)));
const chosenSigners = () => signerBoxes.filter((b) => b.checked).map((b) => b.value);
/** «Albert», «Albert y Óscar»; sin nadie, akorda. */
function signature() {
  const names = data.members.filter((m) => chosenSigners().includes(m.slug)).map((m) => m.name);
  return names.length < 2 ? (names[0] ?? 'akorda') : `${names.slice(0, -1).join(', ')} y ${names.at(-1)}`;
}
f.coverAlt.value = data.cover_alt;

/* ------------------------------ API ------------------------------ */

async function api<T = any>(action: string, body: unknown): Promise<T> {
  const res = await fetch(`/admin/api/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Error ${res.status}`);
  return json as T;
}

async function upload(file: File): Promise<string> {
  const fd = new FormData();
  fd.append('file', file);
  const res = await fetch('/admin/api/upload', { method: 'POST', body: fd });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'No se pudo subir la imagen');
  return json.url;
}

/* ------------------------------ status UI ------------------------------ */

function fmtTime(d: Date) {
  return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
}

function renderStatus() {
  const pill = $('ed-status');
  const isFuture = data.published_at && new Date(data.published_at) > new Date();
  if (data.status === 'draft') {
    pill.textContent = 'Borrador';
    pill.dataset.tone = 'muted';
  } else if (isFuture) {
    pill.textContent = `Programado · ${new Date(data.published_at!).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' })}`;
    pill.dataset.tone = 'warn';
  } else {
    pill.textContent = `Publicado${data.issue ? ` · ${data.issue}` : ''}`;
    pill.dataset.tone = 'ok';
  }
  $('btn-publish').textContent = data.status === 'published' ? 'Publicación…' : 'Publicar…';
  $('btn-unpublish').hidden = data.status !== 'published';
  $('btn-delete').hidden = !data.id;
}

function setSaved(text: string) {
  $('ed-saved').textContent = text;
}

/* ------------------------------ save ------------------------------ */

function payload() {
  return {
    id: data.id,
    creationKey,
    title: f.title.value.trim(),
    slug: f.slug.value.trim(),
    description: f.description.value.trim(),
    body_md: f.body.value,
    cover_url: coverUrl,
    cover_alt: f.coverAlt.value.trim(),
    category: f.category.value,
    tags: f.tags.value,
    ...(signerBoxes.length ? { signers: chosenSigners() } : {}),
  };
}

async function save(manual = false): Promise<boolean> {
  while (saving) await saving;
  if (!f.title.value.trim()) {
    if (manual) toast('Ponle un título antes de guardar.', 'error');
    return false;
  }
  if (!dirty && data.id) return true;
  dirty = false;
  setSaved('Guardando…');
  saving = (async () => {
    try {
      const input = payload();
      const res = await api('save', input);
      const created = !data.id;
      data.id = res.id;
      data.slug = res.slug;
      if (f.slug.value.trim() === input.slug) f.slug.value = res.slug;
      data.words = res.words;
      data.minutes = res.minutes;
      if (created) history.replaceState(null, '', `/admin/posts/${res.id}`);
      setSaved(dirty ? 'Cambios sin guardar' : `Guardado ${fmtTime(new Date())}`);
      renderStatus();
      if (manual) toast('Guardado');
      return true;
    } catch (err) {
      dirty = true;
      setSaved('Sin guardar');
      toast((err as Error).message, 'error');
      return false;
    } finally {
      saving = null;
    }
  })();
  return saving;
}

function markDirty() {
  dirty = true;
  setSaved('Cambios sin guardar');
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void save(), 2500);
}

[f.title, f.description, f.body, f.slug, f.tags, f.coverAlt].forEach((el) => el.addEventListener('input', markDirty));
f.category.addEventListener('change', markDirty);
signerBoxes.forEach((box) =>
  box.addEventListener('change', () => {
    markDirty();
    void refreshPreview();
  }),
);

window.addEventListener('beforeunload', (e) => {
  if (dirty || saving) e.preventDefault();
});

document.addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 's') {
    e.preventDefault();
    clearTimeout(saveTimer);
    void save(true);
  }
});

$('btn-save').addEventListener('click', () => void save(true));

/* ------------------------------ preview ------------------------------ */

let previewTimer: number | undefined;
let previewSeq = 0;

async function refreshPreview() {
  const seq = ++previewSeq;
  $('pv-title').textContent = f.title.value || 'Sin título';
  $('pv-lede').textContent = f.description.value;
  const cover = $<HTMLImageElement>('pv-cover');
  cover.hidden = !coverUrl;
  if (coverUrl) cover.src = coverUrl;
  try {
    const res = await api('preview', { markdown: f.body.value });
    if (seq !== previewSeq) return;
    $('pv-body').innerHTML = res.html;
    $('pv-meta').textContent = [signature(), data.issue, `${res.minutes} min de lectura`].filter(Boolean).join(' · ');
    $('ed-count').textContent = `${res.words.toLocaleString('es-ES')} palabras · ${res.minutes} min`;
  } catch {
    /* preview is best-effort */
  }
}

function schedulePreview() {
  clearTimeout(previewTimer);
  previewTimer = window.setTimeout(refreshPreview, 350);
}

[f.title, f.description, f.body].forEach((el) => el.addEventListener('input', schedulePreview));

/* ------------------------------ view modes ------------------------------ */

const body = $('ed-body');
function setMode(mode: string) {
  body.dataset.mode = mode;
  document.querySelectorAll<HTMLButtonElement>('.ed-modes button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  try {
    localStorage.setItem('akorda-editor-mode', mode);
  } catch {}
  if (mode !== 'write') void refreshPreview();
}
document.querySelectorAll<HTMLButtonElement>('.ed-modes button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode!)));
let savedMode = 'split';
try {
  savedMode = localStorage.getItem('akorda-editor-mode') || 'split';
} catch {}
setMode(savedMode);

/* ------------------------------ markdown helpers ------------------------------ */

const ta = f.body;

function replaceSelection(before: string, after = '', placeholder = '') {
  const { selectionStart: s, selectionEnd: e, value } = ta;
  const selected = value.slice(s, e) || placeholder;
  ta.setRangeText(before + selected + after, s, e, 'end');
  if (!value.slice(s, e) && placeholder) {
    ta.setSelectionRange(s + before.length, s + before.length + placeholder.length);
  }
  ta.focus();
  ta.dispatchEvent(new Event('input'));
}

function prefixLines(prefix: string | ((i: number) => string)) {
  const { selectionStart: s, selectionEnd: e, value } = ta;
  const lineStart = value.lastIndexOf('\n', s - 1) + 1;
  const lineEnd = value.indexOf('\n', e);
  const end = lineEnd === -1 ? value.length : lineEnd;
  const block = value.slice(lineStart, end);
  const out = block
    .split('\n')
    .map((l, i) => (typeof prefix === 'function' ? prefix(i) : prefix) + l)
    .join('\n');
  ta.setRangeText(out, lineStart, end, 'end');
  ta.focus();
  ta.dispatchEvent(new Event('input'));
}

function insertBlock(text: string) {
  const { selectionStart: s, value } = ta;
  const needsBreak = s > 0 && value[s - 1] !== '\n' ? '\n\n' : s > 1 && value[s - 2] !== '\n' ? '\n' : '';
  ta.setRangeText(`${needsBreak}${text}\n\n`, s, ta.selectionEnd, 'end');
  ta.focus();
  ta.dispatchEvent(new Event('input'));
}

function nextFootnote() {
  const nums = [...ta.value.matchAll(/\[\^(\d+)\]/g)].map((m) => Number(m[1]));
  return (nums.length ? Math.max(...nums) : 0) + 1;
}

const actions: Record<string, () => void> = {
  bold: () => replaceSelection('**', '**', 'negrita'),
  italic: () => replaceSelection('*', '*', 'cursiva'),
  link: () => replaceSelection('[', '](https://)', 'texto'),
  h2: () => prefixLines('## '),
  h3: () => prefixLines('### '),
  quote: () => prefixLines('> '),
  ul: () => prefixLines('- '),
  ol: () => prefixLines((i) => `${i + 1}. `),
  code: () => replaceSelection('\n```elixir\n', '\n```\n', 'código'),
  hr: () => insertBlock('---'),
  footnote: () => {
    const n = nextFootnote();
    replaceSelection('', `[^${n}]`);
    ta.value = `${ta.value.replace(/\s*$/, '')}\n\n[^${n}]: Escribe aquí la nota.\n`;
    ta.dispatchEvent(new Event('input'));
    toast(`Nota ${n} añadida al final del texto`);
  },
  image: () => f.image.click(),
};

document.querySelectorAll<HTMLButtonElement>('[data-md]').forEach((b) =>
  b.addEventListener('click', () => actions[b.dataset.md!]?.()),
);

ta.addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'b') {
    e.preventDefault();
    actions.bold();
  } else if (mod && e.key.toLowerCase() === 'i') {
    e.preventDefault();
    actions.italic();
  } else if (mod && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    actions.link();
  } else if (e.key === 'Tab') {
    e.preventDefault();
    replaceSelection('  ');
  }
});

/* ------------------------------ images ------------------------------ */

async function insertImages(files: File[]) {
  for (const file of files) {
    if (!file.type.startsWith('image/')) continue;
    const token = `![Subiendo ${file.name}…]()`;
    insertBlock(token);
    try {
      const url = await upload(file);
      const alt = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
      ta.value = ta.value.replace(token, `![${alt}](${url} "Pie de foto opcional")`);
      ta.dispatchEvent(new Event('input'));
    } catch (err) {
      ta.value = ta.value.replace(`${token}\n\n`, '').replace(token, '');
      ta.dispatchEvent(new Event('input'));
      toast((err as Error).message, 'error');
    }
  }
}

f.image.addEventListener('change', () => {
  void insertImages([...(f.image.files ?? [])]);
  f.image.value = '';
});

ta.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files ?? [])].filter((x) => x.type.startsWith('image/'));
  if (files.length) {
    e.preventDefault();
    void insertImages(files);
  }
});

ta.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types.includes('Files')) {
    e.preventDefault();
    ta.classList.add('is-drop');
  }
});
ta.addEventListener('dragleave', () => ta.classList.remove('is-drop'));
ta.addEventListener('drop', (e) => {
  ta.classList.remove('is-drop');
  const files = [...(e.dataTransfer?.files ?? [])];
  if (files.length) {
    e.preventDefault();
    void insertImages(files);
  }
});

/* ------------------------------ cover ------------------------------ */

function renderCover() {
  const img = $<HTMLImageElement>('cover-img');
  img.hidden = !coverUrl;
  if (coverUrl) img.src = coverUrl;
  $('btn-cover').textContent = coverUrl ? 'Cambiar portada' : 'Subir portada';
  $('btn-cover-remove').hidden = !coverUrl;
}
renderCover();

$('btn-cover').addEventListener('click', () => f.cover.click());
f.cover.addEventListener('change', async () => {
  const file = f.cover.files?.[0];
  f.cover.value = '';
  if (!file) return;
  try {
    coverUrl = await upload(file);
    renderCover();
    markDirty();
    schedulePreview();
  } catch (err) {
    toast((err as Error).message, 'error');
  }
});
$('btn-cover-remove').addEventListener('click', () => {
  coverUrl = '';
  renderCover();
  markDirty();
  schedulePreview();
});

/* ------------------------------ settings dialog ------------------------------ */

const dlgSettings = $<HTMLDialogElement>('dlg-settings');
$('btn-settings').addEventListener('click', () => dlgSettings.showModal());

$('btn-unpublish').addEventListener('click', async () => {
  if (!data.id) return;
  try {
    await api('unpublish', { id: data.id });
    data.status = 'draft';
    renderStatus();
    toast('Ahora es un borrador. Ya no se ve en la web.');
  } catch (err) {
    toast((err as Error).message, 'error');
  }
});

let deleteArmed = false;
$('btn-delete').addEventListener('click', async (e) => {
  const btn = e.currentTarget as HTMLButtonElement;
  if (!data.id) return;
  if (!deleteArmed) {
    deleteArmed = true;
    btn.textContent = '¿Seguro? Pulsa otra vez para borrar';
    setTimeout(() => {
      deleteArmed = false;
      btn.textContent = 'Borrar texto';
    }, 4000);
    return;
  }
  try {
    await api('delete', { id: data.id });
    dirty = false;
    location.href = '/admin';
  } catch (err) {
    toast((err as Error).message, 'error');
  }
});

/* ------------------------------ publish dialog ------------------------------ */

const dlgPublish = $<HTMLDialogElement>('dlg-publish');
const subject = $<HTMLInputElement>('f-subject');
const preheader = $<HTMLInputElement>('f-preheader');
const testTo = $<HTMLInputElement>('f-test-to');
const at = $<HTMLInputElement>('f-at');
const atSend = $<HTMLInputElement>('f-at-send');
const confirmBox = $<HTMLInputElement>('f-confirm');
const goBtn = $<HTMLButtonElement>('btn-publish-go');

testTo.value = data.adminEmail;

function mode(): 'send' | 'publish' | 'schedule' {
  return (document.querySelector<HTMLInputElement>('input[name="mode"]:checked')?.value as any) ?? 'send';
}

function campaignLocked() {
  return !!data.campaign && data.campaign.status !== 'scheduled';
}

function willEmail() {
  if (campaignLocked()) return false;
  return mode() === 'send' || (mode() === 'schedule' && atSend.checked);
}

function syncPublishUi() {
  const n = data.activeSubscribers;
  const people = n === 1 ? '1 persona' : `${n} personas`;
  $('mode-send-help').textContent = campaignLocked()
    ? 'La newsletter de este texto ya se envió; no se manda dos veces.'
    : `Sale en la web y llega entero al correo de ${people}.`;
  const sendInput = document.querySelector<HTMLInputElement>('input[name="mode"][value="send"]')!;
  sendInput.disabled = campaignLocked();
  if (campaignLocked() && mode() === 'send') {
    document.querySelector<HTMLInputElement>('input[name="mode"][value="publish"]')!.checked = true;
  }

  const emailing = willEmail();
  $('mail-fields').style.opacity = emailing ? '1' : '0.45';
  const needsConfirm = emailing && mode() === 'send';
  $('confirm-row').hidden = !needsConfirm;
  $('confirm-text').textContent = `Sí, enviar ahora a ${people}. Esto no se puede deshacer.`;

  if (mode() === 'send') goBtn.textContent = `Publicar y enviar a ${people}`;
  else if (mode() === 'publish') goBtn.textContent = data.status === 'published' ? 'Guardar publicación' : 'Publicar sin enviar';
  else goBtn.textContent = 'Programar';
  goBtn.disabled = needsConfirm && !confirmBox.checked;

  const previewHref = data.id ? `/admin/posts/${data.id}/email?subject=${encodeURIComponent(subject.value)}&preheader=${encodeURIComponent(preheader.value)}` : '#';
  ($('btn-email-preview') as HTMLAnchorElement).href = previewHref;
}

document.querySelectorAll('input[name="mode"]').forEach((r) => r.addEventListener('change', syncPublishUi));
[atSend, confirmBox].forEach((el) => el.addEventListener('change', syncPublishUi));
[subject, preheader].forEach((el) => el.addEventListener('input', syncPublishUi));

function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

$('btn-publish').addEventListener('click', async () => {
  if (!(await save(true)) || dirty || !data.id) return;
  subject.value = data.campaign?.subject || f.title.value.trim();
  preheader.value = data.campaign?.preheader ?? f.description.value.trim();
  const tomorrow = new Date(Date.now() + 86400_000);
  tomorrow.setHours(8, 0, 0, 0);
  at.value = toLocalInput(data.published_at && new Date(data.published_at) > new Date() ? new Date(data.published_at) : tomorrow);
  at.min = toLocalInput(new Date());
  confirmBox.checked = false;
  renderCampaign();
  syncPublishUi();
  dlgPublish.showModal();
});

$('btn-publish-cancel').addEventListener('click', () => dlgPublish.close());

$('btn-test').addEventListener('click', async (e) => {
  const btn = e.currentTarget as HTMLButtonElement;
  if (!data.id) return;
  btn.disabled = true;
  btn.textContent = 'Enviando…';
  try {
    if (!(await save()) || dirty) return;
    const res = await api('send-test', { id: data.id, to: testTo.value, subject: subject.value, preheader: preheader.value });
    toast(`Prueba enviada a ${res.to}`);
  } catch (err) {
    toast((err as Error).message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Enviarme una prueba';
  }
});

goBtn.addEventListener('click', async () => {
  if (!data.id) return;
  goBtn.disabled = true;
  try {
    if (!(await save()) || dirty) return;
    const m = mode();
    const res = await api('publish', {
      id: data.id,
      mode: m,
      at: m === 'schedule' ? new Date(at.value).toISOString() : undefined,
      sendEmail: m === 'schedule' ? atSend.checked : undefined,
      subject: subject.value,
      preheader: preheader.value,
    });
    data.status = 'published';
    data.published_at = res.publishedAt ?? (m === 'schedule' ? new Date(at.value).toISOString() : data.published_at ?? new Date().toISOString());
    if (res.campaign !== undefined) data.campaign = res.campaign;
    renderStatus();
    if (res.warning) toast(res.warning);
    else if (m === 'send') toast('Publicado. La newsletter está saliendo.');
    else if (m === 'schedule') toast('Programado.');
    else toast('Publicado.');
    renderCampaign();
    syncPublishUi();
    if (m !== 'send') dlgPublish.close();
    else pollCampaign();
  } catch (err) {
    toast((err as Error).message, 'error');
  } finally {
    syncPublishUi();
  }
});

/* ------------------------------ campaign progress ------------------------------ */

function renderCampaign() {
  const box = $('campaign-box');
  const c = data.campaign;
  if (!c || c.status === 'cancelled') {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const pct = c.total ? Math.round((c.sent_count / c.total) * 100) : 0;
  const when = new Date(c.scheduled_at).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' });
  const labels: Record<string, string> = {
    scheduled: `Newsletter programada para el ${when}`,
    sending: `Enviando… ${c.sent_count} de ${c.total}`,
    sent: `Newsletter enviada a ${c.sent_count} personas`,
    failed: `Envío detenido: ${c.sent_count} de ${c.total} enviados`,
  };
  box.innerHTML = `
    <div class="campaign__row"><strong></strong></div>
    ${c.status === 'sending' || c.status === 'failed' ? `<div class="campaign__bar"><span style="width:${pct}%"></span></div>` : ''}
    ${c.failed_count ? `<div class="campaign__row mono">${c.failed_count} fallidos</div>` : ''}
    ${c.last_error ? `<div class="campaign__row mono err"></div>` : ''}
    <div class="campaign__row">
      ${['scheduled','sending'].includes(c.status) ? '<button type="button" class="a-btn a-btn--danger" data-op="cancel">Cancelar envío</button>' : ''}
      ${c.status === 'failed' ? '<button type="button" class="a-btn" data-op="retry">Reintentar</button>' : ''}
    </div>`;
  box.querySelector('strong')!.textContent = labels[c.status] ?? c.status;
  const err = box.querySelector('.err');
  if (err) err.textContent = c.last_error;
  box.querySelectorAll<HTMLButtonElement>('[data-op]').forEach((b) =>
    b.addEventListener('click', async () => {
      try {
        const res = await api('campaign', { id: c.id, op: b.dataset.op });
        data.campaign = res.campaign?.status === 'cancelled' && !res.campaign.started_at ? null : res.campaign;
        renderCampaign();
        syncPublishUi();
        if (b.dataset.op === 'retry') pollCampaign();
      } catch (e) {
        toast((e as Error).message, 'error');
      }
    }),
  );
}

let polling = false;
async function pollCampaign() {
  if (polling || !data.id) return;
  polling = true;
  try {
    for (;;) {
      await new Promise((r) => setTimeout(r, 1500));
      const res = await api('status', { postId: data.id });
      data.campaign = res.campaign;
      data.activeSubscribers = res.subscribers.active;
      renderCampaign();
      if (!res.campaign || !['scheduled', 'sending'].includes(res.campaign.status)) break;
      if (res.campaign.status === 'scheduled' && new Date(res.campaign.scheduled_at) > new Date(Date.now() + 60_000)) break;
    }
  } catch {
    /* ignore */
  } finally {
    polling = false;
  }
}

/* ------------------------------ boot ------------------------------ */

renderStatus();
if (data.id) setSaved(`${data.words.toLocaleString('es-ES')} palabras`);
void refreshPreview();
if (data.campaign?.status === 'sending') pollCampaign();
if (!data.title) f.title.focus();
else f.body.focus();
