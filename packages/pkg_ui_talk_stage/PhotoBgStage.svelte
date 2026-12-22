<script lang="ts">
  // 1. IN: Commercial-Grade Top Media & File Stream (Pixel-Accurate Height, Zero Reflow Jitter)
  import { tick } from 'svelte';
  import { talk, type RoomBgConfig, type TalkMessage } from '../pkg_ui_talk_shell/talk_store.svelte';
  import TalkIcons from '../pkg_ui_talk_shell/TalkIcons.svelte';

  interface Props {
    heightPx: number;
    mediaItems: TalkMessage[];
    topBg?: RoomBgConfig | null;
    onPickFile: () => void;
  }
  let { heightPx, mediaItems, topBg = null, onPickFile }: Props = $props();

  let scrollEl = $state<HTMLDivElement | null>(null);
  let imgMaxH = $derived(Math.max(84, Math.min(250, Math.round(heightPx - 64))));
  let compactEmpty = $derived(heightPx < 155);
  let isDarkBg = $derived(topBg?.kind === 'color' && topBg.value.toLowerCase() === '#18181b');
  let isPhotoBg = $derived(topBg?.kind === 'photo' && Boolean(topBg.value));
  let sectionStyle = $derived(() => {
    const h = `height: ${Math.max(0, Math.round(heightPx))}px;`;
    if (topBg?.kind === 'color' && topBg.value) return `${h} background-color: ${topBg.value};`;
    if (topBg?.kind === 'photo' && topBg.value) {
      return `${h} background-image: url(${topBg.value}); background-size: cover; background-position: center;`;
    }
    return h;
  });

  $effect(() => {
    void mediaItems.length;
    void talk.imeOpen;
    tick().then(() => {
      if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
      requestAnimationFrame(() => {
        if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
      });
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

<!-- 3. OUT: Precision Swiss-White Top Media & Files Canvas -->
<section
  style={sectionStyle()}
  class="relative flex w-full shrink-0 flex-col overflow-hidden bg-[var(--gt-surface)]"
>
  {#if isPhotoBg}
    <div class="pointer-events-none absolute inset-0 bg-white/38 backdrop-blur-[1px]"></div>
  {/if}
  {#if heightPx > 32}
    {#if mediaItems.length === 0}
      <div class={`relative z-10 flex flex-1 flex-col items-center justify-center px-6 text-center ${compactEmpty ? 'gap-1.5 py-2' : 'gap-3'}`}>
        {#if !compactEmpty}
          <div class="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/95 text-zinc-400 shadow-[0_1px_3px_rgba(17,17,19,0.06)]" style="border: var(--gt-px) solid var(--gt-line-strong);">
            <TalkIcons name="photo" size={20} />
          </div>
        {/if}
        <div class={`text-[13px] font-medium tracking-tight ${isDarkBg ? 'text-zinc-300' : isPhotoBg ? 'rounded-full bg-white/80 px-3 py-1 text-zinc-700' : 'text-zinc-500'}`}>
          보낸 사진과 파일이 여기에 정리됩니다
        </div>
        {#if !talk.isPcMirrorMode}
          <button
            type="button"
            onclick={onPickFile}
            class="gt-pill-btn !bg-white"
          >
            <TalkIcons name="attach" size={14} />
            <span>사진 · 파일 올리기</span>
          </button>
        {/if}
      </div>
    {:else}
      <!-- Subtle Floating Count & Quick Upload Header -->
      <div class={`relative z-10 flex h-9 shrink-0 items-center justify-between px-4 ${isPhotoBg ? 'bg-white/75 backdrop-blur-sm' : ''}`} style="border-bottom: var(--gt-px) solid var(--gt-line);">
        <span class={`text-[11.5px] font-semibold tracking-tight ${isDarkBg ? 'text-zinc-400' : 'text-zinc-500'}`}>
          사진 · 파일 <span class={`font-mono ${isDarkBg ? 'text-white' : 'text-zinc-800'}`}>{mediaItems.length}</span>
        </span>
        {#if !talk.isPcMirrorMode}
          <button
            type="button"
            onclick={onPickFile}
            class={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-semibold transition ${isDarkBg ? 'text-zinc-200 hover:bg-white/10' : 'text-zinc-600 hover:bg-white hover:text-zinc-950'}`}
          >
            <TalkIcons name="attach" size={13} />
            <span>추가</span>
          </button>
        {/if}
      </div>

      <div bind:this={scrollEl} class="relative z-10 flex-1 space-y-3 overflow-y-auto px-4 py-3 sm:px-6">
        {#each mediaItems as m (m.id)}
          {#if m.file}
            <div class={`flex flex-col ${m.sender === 'me' ? 'items-end' : 'items-start'}`}>
              {#if m.file.mime.startsWith('image/')}
                <button
                  type="button"
                  onclick={() => m.file && talk.openPhotoLightbox(m.file)}
                  class="group relative max-w-[86%] cursor-pointer overflow-hidden rounded-2xl bg-white shadow-[0_2px_10px_rgba(17,17,19,0.06)] transition active:scale-[0.985]"
                  style="border: var(--gt-px) solid var(--gt-line-strong);"
                  title="눌러서 크게 보기"
                >
                  <img
                    src={`data:${m.file.mime};base64,${m.file.dataB64}`}
                    alt={m.file.name}
                    style={`max-height: ${imgMaxH}px;`}
                    class="w-full bg-zinc-950/[0.03] object-contain"
                  />
                </button>
              {:else}
                <div
                  class={`flex w-full max-w-[310px] flex-col gap-2.5 rounded-2xl p-3.5 shadow-[0_1px_4px_rgba(17,17,19,0.05)] ${m.sender === 'me' ? 'bg-[#111113] text-white' : 'bg-white text-[#111113]'}`}
                  style={m.sender === 'me' ? '' : 'border: var(--gt-px) solid var(--gt-line-strong);'}
                >
                  <div class="flex items-center gap-3">
                    <div class={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${m.sender === 'me' ? 'bg-white/10 text-white' : 'bg-[var(--gt-surface)] text-zinc-700'}`}>
                      <TalkIcons name="file" size={18} />
                    </div>
                    <div class="min-w-0 flex-1">
                      <div class="truncate text-[14px] font-semibold tracking-tight">{m.file.name}</div>
                      <div class={`mt-0.5 font-mono text-[11.5px] ${m.sender === 'me' ? 'text-zinc-400' : 'text-zinc-500'}`}>
                        {formatBytes(m.file.size)}
                      </div>
                    </div>
                  </div>
                  <div class="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onclick={() => m.file && talk.saveReceivedFile(m.file)}
                      class={`inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-xl text-[12.5px] font-semibold transition ${m.sender === 'me' ? 'bg-white/12 text-white hover:bg-white/20' : 'bg-[var(--gt-surface)] text-zinc-800 hover:bg-zinc-200/70'}`}
                    >
                      <TalkIcons name="download" size={13} />
                      <span>저장</span>
                    </button>
                    <button
                      type="button"
                      onclick={() => m.file && talk.exportFile(m.file)}
                      class={`inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-xl text-[12.5px] font-semibold transition ${m.sender === 'me' ? 'bg-white text-[#111113] hover:bg-zinc-200' : 'bg-[#111113] text-white hover:bg-zinc-800'}`}
                    >
                      <TalkIcons name="share" size={13} />
                      <span>내보내기</span>
                    </button>
                  </div>
                </div>
              {/if}
              <span class="mt-1 px-1 text-[11px] font-medium text-zinc-400">
                {m.sender === 'me' ? '나' : (m.senderName || '상대')} · {fmtTime(m.ts)}
              </span>
            </div>
          {/if}
        {/each}
      </div>
    {/if}
  {/if}
</section>
