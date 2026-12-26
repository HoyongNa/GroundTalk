<script lang="ts">
  // 1. IN: GroundTalk v4.5.4 — Ultra-Simple Top-Level Encrypted Memo Vault Modal (저장 · 불러오기 · 저장된 항목들)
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
  }

  let {
    open,
    currentText,
    pageNumber,
    onClose,
    onLoadIntoCurrent,
    onLoadIntoNewPage,
  }: Props = $props();

  const VAULT_KEY_ID = 'gt_memo_vault_k_v1';
  const VAULT_DATA_ID = 'gt_memo_vault_enc_v1';

  let entries = $state<VaultMemoEntry[]>([]);
  let titleDraft = $state('');
  let statusMsg = $state('');
  let statusTimer: ReturnType<typeof setTimeout> | null = null;

  // 2. CORE: Zero-Plaintext AES-256-GCM Local Vault Persistence
  function flashStatus(msg: string) {
    statusMsg = msg;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { statusMsg = ''; }, 1600);
  }

  function suggestTitle(txt: string): string {
    const first = txt
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.length > 0);
    return first ? first.slice(0, 26) : `메모 ${pageNumber}`;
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
      flashStatus('메모장이 비어 있어요');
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
    flashStatus('저장됨');
  }

  async function deleteVaultEntry(id: string) {
    entries = entries.filter((e) => e.id !== id);
    await persistVaultEntries(entries);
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
      void loadVaultEntries();
    }
  });
</script>

<!-- 3. OUT: Pure Top-Level Centered Modal (Zero Splitter Clipping!) — ONLY 저장 · 불러오기 · 저장된 항목들 -->
{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <div
    data-no-stage-swipe="1"
    class="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 px-4 py-6 backdrop-blur-[1px]"
    onclick={(e) => e.target === e.currentTarget && onClose()}
  >
    <div class="flex max-h-[78dvh] w-full max-w-[360px] flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
      <div class="gt-hairline-b flex shrink-0 items-center justify-between px-4 py-3">
        <div class="flex items-center gap-2">
          <span class="text-[15px] font-extrabold text-slate-900">금고</span>
          {#if statusMsg}
            <span class="rounded-full bg-emerald-100 px-2 py-0.5 text-[10.5px] font-bold text-emerald-800">{statusMsg}</span>
          {/if}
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

      <!-- 1. 저장 -->
      <div class="gt-hairline-b flex shrink-0 items-center gap-1.5 bg-slate-50/80 px-4 py-3">
        <input
          type="text"
          bind:value={titleDraft}
          placeholder="저장할 메모 이름"
          class="h-10 min-w-0 flex-1 rounded-xl bg-white px-3 text-[13px] font-semibold text-slate-900 outline-none"
          style="border: var(--gt-px) solid var(--gt-line-strong);"
        />
        <button
          type="button"
          onclick={saveCurrentToVault}
          class="h-10 shrink-0 cursor-pointer rounded-xl bg-[#111113] px-4 text-[13px] font-bold text-white transition active:scale-95"
        >저장</button>
      </div>

      <!-- 2. 저장된 항목들 + 불러오기 -->
      <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <div class="mb-2 text-[11.5px] font-bold text-slate-400">저장된 항목 ({entries.length})</div>

        {#if entries.length === 0}
          <div class="py-10 text-center text-[12.5px] text-slate-400">
            저장된 항목이 없습니다
          </div>
        {:else}
          <div class="space-y-2">
            {#each entries as item (item.id)}
              <div class="rounded-2xl bg-white p-3" style="border: var(--gt-px) solid var(--gt-line-strong);">
                <div class="flex items-center justify-between gap-2">
                  <div class="min-w-0 truncate text-[13.5px] font-bold text-slate-900">{item.title}</div>
                  <span class="shrink-0 font-mono text-[10px] text-slate-400">{fmtTime(item.savedAt)}</span>
                </div>
                <div class="mt-1 line-clamp-2 whitespace-pre-wrap break-words text-[11.5px] leading-[1.45] text-slate-500">
                  {item.body}
                </div>
                <div class="mt-2.5 flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onclick={() => { onLoadIntoCurrent(item.body, item.title); onClose(); }}
                    class="h-7.5 cursor-pointer rounded-lg bg-[#111113] px-3 text-[11.5px] font-bold text-white active:scale-95"
                  >불러오기</button>
                  <button
                    type="button"
                    onclick={() => { onLoadIntoNewPage(item.body, item.title); onClose(); }}
                    class="h-7.5 cursor-pointer rounded-lg bg-slate-100 px-2.5 text-[11.5px] font-bold text-slate-700 active:scale-95"
                  >새 쪽</button>
                  <button
                    type="button"
                    onclick={() => deleteVaultEntry(item.id)}
                    class="h-7.5 cursor-pointer rounded-lg px-2 text-[11.5px] font-bold text-rose-600 hover:bg-rose-50"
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
