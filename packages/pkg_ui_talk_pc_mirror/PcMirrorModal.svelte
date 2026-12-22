<script lang="ts">
  // 1. IN: Zero-Storage RAM-Only PC Mirror Linking Modal (Extreme Readability)
  import { talk } from '../pkg_ui_talk_shell/talk_store.svelte';

  interface Props { open: boolean; onClose: () => void; }
  let { open, onClose }: Props = $props();

  let code = $state('');
  let pcUrl = $derived(
    talk.relayBase
      ? `${talk.relayBase}/pc`
      : (talk.lanIps.length > 0 ? `http://${talk.lanIps[0]}:${talk.port}/pc` : `${window.location.origin}/pc`)
  );
</script>

<!-- 3. OUT: PC RAM Mirror Controller -->
{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]" onclick={(e) => e.target === e.currentTarget && onClose()}>
    <div class="w-full max-w-[400px] rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl">
      <div class="mb-3 flex items-center justify-between">
        <h2 class="text-[18px] font-extrabold text-zinc-950">무흔적 PC 미러</h2>
        <button type="button" onclick={onClose} class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-[16px] font-bold text-zinc-600 hover:bg-zinc-100">✕</button>
      </div>

      {#if talk.mirrorLinked}
        <div class="rounded-2xl border border-emerald-300 bg-emerald-50 p-4">
          <div class="flex items-center gap-2 text-[15px] font-bold text-emerald-950">
            <span class="h-2.5 w-2.5 rounded-full bg-emerald-500"></span>
            <span>PC 연결됨 ({talk.mirrorPcLabel})</span>
          </div>
          <p class="mt-2 text-[14px] leading-relaxed text-emerald-900">
            PC에는 대화와 암호키가 저장되지 않습니다. 아래 버튼을 누르면 PC 화면이 즉시 백지로 지워집니다.
          </p>
        </div>
        <button
          type="button"
          onclick={() => { talk.revokePcMirror(); onClose(); }}
          class="mt-4 min-h-[48px] w-full cursor-pointer rounded-xl bg-rose-600 text-[15px] font-bold text-white hover:bg-rose-700"
        >PC 연결 즉시 끊기 & 메모리 소거</button>
      {:else}
        <p class="mb-3 text-[14px] leading-relaxed text-zinc-600">
          PC 브라우저에서 아래 주소를 열고 화면의 6자리 숫자를 입력하세요.
        </p>
        <div class="mb-4 rounded-xl border border-zinc-300 bg-zinc-50 px-3.5 py-2.5 font-mono text-[13px] break-all text-zinc-900 select-all">
          {pcUrl}
        </div>
        <div class="flex gap-2">
          <input
            type="text"
            inputmode="numeric"
            maxlength="6"
            bind:value={code}
            placeholder="PC 6자리 숫자"
            class="min-w-0 flex-1 rounded-xl border border-zinc-300 px-3.5 py-3 font-mono text-[18px] font-bold tracking-widest outline-none focus:border-zinc-950"
          />
          <button
            type="button"
            disabled={talk.mirrorBusy || code.replace(/\D/g, '').length !== 6}
            onclick={() => talk.linkPcByCode(code)}
            class="min-h-[48px] cursor-pointer rounded-xl bg-zinc-950 px-5 text-[15px] font-bold text-white disabled:opacity-35"
          >연결</button>
        </div>
        {#if talk.mirrorError}
          <div class="mt-3 rounded-xl bg-rose-50 px-3.5 py-2.5 text-[13.5px] text-rose-700">{talk.mirrorError}</div>
        {/if}
      {/if}
    </div>
  </div>
{/if}
