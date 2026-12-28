import type { MetadataRoute } from 'next';

/** Lets people put Twiggy Genie on their home screen. There is no service worker on purpose: orders and chats are never kept offline. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/', start_url: '/', scope: '/', display: 'standalone', lang: 'en-IN', categories: ['food', 'shopping'],
    name: 'Twiggy Genie', short_name: 'Twiggy Genie', description: 'Say what you feel like eating. Genie checks your diet, allergies and budget, and orders only after your yes.',
    theme_color: '#12452f', background_color: '#12452f',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }, { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
    ],
  };
}
