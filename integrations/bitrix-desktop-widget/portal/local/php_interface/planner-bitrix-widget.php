<?php

use Bitrix\Main\Context;
use Bitrix\Main\Page\Asset;

if (!function_exists('AddEventHandler')) {
    return;
}

function plannerBitrixWidgetSettings(): array
{
    $file = '/etc/planner-bitrix-widget/settings.php';
    if (!is_readable($file)) return [];
    $settings = require $file;
    if (!is_array($settings) || !is_string($settings['appPath'] ?? null)
        || !preg_match('~^/marketplace/app/[1-9][0-9]*/$~D', $settings['appPath'])
        || !is_string($settings['plannerOrigin'] ?? null)
        || !preg_match('~^https://[a-z0-9.-]+$~iD', $settings['plannerOrigin'])) return [];
    return $settings;
}

function plannerBitrixWidgetEnabled(int $userId): bool
{
    if ($userId < 1 || !is_readable('/etc/planner-bitrix-widget/access')) {
        return false;
    }
    $access = trim((string) file_get_contents('/etc/planner-bitrix-widget/access'));
    return $access === 'all' || in_array((string) $userId, explode(',', $access), true);
}

AddEventHandler('main', 'OnProlog', static function (): void {
    global $USER;

    if (!is_object($USER) || !$USER->IsAuthorized() || !plannerBitrixWidgetEnabled((int) $USER->GetID())) {
        return;
    }

    $request = Context::getCurrent()->getRequest();
    $path = (string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
    $userAgent = (string) ($_SERVER['HTTP_USER_AGENT'] ?? '');
    if (strtolower((string) ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '')) === 'xmlhttprequest'
        || $request->isPost() || $request->getQuery('IFRAME') === 'Y'
        || preg_match('~^/(?:bitrix|local|rest|oauth)(?:/|$)~i', $path)
        || preg_match('~Android|iPhone|iPod|iPad|Mobile|BitrixMobile~i', $userAgent)) {
        return;
    }

    $settings = plannerBitrixWidgetSettings();
    if (!$settings) return;
    $assets = Asset::getInstance();
    $assets->addString('<meta name="planner-bitrix-app" content="' . $settings['appPath'] . '">', true);
    $assets->addCss('/local/js/planner-bitrix/widget.css');
    $assets->addJs('/local/js/planner-bitrix/widget.js');
});
