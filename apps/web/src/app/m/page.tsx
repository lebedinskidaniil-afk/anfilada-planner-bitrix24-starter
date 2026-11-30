/**
 * Мобильная версия планнера: одностраничное приложение внутри Битрикса,
 * без cookies (токен через сам портал). Вся логика — в клиентской
 * оболочке; серверная часть — JSON-эндпоинты /api/m/*.
 */

import { MobileApp } from '../../components/mobile/MobileApp.js';

export const dynamic = 'force-dynamic';

export default function MobilePage() {
  return <MobileApp />;
}
