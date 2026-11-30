-- Страница локального приложения на портале (…/marketplace/app/<id>/),
-- автоопределяется через app.info при открытии планнера из Битрикса.
ALTER TABLE "portal_config" ADD COLUMN "appPage" TEXT;
