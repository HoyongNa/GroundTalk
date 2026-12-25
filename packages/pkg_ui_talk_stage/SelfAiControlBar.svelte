<script lang="ts">
  // 1. IN: GroundTalk v4.0.0 — Ultra-Clean Floating AI Popover (Zero Chat-Eating Cockpit Bar)
  import { onMount } from 'svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';
  import {
    loadAiKeyVault,
    saveAiKeyVault,
    type AgySessionItem,
    type AiKeyVault,
    type AiToolId,
  } from './talk_ai_orchestrator';

  interface Props {
    open: boolean;
    activeTool: AiToolId;
    agyOnline: boolean;
    busy: boolean;
    sessions: AgySessionItem[];
    activeConvId: string;
    loadingSessions: boolean;
    onSelectTool: (tool: AiToolId) => void;
    onStopAi: () => void;
    onNewAgySession: () => void;
    onLoadSessions: () => void;
    onResumeSession: (id: string, title: string) => void;
    onCopyConvId: (id: string) => void;
    onVaultChange: (vault: AiKeyVault) => void;
    onCloseBar: () => void;
  }
  let {
    open,
    activeTool,
    agyOnline,
    busy,
    sessions,
    activeConvId,
    loadingSessions,
    onSelectTool,
    onStopAi,
    onNewAgySession,
    onLoadSessions,
    onResumeSession,
    onCopyConvId,
    onVaultChange,
    onCloseBar,
  }: Props = $props();

  let showKeyModal = $state(false);
  let showSessions = $state(false);
  let vault = $state<AiKeyVault>(loadAiKeyVault());

  const AI_ITEMS: Array<{ id: Exclude<AiToolId, 'off' | 'orchestrate'>; label: string }> = [
    { id: 'agy', label: 'agy' },
    { id: 'gemini', label: 'Gemini' },
    { id: 'claude', label: 'Claude' },
    { id: 'openai', label: 'OpenAI' },
  ];

  onMount(() => {
    onVaultChange(vault);
  });

  $effect(() => {
    if (!open) showSessions = false;
  });

  function saveKeys() {
    saveAiKeyVault(vault);
    onVaultChange({ ...vault });
    showKeyModal = false;
  }
</script>

<!-- 3. OUT: Clean Floating Popover Sheet (Only Appears On Tap — Zero Clutter on Chat) -->
{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <div class="fixed inset-0 z-40" onclick={onCloseBar}></div>
  <div class="gt-sheet fixed right-3 top-14 z-50 w-[264px] space-y-2.5 p-3 text-[12px]">
    <div class="flex items-center justify-between">
      <span class="font-bold text-slate-800">AI 연결</span>
      <span class={`text-[10.5px] font-bold ${agyOnline ? 'text-emerald-600' : 'text-slate-400'}`}>
        {agyOnline ? '● 로컬 연결됨' : '○ 로컬 오프라인'}
      </span>
    </div>

    <div class="grid grid-cols-2 gap-1.5">
      {#each AI_ITEMS as item (item.id)}
        {@const selected = activeTool === item.id}
        <button
          type="button"
          onclick={() => { onSelectTool(selected ? 'off' : item.id); onCloseBar(); }}
          class={`h-8 cursor-pointer rounded-xl font-bold transition active:scale-95 ${
            selected ? 'bg-sky-600 text-white' : 'bg-[var(--gt-surface)] text-slate-700 hover:bg-slate-100'
          }`}
        >{item.label}</button>
      {/each}
    </div>

    {#if activeTool === 'agy'}
      <div class="gt-hairline-t space-y-1.5 pt-2">
        <div class="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onclick={() => { onNewAgySession(); onCloseBar(); }}
            class="h-8 cursor-pointer rounded-xl bg-[var(--gt-surface)] font-semibold text-slate-700 hover:bg-slate-100"
          >새 대화</button>
          <button
            type="button"
            onclick={() => {
              showSessions = !showSessions;
              if (showSessions) onLoadSessions();
            }}
            class="h-8 cursor-pointer rounded-xl bg-[var(--gt-surface)] font-semibold text-slate-700 hover:bg-slate-100"
          >이어하기</button>
        </div>

        {#if activeConvId}
          <button
            type="button"
            onclick={() => onCopyConvId(activeConvId)}
            class="flex w-full cursor-pointer items-center justify-between rounded-lg bg-sky-50/80 px-2.5 py-1.5 text-[11px] font-mono text-sky-800 hover:bg-sky-100"
          >
            <span class="truncate">ID: {activeConvId.slice(0, 12)}…</span>
            <span class="shrink-0 font-sans font-bold">복사</span>
          </button>
        {/if}

        {#if showSessions}
          <div class="max-h-40 space-y-1 overflow-y-auto pt-1">
            {#if loadingSessions}
              <div class="py-2 text-center text-[11px] text-slate-400">불러오는 중...</div>
            {:else if sessions.length === 0}
              <div class="py-2 text-center text-[11px] text-slate-400">저장된 대화 없음</div>
            {:else}
              {#each sessions.slice(0, 8) as s (s.id)}
                <button
                  type="button"
                  onclick={() => { onResumeSession(s.id, s.title); onCloseBar(); }}
                  class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg bg-white px-2 py-1.5 text-left hover:bg-sky-50"
                  style="border: var(--gt-px) solid var(--gt-line);"
                >
                  <span class="truncate text-[11px] font-semibold text-slate-700">{s.title || s.id.slice(0, 8)}</span>
                  <span class="shrink-0 font-mono text-[10px] text-slate-400">{s.id.slice(0, 6)}</span>
                </button>
              {/each}
            {/if}
          </div>
        {/if}
      </div>
    {/if}

    <div class="gt-hairline-t flex items-center justify-between gap-1.5 pt-2">
      <button
        type="button"
        onclick={() => { showKeyModal = true; onCloseBar(); }}
        class="h-8 flex-1 cursor-pointer rounded-xl bg-[var(--gt-surface)] font-semibold text-slate-600 hover:bg-slate-100"
      >API 키</button>
      {#if busy}
        <button
          type="button"
          onclick={() => { onStopAi(); onCloseBar(); }}
          class="h-8 flex-1 cursor-pointer rounded-xl bg-rose-500 font-bold text-white"
        >중단</button>
      {:else if activeTool !== 'off'}
        <button
          type="button"
          onclick={() => { onSelectTool('off'); onCloseBar(); }}
          class="h-8 flex-1 cursor-pointer rounded-xl bg-slate-200 font-bold text-slate-700"
        >AI 끄기</button>
      {/if}
    </div>
  </div>
{/if}

{#if showKeyModal}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 px-4" onclick={(e) => e.target === e.currentTarget && (showKeyModal = false)}>
    <div class="gt-sheet w-full max-w-[320px] p-4 text-slate-800">
      <div class="mb-2.5 flex items-center justify-between">
        <span class="text-[13px] font-bold text-slate-800">AI API 키 (기기 로컬 저장)</span>
        <button type="button" onclick={() => { showKeyModal = false; }} class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-slate-400 hover:bg-slate-100">
          <TalkIcons name="close" size={13} />
        </button>
      </div>
      <div class="space-y-2.5 text-[12px]">
        <input type="password" bind:value={vault.geminiKey} placeholder="Gemini API Key (AIza...)" class="w-full rounded-xl bg-[var(--gt-surface)] px-3 py-2 font-mono text-[12px] outline-none" style="border: var(--gt-px) solid var(--gt-line-strong);" />
        <input type="password" bind:value={vault.claudeKey} placeholder="Claude API Key (sk-ant-...)" class="w-full rounded-xl bg-[var(--gt-surface)] px-3 py-2 font-mono text-[12px] outline-none" style="border: var(--gt-px) solid var(--gt-line-strong);" />
        <input type="password" bind:value={vault.openaiKey} placeholder="OpenAI API Key (sk-...)" class="w-full rounded-xl bg-[var(--gt-surface)] px-3 py-2 font-mono text-[12px] outline-none" style="border: var(--gt-px) solid var(--gt-line-strong);" />
      </div>
      <button type="button" onclick={saveKeys} class="mt-3 h-9.5 w-full cursor-pointer rounded-xl bg-[#111113] text-[12.5px] font-bold text-white">저장</button>
    </div>
  </div>
{/if}
