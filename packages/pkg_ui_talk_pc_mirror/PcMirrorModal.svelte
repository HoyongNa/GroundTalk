<script lang="ts">
  // 1. IN: Zero-Storage RAM-Only PC Mirror Linking Modal
  import { talk } from '../pkg_ui_talk_shell/talk_store.svelte';

  interface Props { open: boolean; onClose: () => void; }
  let { open, onClose }: Props = $props();

  let code = $state('');
  let pcUrl = $derived(
    talk.lanIps.length > 0
      ? `http://${talk.lanIps[0]}:${talk.port}/pc`
      : `${window.location.origin}/pc`
  );
</script>

<!-- 3. OUT: PC RAM Mirror Controller -->
{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-[2px]" onclick={(e) => e.target === e.currentTarget && onClose()}>
    <div class="w-full max-w-[380px] rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl">
      <div class="mb-3 flex items-center justify-between">
        <h2 class="text-[15.5px] font-bold text-zinc-950">무흔적 PC 미러 (RAM 전용)</h2>
        <button type="button" onclick={onClose} class="cursor-pointer rounded-md px-2 py-0.5 text-[14px] text-zinc-500 hover:bg-zinc-100">✕</button>
      </div>

      {#if talk.mirrorLinked}
        <div class="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
          <div class="flex items-center gap-2 text-[13px] font-bold text-emerald-900">
            <span class="h-2 w-2 rounded-full bg-emerald-500"></span>
            <span>PC 미러 연결됨 ({talk.mirrorPcLabel})</span>
          </div>
          <p class="mt-1.5 text-[12px] leading-relaxed text-emerald-800/80">
            PC 디스크에는 대화 기록과 암호키가 0바이트 저장됩니다. 연결을 끊는 즉시 PC 메모리가 백지로 소거됩니다.
          </p>
        </div>
        <button
          type="button"
          onclick={() => { talk.revokePcMirror(); onClose(); }}
          class="mt-3 w-full cursor-pointer rounded-xl bg-rose-600 py-2.5 text-[13px] font-semibold text-white hover:bg-rose-700"
        >PC 연결 즉시 끊기 & 메모리 소거</button>
      {:else}
        <p class="mb-3 text-[12px] leading-relaxed text-zinc-500">
          PC 브라우저에서 아래 주소를 연 뒤 화면에 뜨는 6자리 코드를 입력하세요.
        </p>
        <div class="mb-3 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-[12px] text-zinc-800 select-all">
          {pcUrl}
        </div>
        <div class="flex gap-2">
          <input
            type="text"
            inputmode="numeric"
            maxlength="6"
            bind:value={code}
            placeholder="PC 6자리 코드"
            class="min-w-0 flex-1 rounded-xl border border-zinc-200 px-3 py-2 font-mono text-[15px] tracking-widest outline-none focus:border-zinc-900"
          />
          <button
            type="button"
            disabled={talk.mirrorBusy || code.replace(/\D/g, '').length !== 6}
            onclick={() => talk.linkPcByCode(code)}
            class="cursor-pointer rounded-xl bg-zinc-950 px-4 py-2 text-[12.5px] font-semibold text-white disabled:opacity-35"
          >연결</button>
        </div>
        {#if talk.mirrorError}
          <div class="mt-2.5 rounded-lg bg-rose-50 px-3 py-2 text-[11.5px] text-rose-700">{talk.mirrorError}</div>
        {/if}
      {/if}
    </div>
  </div>
{/if}
