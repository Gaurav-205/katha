import { defineTheme } from '@astryxdesign/core/theme';

/**
 * The look of the whole app, light and dark: [light, dark]. A two-ink print, like a risograph poster:
 *   green ink  = everything you read
 *   red ink    = the thing you press, like the six red buttons on the book. Never use it for decoration.
 * To change a colour, edit it here and run `pnpm theme`. Never edit the files in built/.
 */
export const kathaTheme = defineTheme({
  name: 'katha',
  typography: {
    // 16px everywhere: smaller text is hard to read, and phones zoom into inputs below 16px.
    scale: { base: 16, ratio: 1.2 },
    body: { family: 'Anek Latin', fallbacks: 'system-ui, sans-serif' },
    heading: { family: 'Anek Latin', fallbacks: 'system-ui, sans-serif' },
  },
  tokens: {
    '--color-background-body': ['#eef1ea', '#0d1f18'],
    '--color-background-surface': ['#fafbf7', '#142b21'],
    '--color-background-card': ['#fafbf7', '#142b21'],
    '--color-background-popover': ['#fafbf7', '#142b21'],
    '--color-background-muted': ['#e0e7dd', '#0a1912'],
    '--color-background-inverted': ['#0f3b2b', '#e8eee3'],
    '--color-text-primary': ['#10241b', '#e8eee3'],
    '--color-text-secondary': ['#46594f', '#a9bcb0'],
    '--color-text-accent': ['#14573e', '#a5d8bf'],
    '--color-icon-primary': ['#10241b', '#e8eee3'],
    '--color-icon-secondary': ['#46594f', '#a9bcb0'],
    '--color-icon-accent': ['#14573e', '#a5d8bf'],
    '--color-accent': ['#c33214', '#ff8262'],
    '--color-accent-muted': ['#dbe6dc', '#1d3b2e'],
    '--color-on-accent': ['#ffffff', '#1c0a05'],
    '--color-border': ['#c3ccc1', '#2a4539'],
    '--color-border-emphasized': ['#14573e', '#6f9482'],
    '--color-border-control': ['#64786d', '#7d9a8b'],
    '--color-text-success': ['#14573e', '#8fd1ae'],
    '--color-text-warning': ['#7a4d00', '#f0c36a'],
    '--color-text-error': ['#a81e12', '#ffaea0'],
    '--color-error': ['#a81e12', '#ffaea0'],
    '--color-on-error': ['#ffffff', '#1c0a05'],
    // Cut paper: nearly square corners, and lines instead of shadows.
    '--radius-inner': '2px',
    '--radius-element': '4px',
    '--radius-container': '4px',
    '--radius-page': '4px',
    '--shadow-low': '0 0 0 #0000',
    // Fingers need 44px.
    '--size-element-sm': '44px',
    '--size-element-md': '46px',
    '--size-element-lg': '54px',
  },
  components: {
    button: {
      base: { fontWeight: '600', paddingInline: '20px', borderRadius: '4px' },
      'variant:secondary': {
        color: 'var(--color-text-accent)',
        backgroundColor: 'transparent',
        borderWidth: '1px',
        borderStyle: 'solid',
        borderColor: 'var(--color-border-emphasized)',
      },
      // Text-only buttons look like links, so it is clear they can be pressed.
      'variant:ghost': {
        color: 'var(--color-text-accent)',
        paddingInline: '0',
        textDecoration: 'underline',
        textUnderlineOffset: '4px',
      },
    },
    'field-label': { base: { color: 'var(--color-text-primary)', fontWeight: '600' } },
    badge: { base: { fontSize: '0.875rem', borderRadius: '2px' } },
  },
});
