<script lang="ts">
  // 1. IN: Active 1:1 room or Me-Only Vault
  import { tick } from 'svelte';
  import { talk } from '../pkg_ui_talk_shell/talk_store.svelte';

  interface Props { onBack: () => void; }
  let { onBack }: Props = $props();

  let draft = $state('');
  let sealNext = $state(false);
  let confirmBurn = $state(false);
  let scrollEl = $state<HTMLDivElement | null>(null);

  let room = $derived(talk.activeRoom);

  $effect(() => {
    void room?.messages.length;
    tick().then(() => {
      if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
    });
  });

  async function submit() {
    const txt = draft.trim();
    if (!txt || !room || room.burned) return;
    const s = sealNext;
    draft = '';
    sealNext = false;
    await talk.sendMessage(txt, s, room.id);
  }

  function handleKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit();
    }
  }

  function fmtTime(ts: number): string {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
</script>

<!-- 3. OUT: 1:1 Encrypted Chat / Me-Only Vault -->
{#if room}
  <div class="flex h-full flex-col">
    <div class="flex h-12 shrink-0 items-center justify-between border-b border-zinc-200/80 px-3 sm:px-4">
      <div class="flex min-w-0 items-center gap-2">
        <button type="button" onclick={onBack} class="cursor-pointer rounded-md px-1.5 py-1 text-[13px] font-semibold text-zinc-600 hover:bg-zinc-100 md:hidden">←</button>
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <span class="truncate text-[14px] font-bold text-zinc-950">{room.name}</span>
            <span class="rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-600">
              {room.kind === 'vault_me' ? '로컬 전용' : (room.nfcVerified ? `NFC · ${room.safetyCode}` : `1:1 · ${room.safetyCode}`)}
            </span>
          </div>
        </div>
      </div>

      {#if room.kind === 'peer_1to1' && !talk.isPcMirrorMode}
        {#if room.burned}
          <button
            type="button"
            onclick={() => talk.deleteBurnedRoom(room.id)}
            class="cursor-pointer rounded-lg border border-zinc-200 px-2.5 py-1 text-[11.5px] font-medium text-zinc-600 hover:bg-zinc-50"
          >목록에서 삭제</button>
        {:else if confirmBurn}
          <div class="flex items-center gap-1">
            <button
              type="button"
              onclick={() => { confirmBurn = false; talk.burnRoom(room.id); }}
              class="cursor-pointer rounded-lg bg-rose-600 px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-rose-700"
            >키 영구 파기 확정</button>
            <button
              type="button"
              onclick={() => { confirmBurn = false; }}
              class="cursor-pointer rounded-lg border border-zinc-200 px-2 py-1 text-[11.5px] text-zinc-600"
            >취소</button>
          </div>
        {:else}
          <button
            type="button"
            onclick={() => { confirmBurn = true; }}
            class="cursor-pointer rounded-lg border border-zinc-200 px-2.5 py-1 text-[11.5px] font-medium text-zinc-600 hover:border-rose-300 hover:text-rose-700"
          >조용히 종료</button>
        {/if}
      {/if}
    </div>

    <div bind:this={scrollEl} class="flex-1 space-y-2.5 overflow-y-auto px-4 py-4">
      {#each room.messages as m (m.id)}
        {#if m.sender === 'system'}
          <div class="mx-auto max-w-[420px] rounded-xl bg-zinc-50 px-3.5 py-2 text-center text-[11.5px] leading-relaxed text-zinc-500">
            {m.text}
          </div>
        {:else}
          <div class={`flex flex-col ${m.sender === 'me' ? 'items-end' : 'items-start'}`}>
            <div class={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-[14px] leading-relaxed whitespace-pre-wrap break-words ${m.sender === 'me' ? 'bg-zinc-950 text-white' : 'border border-zinc-200 bg-white text-zinc-950'}`}>
              {m.text}
              {#if m.sealed}
                <div class={`mt-1.5 border-t pt-1 font-mono text-[10px] ${m.sender === 'me' ? 'border-white/15 text-emerald-300' : 'border-zinc-200 text-emerald-700'}`}>
                  해시 봉인 #{m.seq} · {m.msgHash.slice(0, 12)}
                </div>
              {/if}
            </div>
            <span class="mt-1 px-1 font-mono text-[10px] text-zinc-400">{fmtTime(m.ts)}</span>
          </div>
        {/if}
      {/each}
    </div>

    {#if !room.burned}
      <div class="shrink-0 border-t border-zinc-200/80 bg-white px-3 py-2.5 sm:px-4">
        <div class="flex items-end gap-2">
          <button
            type="button"
            onclick={() => { sealNext = !sealNext; }}
            title="SHA-256 해시체인으로 위변조 불가 봉인"
            class={`shrink-0 cursor-pointer rounded-xl border px-2.5 py-2 text-[11.5px] font-semibold transition ${sealNext ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : 'border-zinc-200 bg-white text-zinc-500 hover:bg-zinc-50'}`}
          >{sealNext ? '봉인 ON' : '합의 봉인'}</button>
          <textarea
            rows="1"
            bind:value={draft}
            onkeydown={handleKey}
            placeholder={room.kind === 'vault_me' ? '나 혼자만의 비밀 기록 (로컬 암호화)...' : '암호화 메시지 입력...'}
            class="max-h-28 min-h-[38px] flex-1 resize-none rounded-xl border border-zinc-200 bg-zinc-50/70 px-3 py-2 text-[14px] text-zinc-950 outline-none focus:border-zinc-900 focus:bg-white"
          ></textarea>
          <button
            type="button"
            onclick={submit}
            disabled={!draft.trim()}
            class="shrink-0 cursor-pointer rounded-xl bg-zinc-950 px-3.5 py-2 text-[13px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-35"
          >전송</button>
        </div>
      </div>
    {/if}
  </div>
{/if}
