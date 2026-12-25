<script lang="ts">
  // 1. IN: GroundTalk v3.26.0 — Built-In Linux PTY Terminal & Multi-AI Orchestration Stage (My Memo Backdrop)
  import { onMount, tick } from 'svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';
  import {
    getNativePtyBridge,
    loadAiKeyVault,
    loadOrchProviders,
    saveAiKeyVault,
    saveOrchProviders,
    stripAnsiSequences,
    type AiKeyVault,
    type AiProviderId,
    type AiToolId,
  } from './talk_ai_orchestrator';

  interface Props {
    heightPx: number;
    activeTool: AiToolId;
    agyOnline: boolean;
    busy: boolean;
    peerLangLabel?: string;
    onSelectTool: (tool: AiToolId) => void;
    onAgyOnlineChange: (online: boolean) => void;
    onOrchProvidersChange: (providers: AiProviderId[]) => void;
    onVaultChange: (vault: AiKeyVault) => void;
  }
  let {
    heightPx,
    activeTool,
    agyOnline,
    busy,
    peerLangLabel = '',
    onSelectTool,
    onAgyOnlineChange,
    onOrchProvidersChange,
    onVaultChange,
  }: Props = $props();

  let ptyText = $state('');
  let agyText = $state('');
  let termFontPx = $state(11.5);
  let showKeyModal = $state(false);
  let vault = $state<AiKeyVault>(loadAiKeyVault());
  let orchProviders = $state<AiProviderId[]>(loadOrchProviders());
  let outEl = $state<HTMLPreElement | null>(null);

  let visibleOutput = $derived(
    activeTool === 'agy' && agyOnline
      ? (agyText || 'agy 로컬 브리지 연결됨 · 아래 입력창에 질문 또는 명령어 입력')
      : (ptyText || 'GroundTalk 내장 Linux 터미널 (bash · python3 · git · notes) 준비 중...\n~/notes/notepad.md 실시간 연동 · 아래 입력창에서 바로 실행')
  );

  onMount(() => {
    onVaultChange(vault);
    onOrchProvidersChange(orchProviders);
    const native = getNativePtyBridge();
    if (native) {
      native.ptyStart?.(22, 68);
      const snap = native.ptySnapshot?.() || '';
      if (snap) ptyText = stripAnsiSequences(snap);
    }
    const win = window as unknown as Record<string, unknown>;
    const prevCb = win.__gtOnPtyOutput;
    win.__gtOnPtyOutput = (chunk: string) => {
      if (typeof prevCb === 'function') prevCb(chunk);
      const clean = stripAnsiSequences(String(chunk || ''));
      if (!clean) return;
      ptyText = (ptyText + clean).slice(-24000);
      tick().then(() => { if (outEl) outEl.scrollTop = outEl.scrollHeight; });
    };

    const probeAgy = () => {
      const n = getNativePtyBridge();
      if (!n?.agyBridgeProbe) { onAgyOnlineChange(false); return; }
      const ok = Boolean(n.agyBridgeProbe());
      onAgyOnlineChange(ok);
      if (ok && n.agyBridgeSnapshot) {
        try {
          const parsed = JSON.parse(n.agyBridgeSnapshot());
          if (parsed?.ok && typeof parsed.text === 'string') {
            agyText = stripAnsiSequences(parsed.text).slice(-24000);
          }
        } catch {}
      }
    };
    probeAgy();
    const timer = setInterval(() => {
      if (activeTool === 'agy' || agyOnline) probeAgy();
    }, 1800);

    return () => {
      clearInterval(timer);
      win.__gtOnPtyOutput = prevCb;
    };
  });

  $effect(() => {
    void visibleOutput;
    tick().then(() => { if (outEl) outEl.scrollTop = outEl.scrollHeight; });
  });

  function sendCtrlC() {
    const n = getNativePtyBridge();
    if (activeTool === 'agy' && agyOnline) {
      n?.agyBridgeCtrlC?.();
    } else {
      n?.ptyCtrlC?.();
    }
  }

  function clearTerm() {
    if (activeTool === 'agy' && agyOnline) {
      agyText = '';
    } else {
      getNativePtyBridge()?.ptyClear?.();
      ptyText = '';
    }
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

  const TOOL_ITEMS: Array<{ id: AiToolId; label: string; icon: 'terminal' | 'agy' | 'gemini' | 'claude' | 'openai' | 'orchestrate'; accent: string }> = [
    { id: 'shell', label: '터미널', icon: 'terminal', accent: 'bg-emerald-600 text-white' },
    { id: 'agy', label: 'agy', icon: 'agy', accent: 'bg-sky-500 text-white' },
    { id: 'gemini', label: 'Gemini', icon: 'gemini', accent: 'bg-blue-600 text-white' },
    { id: 'claude', label: 'Claude', icon: 'claude', accent: 'bg-amber-600 text-white' },
    { id: 'openai', label: 'OpenAI', icon: 'openai', accent: 'bg-teal-600 text-white' },
    { id: 'orchestrate', label: 'AI 오케스트레이션', icon: 'orchestrate', accent: 'bg-violet-600 text-white' },
  ];
</script>

<!-- 3. OUT: Clean Regular Linux POSIX PTY Terminal + Minimal AI Tool Icon Strip -->
<div
  class="absolute inset-x-0 top-0 z-10 flex flex-col overflow-hidden bg-[#0b0e14] text-slate-100 select-text"
  style={`height: ${Math.max(0, Math.round(heightPx))}px;`}
>
  {#if heightPx > 32}
    <!-- Minimal Regular Terminal Bar (Compact Icon-Only AI Connectors + Standard ^C / Zoom / Clear) -->
    <div data-no-stage-swipe="1" class="flex shrink-0 items-center justify-between gap-1 border-b border-white/10 bg-[#111622] px-2 py-1">
      <div class="flex min-w-0 items-center gap-1 overflow-x-auto">
        {#each TOOL_ITEMS as t (t.id)}
          {@const selected = activeTool === t.id}
          {@const readyDot =
            (t.id === 'agy' && agyOnline) ||
            (t.id === 'gemini' && Boolean(vault.geminiKey)) ||
            (t.id === 'claude' && Boolean(vault.claudeKey)) ||
            (t.id === 'openai' && Boolean(vault.openaiKey))}
          <button
            type="button"
            onclick={() => onSelectTool(t.id)}
            title={t.label}
            aria-label={t.label}
            class={`relative inline-flex h-6.5 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-md px-2 text-[11px] font-bold transition active:scale-95 ${
              selected ? t.accent : 'bg-white/6 text-slate-300 hover:bg-white/12'
            }`}
          >
            <TalkIcons name={t.icon} size={13} />
            {#if t.id === 'shell' || selected}
              <span>{t.label}</span>
            {/if}
            {#if readyDot && !selected}
              <span class="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-emerald-400"></span>
            {/if}
          </button>
        {/each}
      </div>

      <div class="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onclick={() => { termFontPx = Math.max(9.5, +(termFontPx - 1).toFixed(1)); }}
          class="flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded-md bg-white/8 text-[10.5px] font-bold text-slate-300 hover:bg-white/15"
          title="터미널 글자 작게"
        >A-</button>
        <button
          type="button"
          onclick={() => { termFontPx = Math.min(18, +(termFontPx + 1).toFixed(1)); }}
          class="flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded-md bg-white/8 text-[10.5px] font-bold text-slate-300 hover:bg-white/15"
          title="터미널 글자 크게"
        >A+</button>
        <button
          type="button"
          onclick={sendCtrlC}
          class="h-6.5 cursor-pointer rounded-md bg-rose-500/20 px-1.5 font-mono text-[10px] font-bold text-rose-300 hover:bg-rose-500/35"
          title="실행 중단 (Ctrl+C)"
        >^C</button>
        <button
          type="button"
          onclick={clearTerm}
          class="h-6.5 cursor-pointer rounded-md bg-white/8 px-1.5 text-[10px] font-semibold text-slate-300 hover:bg-white/15"
          title="화면 지우기"
        >CLR</button>
        <button
          type="button"
          onclick={() => { showKeyModal = true; }}
          class="flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded-md bg-white/8 text-slate-300 hover:bg-white/15"
          title="AI API 키 설정 (로컬 저장)"
        >
          <TalkIcons name="key" size={12} />
        </button>
      </div>
    </div>

    <!-- Orchestration Multi-AI Selector Strip (visible only in Orchestrate mode) -->
    {#if activeTool === 'orchestrate'}
      <div class="flex shrink-0 items-center justify-between gap-2 border-b border-violet-500/25 bg-violet-950/35 px-2.5 py-1 text-[10.5px]">
        <div class="flex items-center gap-1.5">
          <span class="font-bold text-violet-300">동시 호출:</span>
          {#each (['agy', 'gemini', 'claude', 'openai'] as AiProviderId[]) as p}
            {@const on = orchProviders.includes(p)}
            <button
              type="button"
              onclick={() => toggleOrchProvider(p)}
              class={`cursor-pointer rounded-md px-1.5 py-0.5 font-bold uppercase transition ${on ? 'bg-violet-500 text-white' : 'bg-white/8 text-slate-400'}`}
            >{p}</button>
          {/each}
        </div>
        {#if peerLangLabel}
          <span class="font-semibold text-indigo-300">→ {peerLangLabel} 자동 번역</span>
        {/if}
      </div>
    {:else if peerLangLabel}
      <div class="flex shrink-0 items-center justify-between border-b border-white/6 bg-[#0e131e] px-2.5 py-0.5 text-[10px] text-indigo-300">
        <span>AI 입력 자동 번역 활성: <b>{peerLangLabel}</b> (명령어는 원문 실행)</span>
        {#if busy}<span class="animate-pulse font-bold text-emerald-400">실행 중…</span>{/if}
      </div>
    {/if}

    <!-- Live Monospace POSIX PTY / agy Output Viewport -->
    <pre
      bind:this={outEl}
      style={`font-size: ${termFontPx}px; line-height: 1.42;`}
      class="min-h-0 flex-1 overflow-y-auto px-3 py-2 font-mono whitespace-pre-wrap break-all text-emerald-100/95"
    >{visibleOutput}</pre>
  {/if}
</div>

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
      <p class="mt-2.5 text-[10.5px] leading-relaxed text-slate-400">키는 이 기기에만 저장되며 GroundTalk 서버를 거치지 않고 공식 AI API와 직접 통신합니다. 키 없이도 내장 터미널 및 로컬 agy 브리지가 동작합니다.</p>
      <button
        type="button"
        onclick={saveKeys}
        class="mt-3 h-9.5 w-full cursor-pointer rounded-xl bg-[#111113] text-[12.5px] font-bold text-white"
      >저장</button>
    </div>
  </div>
{/if}
