<?php

use Bitrix\Main\Web\HttpClient;

define('STOP_STATISTICS', true);
define('NO_AGENT_CHECK', true);
define('PUBLIC_AJAX_MODE', true);
// У маршрута свой JSON-ответ и обязательные проверки сессии и CSRF ниже.
define('NOT_CHECK_PERMISSIONS', true);
require $_SERVER['DOCUMENT_ROOT'] . '/bitrix/modules/main/include/prolog_before.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: private, no-store');

function plannerBitrixWidgetError(int $status, string $message): void
{
    http_response_code($status);
    echo json_encode(['error' => $message], JSON_UNESCAPED_UNICODE);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    header('Allow: POST');
    plannerBitrixWidgetError(405, 'Недопустимый метод.');
}
if (!is_object($USER) || !$USER->IsAuthorized()) {
    plannerBitrixWidgetError(401, 'Войдите в Битрикс24.');
}
if (!check_bitrix_sessid() || !function_exists('plannerBitrixWidgetEnabled')
    || !plannerBitrixWidgetEnabled((int) $USER->GetID())) {
    plannerBitrixWidgetError(403, 'Обновите страницу Битрикса.');
}

$action = $_POST['action'] ?? '';
$fieldsByAction = [
    'read' => ['day'],
    'mark' => ['day', 'id', 'done'],
    'add' => ['day', 'text'],
    'edit' => ['day', 'id', 'text', 'previousText'],
    'move' => ['day', 'id', 'toDay', 'reason'],
    'cancel' => ['day', 'id', 'reason'],
    'delete' => ['day', 'id'],
    'tasks' => ['filter'],
    'secretaryAsk' => ['text'],
    'secretaryHistory' => [],
];
if (!is_string($action) || !isset($fieldsByAction[$action])) {
    plannerBitrixWidgetError(400, 'Неверное действие.');
}
$payload = ['userId' => (int) $USER->GetID(), 'action' => $action];
foreach ($fieldsByAction[$action] as $field) {
    if ($action === 'read' && !isset($_POST[$field])) {
        continue;
    }
    $value = $_POST[$field] ?? null;
    if (!is_string($value) || strlen($value) > 32000 || !preg_match('//u', $value)) {
        plannerBitrixWidgetError(400, 'Проверьте введённые данные.');
    }
    if ($field === 'done' && !in_array($value, ['1', '0'], true)) {
        plannerBitrixWidgetError(400, 'Неверная отметка.');
    }
    $payload[$field] = $field === 'done' ? $value === '1' : $value;
}

$keyPath = '/etc/planner-bitrix-widget/key';
$key = is_readable($keyPath) ? trim((string) file_get_contents($keyPath)) : '';
$settings = plannerBitrixWidgetSettings();
if (!$settings || !preg_match('/^[a-f0-9]{64}$/D', $key)) {
    plannerBitrixWidgetError(503, 'Планнер пока недоступен.');
}

// Отпускаем сессию Битрикса перед сетевым запросом, чтобы она не задерживала другие вкладки.
\Bitrix\Main\Application::getInstance()->getSession()->save();
$body = json_encode($payload, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
$time = (string) time();
$signature = hash_hmac('sha256', "planner-bitrix-widget:v1\n{$time}\n{$body}", $key);

$client = new HttpClient(['socketTimeout' => 3, 'streamTimeout' => $action === 'secretaryAsk' ? 55 : 5, 'redirect' => false]);
$client->setHeader('Content-Type', 'application/json');
$client->setHeader('X-Planner-Widget-Time', $time);
$client->setHeader('X-Planner-Widget-Signature', $signature);
$response = $client->post($settings['plannerOrigin'] . '/api/widget/day', $body);
$status = (int) $client->getStatus();
if (!is_string($response) || !in_array($status, [200, 400, 403, 409], true) || !is_array(json_decode($response, true))) {
    plannerBitrixWidgetError(502, 'Не удалось связаться с Планнером.');
}
http_response_code($status);
echo $response;
