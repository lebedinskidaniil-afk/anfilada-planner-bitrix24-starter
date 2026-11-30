/** PWA-манифест: планнер ставится на телефон как приложение (M8, база). */

import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Планнер',
    short_name: 'Планнер',
    description: 'План дня, напоминания и задачи Битрикс24',
    start_url: '/day',
    display: 'standalone',
    background_color: '#f2eee3',
    theme_color: '#f2eee3',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    ],
  };
}
