<script lang="ts">
  // 1. IN: Touch-Only Auto-Flip NFC Pairing Modal (Zero Passwords · Zero Send/Receive Choice!)
  import { talk } from '../pkg_ui_talk_shell/talk_store.svelte';

  interface Props { open: boolean; onClose: () => void; }
  let { open, onClose }: Props = $props();

  let myName = $state(talk.myAlias || '나');

  function updateName() {
    talk.setMyAlias(myName);
  }
</script>

<!-- 3. OUT: Pure NFC Touch-Only Dialog (No 6-Digit Password Box!) -->
{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]" onclick={(e) => e.target === e.currentTarget && onClose()}>
    <div class="w-full max-w-[390px] rounded-2xl border border-zinc-200 bg-white p-6 text-center shadow-2xl">
      <div class="mb-4 flex items-center justify-between text-left">
        <h2 class="text-[18px] font-extrabold text-zinc-950">
          {talk.inviteTargetRoomId ? 'NFC 터치로 모임방 초대' : 'NFC 터치 대면 연결'}
        </h2>
        <button type="button" onclick={onClose} class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-[16px] font-bold text-zinc-600 hover:bg-zinc-100">✕</button>
      </div>

      <!-- Pure Touch Wave Indicator -->
      <div class="mx-auto my-5 flex h-28 w-28 items-center justify-center rounded-full border-2 border-emerald-200 bg-emerald-50/70">
        <div class="flex h-20 w-20 animate-pulse items-center justify-center rounded-full bg-zinc-950 text-[15px] font-extrabold tracking-tight text-white shadow-lg">
          NFC 터치
        </div>
      </div>

      <p class="text-[16px] font-bold leading-snug text-zinc-950">
        {talk.inviteTargetRoomId
          ? '초대할 분이 [+ NFC 터치]를 연 상태로\n두 폰의 뒷면 중앙을 맞대세요'
          : '두 사람 모두 이 화면을 열고\n폰 뒷면 중앙을 가만히 맞대세요'}
      </p>
      <p class="mt-2 text-[13.5px] leading-relaxed text-zinc-500">
        보내기/받기를 고를 필요도, 비밀번호를 칠 필요도 없습니다.<br/>
        서로 맞대면 1초 안에 자동으로 암호화 대화방이 열립니다.
      </p>

      <label class="mt-5 block text-left">
        <span class="mb-1.5 block text-[13px] font-bold text-zinc-700">상대방에게 표시할 내 이름</span>
        <input
          type="text"
          bind:value={myName}
          onblur={updateName}
          oninput={updateName}
          maxlength="20"
          class="w-full rounded-xl border border-zinc-300 px-3.5 py-3 text-[16px] text-zinc-950 outline-none focus:border-zinc-950"
        />
      </label>

      {#if talk.pairStatus}
        <div class="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-[13.5px] font-semibold leading-relaxed text-emerald-900">
          {talk.pairStatus}
        </div>
      {/if}
    </div>
  </div>
{/if}
