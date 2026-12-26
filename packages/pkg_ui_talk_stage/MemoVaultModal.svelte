<script lang="ts">
  // 1. IN: GroundTalk v4.5.2 — Built-In AES-256-GCM Encrypted Memo Vault Modal (1-Tap Save & Load)
  import { onMount } from 'svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';

  export interface VaultMemoEntry {
    id: string;
    title: string;
    body: string;
    savedAt: number;
  }

  interface Props {
    open: boolean;
    currentText: string;
    pageNumber: number;
    onClose: () => void;
    onLoadIntoCurrent: (text: string, title: string) => void;
    onLoadIntoNewPage: (text: string, title: string) => void;
    onSendToGroundBox: (title: string, body: string) => void;
    onExportTextFile: (title: string, body: string) => void;
  }

  let {
    open,
    currentText,
    pageNumber,
    onClose,
    onLoadIntoCurrent,
    onLoadIntoNewPage,
    onSendToGroundBox,
    onExportTextFile,
  }: Props = $props();

  const VAULT_KEY_ID = 'gt_memo_vault_k_v1';
  const VAULT_DATA_ID = 'gt_memo_vault_enc_v1';

  let entries = $state<VaultMemoEntry[]>([]);
  let titleDraft = $state('');
  let query = $state('');
  let statusMsg = $state('');
  let statusTimer: ReturnType<typeof setTimeout> | null = null;

  let filteredEntries = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) => e.title.toLowerCase().includes(q) || e.body.toLowerCase().includes(q)
    );
  });

  // 2. CORE: Zero-Plaintext AES-256-GCM Local Vault Persistence
  function flashStatus(msg: string) {
    statusMsg = msg;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { statusMsg = ''; }, 1800);
  }

  function suggestTitle(txt: string): string {
    const first = txt
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.length > 0);
    return first ? first.slice(0, 28) : `메모 ${pageNumber}`;
  }

  async function ensureVaultCryptoKey(): Promise<CryptoKey> {
    let rawB64 = '';
    try { rawB64 = localStorage.getItem(VAULT_KEY_ID) || ''; } catch {}
    let raw: Uint8Array;
    if (!rawB64) {
      raw = crypto.getRandomValues(new Uint8Array(32));
      let bin = '';
      for (let i = 0; i < raw.length; i++) bin += String.fromCharCode(raw[i]);
      try { localStorage.setItem(VAULT_KEY_ID, btoa(bin)); } catch {}
    } else {
      const bin = atob(rawB64);
      raw = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i);
    }
    return crypto.subtle.importKey('raw', raw as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);
  }

  async function loadVaultEntries() {
    try {
      const blob = localStorage.getItem(VAULT_DATA_ID) || '';
      if (!blob) { entries = []; return; }
      const dot = blob.indexOf('.');
      if (dot < 8) { entries = []; return; }
      const ivBin = atob(blob.slice(0, dot));
      const ctBin = atob(blob.slice(dot + 1));
      const iv = new Uint8Array(ivBin.length);
      const ct = new Uint8Array(ctBin.length);
      for (let i = 0; i < ivBin.length; i++) iv[i] = ivBin.charCodeAt(i);
      for (let i = 0; i < ctBin.length; i++) ct[i] = ctBin.charCodeAt(i);
      const key = await ensureVaultCryptoKey();
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
      const parsed = JSON.parse(new TextDecoder().decode(plain)) as VaultMemoEntry[];
      entries = Array.isArray(parsed) ? parsed : [];
    } catch {
      entries = [];
    }
  }

  async function persistVaultEntries(list: VaultMemoEntry[]) {
    try {
      const key = await ensureVaultCryptoKey();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const raw = new TextEncoder().encode(JSON.stringify(list));
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, raw));
      let ivBin = '';
      for (let i = 0; i < iv.length; i++) ivBin += String.fromCharCode(iv[i]);
      let ctBin = '';
      for (let i = 0; i < ct.length; i++) ctBin += String.fromCharCode(ct[i]);
      localStorage.setItem(VAULT_DATA_ID, `${btoa(ivBin)}.${btoa(ctBin)}`);
    } catch {}
  }

  async function saveCurrentToVault() {
    const body = currentText.trim();
    if (!body) {
      flashStatus('메모장이 비어 있습니다');
      return;
    }
    const title = titleDraft.trim() || suggestTitle(body);
    const entry: VaultMemoEntry = {
      id: `mv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title,
      body: currentText,
      savedAt: Date.now(),
    };
    entries = [entry, ...entries.filter((e) => !(e.title === title && e.body === currentText))].slice(0, 120);
    await persistVaultEntries(entries);
    try { navigator.vibrate?.(12); } catch {}
    flashStatus('금고에 암호화 저장됨');
  }

  async function deleteVaultEntry(id: string) {
    entries = entries.filter((e) => e.id !== id);
    await persistVaultEntries(entries);
    flashStatus('금고에서 삭제됨');
  }

  function fmtTime(ts: number): string {
    const d = new Date(ts);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  onMount(() => {
    void loadVaultEntries();
    return () => { if (statusTimer) clearTimeout(statusTimer); };
  });

  $effect(() => {
    if (open) {
      titleDraft = suggestTitle(currentText);
      query = '';
      void loadVaultEntries();
    }
  });
</script>

<!-- 3. OUT: Clean Swiss-White Memo Vault Sheet (Save, Load, New Page, GroundBox) -->
{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <div
    data-no-stage-swipe="1"
    class="fixed inset-0 z-50 flex items-end justify-center bg-black/35 sm:items-center sm:p-4"
    onclick={(e) => e.target === e.currentTarget && onClose()}
  >
    <div class="flex max-h-[82dvh] w-full max-w-[400px] flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
      <div class="gt-hairline-b flex shrink-0 items-center justify-between px-4 py-3">
        <div class="flex items-center gap-2">
          <span class="text-[15px] font-extrabold tracking-tight text-slate-900">메모 금고</span>
          <span class="rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-bold text-emerald-700">
            암호화 보관 · {entries.length}
          </span>
        </div>
        <button
          type="button"
          onclick={onClose}
          class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-slate-100 text-slate-500 hover:bg-slate-200"
          aria-label="닫기"
        >
          <TalkIcons name="close" size={14} />
        </button>
      </div>

      <!-- Save Current Page Into Vault -->
      <div class="gt-hairline-b shrink-0 space-y-2 bg-slate-50/80 px-4 py-3">
        <div class="flex items-center justify-between gap-2 rounded-xl bg-emerald-50 px-3 py-2">
          <span class="text-[11px] font-bold text-emerald-900">GroundBox 앱과 바로 연동하려면 최신 앱이 필요해요</span>
          <a
            href="https://github.com/HoyongNa/GroundBox/releases/latest/download/GroundBox-latest-android.apk"
            onclick={(e) => {
              e.preventDefault();
              const url = 'https://github.com/HoyongNa/GroundBox/releases/latest/download/GroundBox-latest-android.apk';
              if (window.location.host === 'appassets.androidplatform.net') window.location.href = url;
              else window.open(url, '_blank', 'noopener,noreferrer');
            }}
            class="shrink-0 rounded-lg bg-emerald-700 px-2.5 py-1 text-[10.5px] font-bold text-white"
          >GroundBox 설치</a>
        </div>
        <div class="flex items-center justify-between">
          <span class="text-[11.5px] font-bold text-slate-500">현재 메모 {pageNumber}쪽 저장</span>
          {#if statusMsg}
            <span class="rounded-full bg-emerald-100 px-2 py-0.5 text-[10.5px] font-bold text-emerald-800">{statusMsg}</span>
          {/if}
        </div>
        <div class="flex items-center gap-1.5">
          <input
            type="text"
            bind:value={titleDraft}
            placeholder="메모 제목"
            class="h-9.5 min-w-0 flex-1 rounded-xl bg-white px-3 text-[13px] font-semibold text-slate-900 outline-none"
            style="border: var(--gt-px) solid var(--gt-line-strong);"
          />
          <button
            type="button"
            onclick={saveCurrentToVault}
            class="h-9.5 shrink-0 cursor-pointer rounded-xl bg-[#111113] px-3.5 text-[12.5px] font-bold text-white transition active:scale-95"
          >금고 저장</button>
        </div>
        <div class="flex items-center gap-1.5 pt-0.5">
          <button
            type="button"
            onclick={() => {
              const body = currentText.trim();
              if (!body) { flashStatus('메모장이 비어 있습니다'); return; }
              onSendToGroundBox(titleDraft.trim() || suggestTitle(body), body);
              flashStatus('GroundBox 앱으로 보냄');
            }}
            class="h-7.5 flex-1 cursor-pointer rounded-lg bg-emerald-50 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100"
          >GroundBox 앱으로 보내기</button>
          <button
            type="button"
            onclick={() => {
              const body = currentText.trim();
              if (!body) { flashStatus('메모장이 비어 있습니다'); return; }
              onExportTextFile(titleDraft.trim() || suggestTitle(body), body);
              flashStatus('텍스트 파일 저장됨');
            }}
            class="h-7.5 flex-1 cursor-pointer rounded-lg bg-white text-[11px] font-bold text-slate-600 hover:bg-slate-100"
            style="border: var(--gt-px) solid var(--gt-line-strong);"
          >파일(.txt) 내보내기</button>
        </div>
      </div>

      <!-- Saved Vault Memos List (1-Tap Load) -->
      <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {#if entries.length > 2}
          <input
            type="search"
            bind:value={query}
            placeholder="금고 메모 검색"
            class="mb-2.5 h-8.5 w-full rounded-xl bg-slate-50 px-3 text-[12.5px] outline-none"
            style="border: var(--gt-px) solid var(--gt-line-strong);"
          />
        {/if}

        {#if filteredEntries.length === 0}
          <div class="py-10 text-center text-[12.5px] text-slate-400">
            {entries.length === 0 ? '아직 금고에 저장된 메모가 없습니다' : '검색 결과가 없습니다'}
          </div>
        {:else}
          <div class="space-y-2">
            {#each filteredEntries as item (item.id)}
              <div class="rounded-2xl bg-white p-3" style="border: var(--gt-px) solid var(--gt-line-strong);">
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0 truncate text-[13.5px] font-bold text-slate-900">{item.title}</div>
                  <span class="shrink-0 font-mono text-[10px] text-slate-400">{fmtTime(item.savedAt)}</span>
                </div>
                <pre class="mt-1.5 max-h-[48px] overflow-hidden whitespace-pre-wrap break-words rounded-lg bg-slate-50 px-2 py-1.5 font-mono text-[11px] leading-[1.45] text-slate-600">{item.body}</pre>
                <div class="mt-2 flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onclick={() => { onLoadIntoCurrent(item.body, item.title); onClose(); }}
                    class="h-7 cursor-pointer rounded-lg bg-[#111113] px-2.5 text-[11px] font-bold text-white active:scale-95"
                  >불러오기</button>
                  <button
                    type="button"
                    onclick={() => { onLoadIntoNewPage(item.body, item.title); onClose(); }}
                    class="h-7 cursor-pointer rounded-lg bg-slate-100 px-2.5 text-[11px] font-bold text-slate-700 hover:bg-slate-200 active:scale-95"
                  >새 쪽으로</button>
                  <button
                    type="button"
                    onclick={() => deleteVaultEntry(item.id)}
                    class="h-7 cursor-pointer rounded-lg px-2 text-[11px] font-bold text-rose-600 hover:bg-rose-50"
                  >삭제</button>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}
