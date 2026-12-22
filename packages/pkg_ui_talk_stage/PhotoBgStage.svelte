<script lang="ts">
  // 1. IN: Per-Room Top Media & File Stream (Separated from Text Chat!)
  import { tick } from 'svelte';
  import { talk, type TalkMessage } from '../pkg_ui_talk_shell/talk_store.svelte';

  interface Props {
    heightPct: number;
    mediaItems: TalkMessage[];
    onPickFile: () => void;
  }
  let { heightPct, mediaItems, onPickFile }: Props = $props();

  let scrollEl = $state<HTMLDivElement | null>(null);

  $effect(() => {
    void mediaItems.length;
    tick().then(() => {
      if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
    });
  });

  function formatBytes(n: number): string {
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function fmtTime(ts: number): string {
    const d = new Date(ts);
    const h = d.getHours();
    const ampm = h < 12 ? '오전' : '오후';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${ampm} ${h12}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
</script>

<!-- 3. OUT: Clean Top 50% Photos & Files Stream -->
{#if heightPct > 0.2}
  <section
    style={`height: ${heightPct}%;`}
    class="relative flex w-full shrink-0 flex-col overflow-hidden bg-zinc-50/70"
  >
    {#if mediaItems.length === 0}
      <div class="flex flex-1 flex-col items-center justify-center gap-2.5 px-6 text-center">
        <p class="text-[14px] font-medium text-zinc-400">사진 · 파일이 여기에 표시됩니다</p>
        {#if !talk.isPcMirrorMode}
          <button
            type="button"
            onclick={onPickFile}
            class="min-h-[38px] cursor-pointer rounded-xl border border-zinc-200 bg-white px-4 text-[13.5px] font-bold text-zinc-800 transition hover:border-zinc-900 active:scale-95"
          >+ 사진 · 파일 올리기</button>
        {/if}
      </div>
    {:else}
      <div bind:this={scrollEl} class="flex-1 space-y-3 overflow-y-auto px-4 py-3 sm:px-6">
        {#each mediaItems as m (m.id)}
          {#if m.file}
            <div class={`flex flex-col ${m.sender === 'me' ? 'items-end' : 'items-start'}`}>
              {#if m.file.mime.startsWith('image/')}
                <button
                  type="button"
                  onclick={() => m.file && talk.openPhotoLightbox(m.file)}
                  class="max-w-[88%] cursor-pointer overflow-hidden rounded-2xl border border-zinc-200/90 bg-white shadow-xs transition active:scale-[0.985]"
                  title="눌러서 크게 보기 · 줌"
                >
                  <img
                    src={`data:${m.file.mime};base64,${m.file.dataB64}`}
                    alt={m.file.name}
                    class="max-h-[260px] w-full object-contain bg-zinc-950/5"
                  />
                </button>
              {:else}
                <div class={`flex w-full max-w-[320px] flex-col gap-2 rounded-2xl border px-4 py-3 ${m.sender === 'me' ? 'border-zinc-900 bg-zinc-950 text-white' : 'border-zinc-200 bg-white text-zinc-950'}`}>
                  <div class="flex items-center gap-2.5">
                    <span class="text-[20px] leading-none">📎</span>
                    <div class="min-w-0 flex-1">
                      <div class="truncate text-[14.5px] font-bold">{m.file.name}</div>
                      <div class={`text-[12px] ${m.sender === 'me' ? 'text-zinc-400' : 'text-zinc-500'}`}>
                        {formatBytes(m.file.size)}
                      </div>
                    </div>
                  </div>
                  <div class="flex items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onclick={() => m.file && talk.saveReceivedFile(m.file)}
                      class={`flex-1 cursor-pointer rounded-xl py-1.5 text-[12.5px] font-bold ${m.sender === 'me' ? 'bg-white/15 text-white hover:bg-white/25' : 'border border-zinc-200 bg-zinc-50 text-zinc-900 hover:bg-zinc-100'}`}
                    >저장</button>
                    <button
                      type="button"
                      onclick={() => m.file && talk.exportFile(m.file)}
                      class={`flex-1 cursor-pointer rounded-xl py-1.5 text-[12.5px] font-bold ${m.sender === 'me' ? 'bg-white text-zinc-950 hover:bg-zinc-200' : 'bg-zinc-950 text-white hover:bg-zinc-800'}`}
                    >내보내기</button>
                  </div>
                </div>
              {/if}
              <span class="mt-1 px-1.5 text-[11px] text-zinc-400">
                {m.sender === 'me' ? '나' : (m.senderName || '상대')} · {fmtTime(m.ts)}
              </span>
            </div>
          {/if}
        {/each}
      </div>
    {/if}
  </section>
{/if}
