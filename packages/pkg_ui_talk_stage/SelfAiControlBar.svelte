<script lang="ts">
  // 1. IN: GroundTalk v3.39.0 — Terminal-Free 1-Tap AI Launch & Session Bar (My Memo)
  import { onMount } from 'svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';
  import {
    loadAiKeyVault,
    loadOrchProviders,
    saveAiKeyVault,
    saveOrchProviders,
    type AgySessionItem,
    type AiKeyVault,
    type AiProviderId,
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
    autoFlowPhoto: boolean;
    canSnapshotFlow: boolean;
    onSelectTool: (tool: AiToolId) => void;
    onStopAi: () => void;
    onNewAgySession: () => void;
    onLoadSessions: () => void;
    onResumeSession: (id: string, title: string) => void;
    onCopyConvId: (id: string) => void;
    onToggleAutoFlowPhoto: () => void;
    onCreateFlowSnapshot: () => void;
    onOrchProvidersChange: (providers: AiProviderId[]) => void;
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
    autoFlowPhoto,
    canSnapshotFlow,
    onSelectTool,
    onStopAi,
    onNewAgySession,
    onLoadSessions,
    onResumeSession,
    onCopyConvId,
    onToggleAutoFlowPhoto,
    onCreateFlowSnapshot,
    onOrchProvidersChange,
    onVaultChange,
    onCloseBar,
  }: Props = $props();

  let showKeyModal = $state(false);
  let showSessions = $state(false);
  let vault = $state<AiKeyVault>(loadAiKeyVault());
  let orchProviders = $state<AiProviderId[]>(loadOrchProviders());

  const AI_ITEMS: Array<{
    id: Exclude<AiToolId, 'off'>;
    label: string;
    icon: 'agy' | 'gemini' | 'claude' | 'openai' | 'orchestrate';
    activeCls: string;
  }> = [
    { id: 'agy', label: 'agy', icon: 'agy', activeCls: 'bg-sky-600 text-white shadow-[0_2px_8px_rgba(2,132,199,0.24)]' },
    { id: 'gemini', label: 'Gemini', icon: 'gemini', activeCls: 'bg-blue-600 text-white shadow-[0_2px_8px_rgba(37,99,235,0.24)]' },
    { id: 'claude', label: 'Claude', icon: 'claude', activeCls: 'bg-amber-600 text-white shadow-[0_2px_8px_rgba(217,119,6,0.24)]' },
    { id: 'openai', label: 'OpenAI', icon: 'openai', activeCls: 'bg-teal-600 text-white shadow-[0_2px_8px_rgba(13,148,136,0.24)]' },
    { id: 'orchestrate', label: '통합', icon: 'orchestrate', activeCls: 'bg-violet-600 text-white shadow-[0_2px_8px_rgba(124,58,237,0.24)]' },
  ];

  onMount(() => {
    onVaultChange(vault);
    onOrchProvidersChange(orchProviders);
  });

  $effect(() => {
    if (!open || activeTool !== 'agy') showSessions = false;
  });

  function isReady(id: Exclude<AiToolId, 'off'>): boolean {
    if (id === 'agy') return agyOnline;
    if (id === 'gemini') return Boolean(vault.geminiKey);
    if (id === 'claude') return Boolean(vault.claudeKey);
    if (id === 'openai') return Boolean(vault.openaiKey);
    return agyOnline || Boolean(vault.geminiKey || vault.claudeKey || vault.openaiKey);
  }

  function handlePickAi(id: Exclude<AiToolId, 'off'>) {
    onSelectTool(activeTool === id ? 'off' : id);
  }

  function toggleOrchProvider(p: AiProviderId) {
    const has = orchProviders.includes(p);
    const next = has
      ? (orchProviders.length > 1 ? orchProviders.filter((x) => x !== p) : orchProviders)
      : [...orchProviders, p];
    orchProviders = next;
    saveOrchProviders(next);
    onOrchProvidersChange(next);
  }

  function saveKeys() {
    saveAiKeyVault(vault);
    onVaultChange({ ...vault });
    showKeyModal = false;
  }
</script>

<!-- 3. OUT: Airy Swiss-White 1-Tap AI Quick Bar (Zero Terminal · Zero Path) -->
{#if open}
  <div class="gt-hairline-b shrink-0 space-y-1.5 bg-[var(--gt-surface)]/95 px-3 py-2 text-[11.5px]">
    <div class="flex flex-wrap items-center justify-between gap-1.5">
      <div class="flex flex-wrap items-center gap-1">
        {#each AI_ITEMS as item (item.id)}
          {@const selected = activeTool === item.id}
          {@const ready = isReady(item.id)}
          <button
            type="button"
            onclick={() => handlePickAi(item.id)}
            class={`relative inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 font-bold transition active:scale-95 ${
              selected ? item.activeCls : 'bg-white text-slate-700 hover:bg-slate-50'
            }`}
            style={selected ? '' : 'border: var(--gt-px) solid var(--gt-line-strong);'}
          >
            <TalkIcons name={item.icon} size={12} />
            <span>{item.label}</span>
            {#if ready && !selected}
              <span class="h-1.5 w-1.5 rounded-full bg-emerald-500"></span>
            {/if}
          </button>
        {/each}
      </div>

      <div class="flex items-center gap-1">
        {#if busy}
          <button
            type="button"
            onclick={onStopAi}
            class="inline-flex h-7 cursor-pointer items-center rounded-full bg-rose-500 px-2.5 text-[11px] font-bold text-white transition hover:bg-rose-600 active:scale-95"
          >중단</button>
        {/if}
        {#if activeTool === 'agy'}
          <button
            type="button"
            onclick={onNewAgySession}
            class="inline-flex h-7 cursor-pointer items-center rounded-full bg-white px-2 text-[11px] font-bold text-slate-600 hover:bg-slate-100"
            style="border: var(--gt-px) solid var(--gt-line-strong);"
          >새 대화</button>
          <button
            type="button"
            onclick={() => {
              showSessions = !showSessions;
              if (showSessions) onLoadSessions();
            }}
            class={`inline-flex h-7 cursor-pointer items-center rounded-full px-2 text-[11px] font-bold transition ${
              showSessions ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-100'
            }`}
            style={showSessions ? '' : 'border: var(--gt-px) solid var(--gt-line-strong);'}
          >이어하기</button>
        {/if}
        {#if activeTool !== 'off'}
          <button
            type="button"
            onclick={onToggleAutoFlowPhoto}
            class={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2 text-[11px] font-bold transition ${
              autoFlowPhoto ? 'bg-emerald-50 text-emerald-700' : 'bg-white text-slate-400'
            }`}
            style="border: var(--gt-px) solid var(--gt-line-strong);"
            title="AI 완료 시 상단 사진함에 진행 흐름 요약 자동 생성"
          >
            <TalkIcons name="photo" size={11} />
            <span>사진요약</span>
          </button>
          {#if canSnapshotFlow}
            <button
              type="button"
              onclick={onCreateFlowSnapshot}
              class="inline-flex h-7 cursor-pointer items-center rounded-full bg-white px-2 text-[11px] font-bold text-sky-700 hover:bg-sky-50"
              style="border: var(--gt-px) solid var(--gt-line-strong);"
              title="현재 진행사항을 사진으로 요약"
            >요약저장</button>
          {/if}
          <button
            type="button"
            onclick={() => onSelectTool('off')}
            class="inline-flex h-7 cursor-pointer items-center rounded-full bg-slate-200/80 px-2 text-[11px] font-bold text-slate-700 hover:bg-slate-300/80"
          >끄기</button>
        {/if}
        <button
          type="button"
          onclick={() => { showKeyModal = true; }}
          aria-label="AI API 키 설정"
          title="AI API 키 설정"
          class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          style="border: var(--gt-px) solid var(--gt-line-strong);"
        >
          <TalkIcons name="key" size={12} />
        </button>
        <button
          type="button"
          onclick={onCloseBar}
          aria-label="닫기"
          class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-slate-400 hover:bg-slate-200/70"
        >
          <TalkIcons name="close" size={12} />
        </button>
      </div>
    </div>

    {#if activeTool === 'orchestrate'}
      <div class="gt-hairline-t flex flex-wrap items-center gap-1 pt-1.5">
        <span class="mr-1 text-[10.5px] font-bold text-slate-400">동시 응답</span>
        {#each (['agy', 'gemini', 'claude', 'openai'] as AiProviderId[]) as p}
          {@const on = orchProviders.includes(p)}
          <button
            type="button"
            onclick={() => toggleOrchProvider(p)}
            class={`cursor-pointer rounded-full px-2 py-0.5 text-[10.5px] font-bold uppercase transition ${
              on ? 'bg-violet-600 text-white' : 'bg-white text-slate-500'
            }`}
            style={on ? '' : 'border: var(--gt-px) solid var(--gt-line-strong);'}
          >{p}</button>
        {/each}
      </div>
    {/if}

    {#if activeTool === 'agy'}
      <div class="gt-hairline-t flex items-center justify-between gap-2 pt-1.5">
        <div class="flex min-w-0 items-center gap-1.5">
          <span class={`h-1.5 w-1.5 shrink-0 rounded-full ${activeConvId ? 'bg-sky-500' : 'bg-amber-400'}`}></span>
          <span class="shrink-0 text-[10.5px] font-bold text-slate-400">대화 주체 ID</span>
          {#if activeConvId}
            <button
              type="button"
              onclick={() => onCopyConvId(activeConvId)}
              class="min-w-0 truncate rounded-md bg-sky-50 px-1.5 py-0.5 font-mono text-[11px] font-bold text-sky-800 hover:bg-sky-100"
              title={`클릭하여 전체 ID 복사: ${activeConvId}`}
            >{activeConvId}</button>
          {:else}
            <span class="truncate text-[11px] font-semibold text-slate-500">새 세션 대기 (첫 대화 시 자동 발급)</span>
          {/if}
        </div>
        {#if activeConvId}
          <button
            type="button"
            onclick={() => onCopyConvId(activeConvId)}
            class="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md bg-white px-2 text-[10.5px] font-bold text-slate-600 hover:bg-slate-100"
            style="border: var(--gt-px) solid var(--gt-line-strong);"
          >
            <TalkIcons name="copy" size={10} />
            <span>ID 복사</span>
          </button>
        {/if}
      </div>
    {/if}

    {#if showSessions && activeTool === 'agy'}
      <div class="gt-hairline-t space-y-1.5 pt-1.5">
        {#if activeConvId}
          <button
            type="button"
            onclick={() => { showSessions = false; onResumeSession(activeConvId, '현재 대화 세션'); }}
            class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl bg-sky-600 px-2.5 py-2 text-left text-white shadow-xs transition hover:bg-sky-700 active:scale-[0.99]"
          >
            <div class="min-w-0">
              <div class="text-[11.5px] font-bold">▶ 지금 대화 세션 자동 이어하기</div>
              <div class="truncate font-mono text-[10.5px] text-sky-100">ID: {activeConvId}</div>
            </div>
            <span class="shrink-0 rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-bold">자동 반영</span>
          </button>
        {/if}
        {#if loadingSessions}
          <div class="px-1 py-1 text-[11px] font-medium text-slate-400">이전 대화를 불러오는 중...</div>
        {:else if sessions.length === 0}
          <div class="px-1 py-1 text-[11px] font-medium text-slate-400">저장된 이전 대화가 없습니다.</div>
        {:else}
          <div class="max-h-40 space-y-1 overflow-y-auto pr-0.5">
            {#each sessions as s (s.id)}
              {@const cur = activeConvId === s.id}
              <button
                type="button"
                onclick={() => { showSessions = false; onResumeSession(s.id, s.title); }}
                class={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left transition ${
                  cur ? 'bg-sky-50 text-sky-900' : 'bg-white text-slate-700 hover:bg-slate-50'
                }`}
                style="border: var(--gt-px) solid var(--gt-line);"
              >
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="shrink-0 rounded bg-slate-100 px-1 py-0.2 font-mono text-[10px] font-bold text-slate-600">{s.id.slice(0, 8)}</span>
                    <span class="truncate text-[12px] font-semibold">{s.title || '이전 대화'}</span>
                  </div>
                </div>
                <span class="shrink-0 text-[10.5px] text-slate-400">{cur ? '현재 주체' : s.modified}</span>
              </button>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
  </div>
{/if}

{#if showKeyModal}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/45 px-4" onclick={(e) => e.target === e.currentTarget && (showKeyModal = false)}>
    <div class="gt-sheet w-full max-w-[320px] p-4 text-slate-800">
      <div class="mb-2.5 flex items-center justify-between">
        <span class="text-[13px] font-bold text-slate-800">AI 직결 설정 (기기 로컬 저장)</span>
        <button type="button" onclick={() => { showKeyModal = false; }} class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-slate-400 hover:bg-slate-100">
          <TalkIcons name="close" size={13} />
        </button>
      </div>
      <div class="space-y-2.5 text-[12px]">
        <div>
          <label class="mb-1 flex items-center gap-1.5 font-bold text-blue-700">
            <TalkIcons name="gemini" size={12} />
            <span>Gemini API Key</span>
          </label>
          <input type="password" bind:value={vault.geminiKey} placeholder="AIza..." class="w-full rounded-xl bg-[var(--gt-surface)] px-3 py-1.5 font-mono text-[12px] outline-none" style="border: var(--gt-px) solid var(--gt-line-strong);" />
        </div>
        <div>
          <label class="mb-1 flex items-center gap-1.5 font-bold text-amber-700">
            <TalkIcons name="claude" size={12} />
            <span>Claude API Key</span>
          </label>
          <input type="password" bind:value={vault.claudeKey} placeholder="sk-ant-..." class="w-full rounded-xl bg-[var(--gt-surface)] px-3 py-1.5 font-mono text-[12px] outline-none" style="border: var(--gt-px) solid var(--gt-line-strong);" />
        </div>
        <div>
          <label class="mb-1 flex items-center gap-1.5 font-bold text-teal-700">
            <TalkIcons name="openai" size={12} />
            <span>OpenAI API Key</span>
          </label>
          <input type="password" bind:value={vault.openaiKey} placeholder="sk-..." class="w-full rounded-xl bg-[var(--gt-surface)] px-3 py-1.5 font-mono text-[12px] outline-none" style="border: var(--gt-px) solid var(--gt-line-strong);" />
        </div>
      </div>
      <p class="mt-2.5 text-[10.5px] leading-relaxed text-slate-400">키는 이 기기에만 저장되며 공식 AI API와 직접 통신합니다. 키 없이도 내장 agy가 바로 동작합니다.</p>
      <button
        type="button"
        onclick={saveKeys}
        class="mt-3 h-9.5 w-full cursor-pointer rounded-xl bg-[#111113] text-[12.5px] font-bold text-white"
      >저장</button>
    </div>
  </div>
{/if}
