'use client';

/** Живое окно: обновляет серверные данные страницы раз в interval секунд
 * (Координация с 9:10 до 9:30 — планы и отчёты докидываются на глазах). */

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

export function AutoRefresh({ seconds = 60 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  return null;
}
