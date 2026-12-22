<script lang="ts">
  // 1. IN: Face-to-Face NFC / 6-Digit Proximity 1:1 Pairing Modal
  import { talk } from '../pkg_ui_talk_shell/talk_store.svelte';

  interface Props { open: boolean; onClose: () => void; }
  let { open, onClose }: Props = $props();

  let myName = $state(talk.myAlias || '나');
  let peerCode = $state('');
</script>

<!-- 3. OUT: Touch-to-Trust 1:1 Pairing Dialog -->
{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-[2px]" onclick={(e) => e.target === e.currentTarget && onClose()}>
    <div class="w-full max-w-[380px] rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl">
      <div class="mb-3 flex items-center justify-between">
        <h2 class="text-[15.5px] font-bold text-zinc-950">1:1 대면 연결 (NFC · 근접 코드)</h2>
        <button type="button" onclick={onClose} class="cursor-pointer rounded-md px-2 py-0.5 text-[14px] text-zinc-500 hover:bg-zinc-100">✕</button>
      </div>
      <p class="mb-3 text-[12px] leading-relaxed text-zinc-500">
        실제로 만난 두 사람만 폰을 맞대거나 90초 1회용 코드로 연결합니다. 일방적 연락은 구조적으로 불가능합니다.
      </p>

      <label class="mb-3 block">
        <span class="mb-1 block text-[11px] font-semibold text-zinc-600">상대에게 표시할 내 이름 (기기 간 1회 전달)</span>
        <input type="text" bind:value={myName} maxlength="20" class="w-full rounded-xl border border-zinc-200 px-3 py-2 text-[13px] outline-none focus:border-zinc-900" />
      </label>

      {#if talk.pairCode}
        <div class="mb-3 rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-center">
          <div class="text-[11px] font-medium text-zinc-500">내 90초 1회용 대면 코드</div>
          <div class="mt-1 font-mono text-[30px] font-bold tracking-[0.24em] text-zinc-950">
            {talk.pairCode.slice(0, 3)} {talk.pairCode.slice(3)}
          </div>
          <div class="mt-1.5 text-[11px] text-emerald-700">상대방 연결 대기 중...</div>
        </div>
      {:else}
        <div class="mb-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={talk.pairBusy}
            onclick={() => talk.startPairHost(myName, true)}
            class="cursor-pointer rounded-xl bg-zinc-950 py-2.5 text-[12.5px] font-semibold text-white hover:bg-zinc-800"
          >NFC · 코드 열기</button>
          <button
            type="button"
            disabled={talk.pairBusy}
            onclick={() => talk.scanNfcPair(myName)}
            class="cursor-pointer rounded-xl border border-zinc-200 bg-white py-2.5 text-[12.5px] font-semibold text-zinc-800 hover:bg-zinc-50"
          >NFC 태그 읽기</button>
        </div>
      {/if}

      <div class="border-t border-zinc-200/80 pt-3">
        <div class="mb-1.5 text-[11px] font-semibold text-zinc-600">상대방 코드 입력</div>
        <div class="flex gap-2">
          <input
            type="text"
            inputmode="numeric"
            maxlength="6"
            bind:value={peerCode}
            placeholder="6자리 숫자"
            class="min-w-0 flex-1 rounded-xl border border-zinc-200 px-3 py-2 font-mono text-[15px] tracking-widest outline-none focus:border-zinc-900"
          />
          <button
            type="button"
            disabled={talk.pairBusy || peerCode.replace(/\D/g, '').length !== 6}
            onclick={() => talk.joinPairByCode(peerCode, myName, false)}
            class="cursor-pointer rounded-xl bg-zinc-950 px-4 py-2 text-[12.5px] font-semibold text-white disabled:opacity-35"
          >연결</button>
        </div>
      </div>

      {#if talk.pairStatus}
        <div class="mt-3 rounded-lg bg-zinc-50 px-3 py-2 text-[11.5px] text-zinc-600">{talk.pairStatus}</div>
      {/if}
    </div>
  </div>
{/if}
