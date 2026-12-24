<script lang="ts">
  // Custom Precision 1.7px Swiss-White Commercial Vector Icon System (Zero Raw Unicode Symbols!)
  export type IconName =
    | 'brand'
    | 'back'
    | 'dots'
    | 'invite'
    | 'attach'
    | 'smile'
    | 'send'
    | 'photo'
    | 'file'
    | 'download'
    | 'share'
    | 'qr'
    | 'close'
    | 'check'
    | 'nfc'
    | 'update'
    | 'trash'
    | 'lock'
    | 'shield'
    | 'timer'
    | 'bluetooth'
    | 'wifi'
    | 'note'
    | 'copy'
    | 'video'
    | 'pin'
    | 'flip'
    | 'mic'
    | 'mic_off'
    | 'volume'
    | 'phone'
    | 'terminal'
    | 'agy'
    | 'gemini'
    | 'claude'
    | 'openai'
    | 'orchestrate'
    | 'key';

  interface Props {
    name: IconName;
    size?: number;
    class?: string;
  }
  let { name, size = 18, class: cls = '' }: Props = $props();
</script>

{#if name === 'brand'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" class={cls} aria-hidden="true">
    <rect x="2" y="2" width="20" height="20" rx="6.5" fill="#111113" />
    <circle cx="9.8" cy="12" r="4.1" stroke="#ffffff" stroke-width="1.8" />
    <circle cx="14.2" cy="12" r="4.1" stroke="#ffffff" stroke-width="1.8" stroke-opacity="0.72" />
    <circle cx="12" cy="12" r="1.4" fill="#10b981" />
  </svg>
{:else if name === 'back'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M15 5l-7 7 7 7" />
  </svg>
{:else if name === 'dots'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" class={cls}>
    <circle cx="5.5" cy="12" r="1.65" />
    <circle cx="12" cy="12" r="1.65" />
    <circle cx="18.5" cy="12" r="1.65" />
  </svg>
{:else if name === 'invite'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <circle cx="9.5" cy="8" r="3.5" />
    <path d="M3.5 19c.6-3.2 3-5 6-5s5.4 1.8 6 5" />
    <path d="M19 8v6M16 11h6" />
  </svg>
{:else if name === 'attach'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M12 5v14M5 12h14" />
  </svg>
{:else if name === 'smile'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="9" cy="10" r="1" fill="currentColor" stroke="none" />
    <circle cx="15" cy="10" r="1" fill="currentColor" stroke="none" />
    <path d="M8.5 14.3c1 1.5 2.2 2.2 3.5 2.2s2.5-.7 3.5-2.2" />
  </svg>
{:else if name === 'send'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </svg>
{:else if name === 'photo'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <rect x="3" y="4.5" width="18" height="15" rx="3" />
    <circle cx="8.5" cy="9.5" r="1.4" />
    <path d="M21 15.5l-4.5-4.5-6 6-2.5-2.5L3 19" />
  </svg>
{:else if name === 'file'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z" />
    <path d="M14 3v5h5" />
  </svg>
{:else if name === 'download'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14" />
  </svg>
{:else if name === 'share'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M12 15V4M7.5 8.5L12 4l4.5 4.5" />
    <path d="M5 13v5a2 2 0 002 2h10a2 2 0 002-2v-5" />
  </svg>
{:else if name === 'qr'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1.2" />
    <rect x="14" y="3.5" width="6.5" height="6.5" rx="1.2" />
    <rect x="3.5" y="14" width="6.5" height="6.5" rx="1.2" />
    <path d="M14 14h2.5v2.5H14zM18.5 14h2v2M14 18.5h2.5M18.5 18.5h2v2" />
  </svg>
{:else if name === 'close'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" class={cls}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
{:else if name === 'check'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
{:else if name === 'nfc'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" class={cls}>
    <rect x="6" y="3" width="12" height="18" rx="2.8" />
    <path d="M9.5 10.2a3.6 3.6 0 015 0M10.7 12.5a1.9 1.9 0 012.6 0" />
    <circle cx="12" cy="14.7" r="0.9" fill="currentColor" stroke="none" />
  </svg>
{:else if name === 'update'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M20 12a8 8 0 10-2.3 5.65" />
    <path d="M20 4v5h-5" />
  </svg>
{:else if name === 'trash'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M4 7h16M9 7V5a1.5 1.5 0 011.5-1.5h3A1.5 1.5 0 0115 5v2" />
    <path d="M6.5 7l.9 12a2 2 0 002 1.85h5.2a2 2 0 002-1.85L17.5 7" />
  </svg>
{:else if name === 'lock'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <rect x="4.5" y="10.5" width="15" height="10" rx="2.5" />
    <path d="M8 10.5V7.5a4 4 0 018 0v3" />
  </svg>
{:else if name === 'shield'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M12 3l7 3v5.5c0 4.6-3 8.1-7 9.5-4-1.4-7-4.9-7-9.5V6l7-3z" />
    <path d="M9 12l2 2 4-4" />
  </svg>
{:else if name === 'timer'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <circle cx="12" cy="13" r="7.5" />
    <path d="M12 9.5V13l2.4 1.6M9.5 3h5" />
  </svg>
{:else if name === 'bluetooth'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M7 7.5l10 9-5 4.5V3l5 4.5-10 9" />
  </svg>
{:else if name === 'wifi'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M4.5 9.5a11 11 0 0115 0M7.8 13a6.5 6.5 0 018.4 0M11.2 16.5a1.5 1.5 0 011.6 0" />
    <circle cx="12" cy="19" r="1" fill="currentColor" stroke="none" />
  </svg>
{:else if name === 'note'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M6 4h9l4 4v11a1.5 1.5 0 01-1.5 1.5H6A1.5 1.5 0 014.5 19V5.5A1.5 1.5 0 016 4z" />
    <path d="M14.5 4v4.5H19M8.5 12h7M8.5 15.5h5" />
  </svg>
{:else if name === 'copy'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M6 15H5a2 2 0 01-2-2V5a2 2 0 012-2h8a2 2 0 012 2v1" />
  </svg>
{:else if name === 'video'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <rect x="3" y="6.5" width="13" height="11" rx="2.5" />
    <path d="M16 10l5-2.8v9.6L16 14" />
  </svg>
{:else if name === 'pin'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M12 21s6.5-5.6 6.5-10.5a6.5 6.5 0 10-13 0C5.5 15.4 12 21 12 21z" />
    <circle cx="12" cy="10.5" r="2.2" />
  </svg>
{:else if name === 'flip'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M17 4l3 3-3 3M20 7H9a5 5 0 00-5 5v1M7 20l-3-3 3-3M4 17h11a5 5 0 005-5v-1" />
  </svg>
{:else if name === 'mic'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.5 11.5a6.5 6.5 0 0013 0M12 18v3M8.5 21h7" />
  </svg>
{:else if name === 'mic_off'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M9 5a3 3 0 016 0v5M5.5 11.5a6.5 6.5 0 0010.8 4.9M12 18v3M8.5 21h7M4 4l16 16" />
  </svg>
{:else if name === 'volume'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M11 5L6 9H3v6h3l5 4V5z" />
    <path d="M15.5 8.5a5 5 0 010 7M18.5 6a8.5 8.5 0 010 12" />
  </svg>
{:else if name === 'phone'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M6.6 3.5h3.1l1.4 4.1-2 1.7a12.8 12.8 0 005.6 5.6l1.7-2 4.1 1.4v3.1a2 2 0 01-2.1 2A16.5 16.5 0 014.6 5.6a2 2 0 012-2.1z" />
  </svg>
{:else if name === 'terminal'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <rect x="3" y="4" width="18" height="16" rx="3" />
    <path d="M7.5 9.5L10.5 12l-3 2.5M12.5 15h4" />
  </svg>
{:else if name === 'agy'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <path d="M12 3l7.5 16-4.2-2.2L12 19l-3.3-2.2L4.5 19 12 3z" />
    <circle cx="12" cy="11.5" r="1.6" fill="currentColor" stroke="none" />
  </svg>
{:else if name === 'gemini'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" class={cls}>
    <path d="M12 2.5c1.1 5.2 4.3 8.4 9.5 9.5-5.2 1.1-8.4 4.3-9.5 9.5-1.1-5.2-4.3-8.4-9.5-9.5 5.2-1.1 8.4-4.3 9.5-9.5z" />
  </svg>
{:else if name === 'claude'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" class={cls}>
    <path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4" />
    <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
  </svg>
{:else if name === 'openai'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <polygon points="12,3 19.8,7.5 19.8,16.5 12,21 4.2,16.5 4.2,7.5" />
    <circle cx="12" cy="12" r="3" />
    <path d="M12 3v6M19.8 7.5l-5.2 3M19.8 16.5l-5.2-3M12 21v-6M4.2 16.5l5.2-3M4.2 7.5l5.2 3" />
  </svg>
{:else if name === 'orchestrate'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <circle cx="12" cy="5.5" r="2.3" />
    <circle cx="5.5" cy="17.5" r="2.3" />
    <circle cx="18.5" cy="17.5" r="2.3" />
    <circle cx="12" cy="13" r="2" fill="currentColor" stroke="none" />
    <path d="M12 7.8V11M7.3 16.3L10.3 14M16.7 16.3L13.7 14" />
  </svg>
{:else if name === 'key'}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class={cls}>
    <circle cx="8" cy="12" r="4" />
    <path d="M12 12h9M17.5 12v3M20.5 12v2.2" />
  </svg>
{/if}
