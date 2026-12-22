<script lang="ts">
  // 1. IN: Face-to-Face NFC / 6-Digit Proximity 1:1 Pairing Modal (Extreme Readability)
  import { talk } from '../pkg_ui_talk_shell/talk_store.svelte';

  interface Props { open: boolean; onClose: () => void; }
  let { open, onClose }: Props = $props();

  let myName = $state(talk.myAlias || '나');
  let peerCode = $state('');
</script>

<!-- 3. OUT: Touch-to-Trust 1:1 Pairing Dialog -->
{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]" onclick={(e) => e.target === e.currentTarget && onClose()}>
    <div class="w-full max-w-[400px] rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl">
      <div class="mb-3 flex items-center justify-between">
        <h2 class="text-[18px] font-extrabold text-zinc-950">1:1 대면 연결</h2>
        <button type="button" onclick={onClose} class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-[16px] font-bold text-zinc-600 hover:bg-zinc-100">✕</button>
      </div>
      <p class="mb-4 text-[14px] leading-relaxed text-zinc-600">
        한 분은 <strong>① NFC 열기</strong>, 다른 분은 <strong>② NFC 맞대기</strong>를 누른 뒤 두 폰의 뒷면 중앙을 1~2초 맞대세요.
      </p>

      <label class="mb-4 block">
        <span class="mb-1.5 block text-[13px] font-bold text-zinc-700">상대에게 보여줄 내 이름</span>
        <input type="text" bind:value={myName} maxlength="20" class="w-full rounded-xl border border-zinc-300 px-3.5 py-3 text-[16px] text-zinc-950 outline-none focus:border-zinc-950" />
      </label>

      {#if talk.pairCode}
        <div class="mb-4 rounded-2xl border-2 border-zinc-200 bg-zinc-50 p-5 text-center">
          <div class="text-[13px] font-semibold text-zinc-600">내 90초 1회용 대면 숫자</div>
          <div class="mt-1.5 font-mono text-[36px] font-extrabold tracking-[0.24em] text-zinc-950">
            {talk.pairCode.slice(0, 3)} {talk.pairCode.slice(3)}
          </div>
          <div class="mt-2 text-[13.5px] font-semibold text-emerald-700">상대방 연결 대기 중...</div>
        </div>
      {:else}
        <div class="mb-4 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={talk.pairBusy}
            onclick={() => talk.startPairHost(myName, true)}
            class="min-h-[50px] cursor-pointer rounded-xl bg-zinc-950 px-2 text-[14px] font-bold text-white hover:bg-zinc-800"
          >① NFC 열기 (보내기)</button>
          <button
            type="button"
            disabled={talk.pairBusy}
            onclick={() => talk.scanNfcPair(myName)}
            class="min-h-[50px] cursor-pointer rounded-xl border-2 border-zinc-900 bg-white px-2 text-[14px] font-bold text-zinc-950 hover:bg-zinc-50"
          >② NFC 맞대기 (받기)</button>
        </div>
      {/if}

      <div class="border-t border-zinc-200 pt-4">
        <div class="mb-2 text-[13px] font-bold text-zinc-700">상대방 6자리 숫자 입력</div>
        <div class="flex gap-2">
          <input
            type="text"
            inputmode="numeric"
            maxlength="6"
            bind:value={peerCode}
            placeholder="숫자 6자리"
            class="min-w-0 flex-1 rounded-xl border border-zinc-300 px-3.5 py-3 font-mono text-[18px] font-bold tracking-widest outline-none focus:border-zinc-950"
          />
          <button
            type="button"
            disabled={talk.pairBusy || peerCode.replace(/\D/g, '').length !== 6}
            onclick={() => talk.joinPairByCode(peerCode, myName, false)}
            class="min-h-[48px] cursor-pointer rounded-xl bg-zinc-950 px-5 text-[15px] font-bold text-white disabled:opacity-35"
          >연결</button>
        </div>
      </div>

      {#if talk.pairStatus}
        <div class="mt-3.5 rounded-xl bg-zinc-100 px-3.5 py-2.5 text-[13.5px] leading-relaxed text-zinc-700">{talk.pairStatus}</div>
      {/if}
    </div>
  </div>
{/if}
