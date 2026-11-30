(() => {
  'use strict';

  if (window.top !== window || /Android|iPhone|iPod|iPad|Mobile/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return;

  function mount() {
    if (document.getElementById('planner-bitrix-widget')) return;
    const appPath = document.querySelector('meta[name="planner-bitrix-app"]')?.content;
    if (!/^\/marketplace\/app\/[1-9][0-9]*\/$/.test(appPath ?? '')) return;

    const root = document.createElement('div');
    root.id = 'planner-bitrix-widget';
    root.innerHTML = `
      <section class="apw-panel" id="planner-bitrix-panel" aria-label="Планнер" hidden>
        <header class="apw-head">
          <div><h2>Мой план</h2><p class="apw-date"></p></div>
          <button type="button" class="apw-close" aria-label="Закрыть Планнер">×</button>
        </header>
        <nav class="apw-tabs" aria-label="Разделы виджета">
          <button type="button" data-apw-tab="plan" aria-pressed="true" aria-controls="apw-plan-view">План</button>
          <button type="button" data-apw-tab="tasks" aria-pressed="false" aria-controls="apw-tasks-view">Задачи Битрикса</button>
          <button type="button" data-apw-tab="chat" aria-pressed="false" aria-controls="apw-chat-view">Секретарь</button>
        </nav>
        <div class="apw-body" id="apw-plan-view">
          <div class="apw-plan-toolbar">
            <input type="date" class="apw-day" aria-label="Дата плана" disabled>
            <button type="button" class="apw-today" hidden>Сегодня</button>
            <button type="button" class="apw-add apw-primary" disabled>+ Добавить план</button>
          </div>
          <form class="apw-editor" hidden>
            <strong class="apw-editor-title"></strong>
            <p class="apw-editor-item" hidden></p>
            <label class="apw-move-date" hidden>Перенести на <input type="date"></label>
            <label class="apw-editor-label" hidden><span></span><textarea rows="3"></textarea></label>
            <p class="apw-editor-error" role="alert"></p>
            <div class="apw-editor-buttons">
              <button type="submit" class="apw-primary"></button>
              <button type="button" class="apw-editor-close">Закрыть</button>
            </div>
          </form>
          <p class="apw-status" role="status" aria-live="polite"></p>
          <p class="apw-intention" hidden></p>
          <ul class="apw-list" aria-label="Пункты плана"></ul>
        </div>
        <div id="apw-tasks-view" class="apw-body" hidden>
          <div class="apw-filters" aria-label="Фильтр задач">
            <button type="button" data-apw-filter="mine" aria-pressed="true">Открытые</button>
            <button type="button" data-apw-filter="today" aria-pressed="false">На сегодня</button>
            <button type="button" data-apw-filter="overdue" aria-pressed="false">Просроченные</button>
          </div>
          <p class="apw-task-status apw-status" role="status"></p>
          <ul class="apw-list apw-task-list" aria-label="Личные задачи Битрикса"></ul>
        </div>
        <div id="apw-chat-view" class="apw-chat" hidden>
          <div class="apw-chat-log" role="log" aria-label="Диалог с Секретарём"></div>
          <p class="apw-chat-status" role="status"></p>
          <form class="apw-chat-form">
            <textarea rows="2" maxlength="8000" aria-label="Сообщение Секретарю" placeholder="План, отчёт или вопрос…" required></textarea>
            <button type="submit">Отправить</button>
          </form>
        </div>
        <footer class="apw-footer">
          <button type="button" class="apw-refresh" aria-label="Обновить личный план">Обновить</button>
          <a class="apw-full" href="${appPath}">Открыть Планнер →</a>
        </footer>
      </section>
      <button type="button" class="apw-trigger" aria-label="Мой план на сегодня" title="Мой план на сегодня" aria-controls="planner-bitrix-panel" aria-expanded="false">
        <span class="apw-calendar" aria-hidden="true">✓</span>
      </button>`;
    document.body.append(root);

    const panel = root.querySelector('.apw-panel');
    const trigger = root.querySelector('.apw-trigger');
    const closeButton = root.querySelector('.apw-close');
    const title = root.querySelector('h2');
    const date = root.querySelector('.apw-date');
    const body = root.querySelector('#apw-plan-view');
    const status = root.querySelector('.apw-status');
    const intention = root.querySelector('.apw-intention');
    const list = root.querySelector('.apw-list');
    const dayInput = root.querySelector('.apw-day');
    const todayButton = root.querySelector('.apw-today');
    const addButton = root.querySelector('.apw-add');
    const editor = root.querySelector('.apw-editor');
    const editorTitle = root.querySelector('.apw-editor-title');
    const editorItem = root.querySelector('.apw-editor-item');
    const editorLabel = root.querySelector('.apw-editor-label');
    const editorInput = editorLabel.querySelector('textarea');
    const moveDate = root.querySelector('.apw-move-date');
    const moveInput = moveDate.querySelector('input');
    const editorError = root.querySelector('.apw-editor-error');
    const editorSubmit = editor.querySelector('[type=submit]');
    const editorClose = editor.querySelector('.apw-editor-close');
    const refresh = root.querySelector('.apw-refresh');
    const chat = root.querySelector('.apw-chat');
    const chatLog = root.querySelector('.apw-chat-log');
    const chatStatus = root.querySelector('.apw-chat-status');
    const chatForm = root.querySelector('.apw-chat-form');
    const chatInput = chatForm.querySelector('textarea');
    const chatSend = chatForm.querySelector('button');
    const tabs = root.querySelectorAll('[data-apw-tab]');
    const full = root.querySelector('.apw-full');
    const tasksView = root.querySelector('#apw-tasks-view');
    const taskStatus = root.querySelector('.apw-task-status');
    const taskList = root.querySelector('.apw-task-list');
    const filters = root.querySelectorAll('[data-apw-filter]');
    let snapshot = null;
    let selectedDay = '';
    let editing = null;
    let busy = false;
    let activeTab = 'plan';
    let chatBusy = false;
    let taskBusy = false;
    let taskFilter = 'mine';

    async function portalRequest(fields, limit) {
      const sessid = window.BX?.bitrix_sessid?.();
      if (!sessid) throw new Error('Обновите страницу Битрикса.');
      const timeout = new AbortController();
      const deadline = setTimeout(() => timeout.abort(), limit);
      try {
        const response = await fetch('/local/tools/planner-bitrix-widget.php', {
          method: 'POST', body: new URLSearchParams({ sessid, ...fields }),
          credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' }, signal: timeout.signal,
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? 'Не удалось загрузить Планнер.');
        return data;
      } finally { clearTimeout(deadline); }
    }

    function requestError(error) {
      if (error.name === 'AbortError') return 'Планнер долго отвечает. Нажмите «Обновить».';
      if (error instanceof SyntaxError || error instanceof TypeError) return 'Не удалось связаться с Планнером. Нажмите «Обновить».';
      return error.message;
    }

    function updateRefresh() {
      refresh.disabled = { plan: busy, tasks: taskBusy, chat: chatBusy }[activeTab];
    }

    function render(message) {
      const items = snapshot?.items ?? [];
      if (activeTab === 'plan') date.textContent = snapshot?.label ?? '';
      dayInput.value = snapshot?.day ?? '';
      dayInput.disabled = busy || !snapshot;
      addButton.disabled = busy || !snapshot;
      todayButton.hidden = !snapshot || snapshot.today === snapshot.day;
      intention.hidden = !snapshot?.intention;
      intention.textContent = snapshot?.intention ? `Главное: ${snapshot.intention}` : '';
      const count = items.filter((item) => item.done).length;
      status.textContent = message ?? (items.length ? `Выполнено ${count} из ${items.length}` : 'На этот день пунктов нет.');
      list.replaceChildren(...items.map((item) => {
        const li = document.createElement('li');
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        const text = document.createElement('span');
        checkbox.type = 'checkbox';
        checkbox.checked = item.done;
        checkbox.disabled = busy;
        checkbox.dataset.item = item.id;
        text.textContent = item.text;
        label.append(checkbox, text);
        const actions = document.createElement('div');
        actions.className = 'apw-row-actions';
        const options = [['edit', 'Изменить']];
        if (!item.done) options.push(['move', 'Перенести'], ['remove', 'Убрать']);
        for (const [action, label] of options) {
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = label;
          button.disabled = busy;
          button.setAttribute('aria-label', `${label}: ${item.text}`);
          button.addEventListener('click', () => openEditor(action, item));
          actions.append(button);
        }
        li.append(label, actions);
        return li;
      }));
    }

    async function request(fields, focusId) {
      if (busy) return false;
      busy = true;
      updateRefresh();
      body.setAttribute('aria-busy', 'true');
      for (const control of body.querySelectorAll('button, input, textarea')) control.disabled = true;
      status.textContent = fields.action === 'read' ? 'Загружаем план…' : 'Сохраняем…';
      let message;
      let ok = false;
      try {
        const data = await portalRequest(fields, 10000);
        if (!Array.isArray(data.items)) throw new Error('Не удалось загрузить Планнер.');
        snapshot = data;
        if (fields.action === 'add') message = data.added ? `Добавлено пунктов: ${data.added}` : 'Эти пункты уже есть в плане.';
        if (fields.action === 'edit') message = 'Пункт обновлён.';
        if (fields.action === 'move') message = `Пункт перенесён на ${fields.toDay.split('-').reverse().join('.')}.`;
        if (fields.action === 'cancel') message = 'Пункт убран. Причина сохранена в отчёте.';
        if (fields.action === 'delete') message = 'Пункт удалён.';
        ok = true;
      } catch (error) {
        message = requestError(error);
        if (editing && fields.action !== 'read' && fields.action !== 'mark') editorError.textContent = message;
      } finally {
        busy = false;
        updateRefresh();
        body.removeAttribute('aria-busy');
        for (const control of [todayButton, moveInput, editorInput, editorSubmit, editorClose]) control.disabled = false;
        render(message);
        if (focusId && !panel.hidden && activeTab === 'plan') {
          const checkbox = Array.from(list.querySelectorAll('input')).find((input) => input.dataset.item === focusId);
          if (checkbox) checkbox.focus({ preventScroll: true });
        }
      }
      return ok;
    }

    function readPlan() {
      return request({ action: 'read', ...(selectedDay && { day: selectedDay }) });
    }

    function closeEditor() {
      editing = null;
      editor.hidden = true;
    }

    function openEditor(action, item = null) {
      if (busy || !snapshot) return;
      const mode = action === 'remove' ? (item.canDelete ? 'delete' : 'cancel') : action;
      const forms = {
        add: ['Добавить в план', 'Пункты, по одному на строку', 'Добавить'],
        edit: ['Изменить пункт', 'Текст пункта', 'Сохранить'],
        move: ['Перенести пункт', 'Причина переноса', 'Перенести'],
        cancel: ['Убрать из плана', 'Причина отмены', 'Убрать'],
        delete: ['Удалить новый пункт?', '', 'Удалить'],
      };
      const [heading, label, submit] = forms[mode];
      editing = { mode, item };
      editor.hidden = false;
      editorTitle.textContent = heading;
      editorItem.hidden = !item || mode === 'edit';
      editorItem.textContent = item?.text ?? '';
      editorError.textContent = '';
      editorSubmit.textContent = submit;
      editorLabel.hidden = !label;
      editorLabel.querySelector('span').textContent = label;
      editorInput.required = Boolean(label);
      editorInput.value = mode === 'edit' ? item.text : '';
      editorInput.maxLength = mode === 'add' ? 8000 : Math.max(1000, editorInput.value.length);
      moveDate.hidden = mode !== 'move';
      moveInput.required = mode === 'move';
      moveInput.min = snapshot.nextDay > snapshot.today ? snapshot.nextDay : snapshot.today;
      moveInput.value = moveInput.min;
      (mode === 'move' ? moveInput : label ? editorInput : editorClose).focus();
      editor.scrollIntoView({ block: 'nearest' });
    }

    async function loadTasks() {
      if (taskBusy) return;
      taskBusy = true;
      updateRefresh();
      taskStatus.textContent = 'Загружаем задачи…';
      taskList.replaceChildren();
      for (const button of filters) button.disabled = true;
      try {
        const data = await portalRequest({ action: 'tasks', filter: taskFilter }, 10000);
        if (!Array.isArray(data.tasks)) throw new Error('Не удалось загрузить задачи.');
        taskStatus.textContent = data.more ? 'Остальные задачи доступны в полном списке.'
          : data.tasks.length ? '' : 'В этом разделе задач нет.';
        taskList.replaceChildren(...data.tasks.map((task) => {
          const row = document.createElement('li');
          const link = document.createElement('a');
          link.href = `/company/personal/user/${task.responsibleId}/tasks/task/view/${task.id}/`;
          link.textContent = task.title;
          const deadline = document.createElement('p');
          deadline.textContent = task.deadline ? `${task.overdue ? 'Просрочено · ' : ''}${task.deadline}` : 'Без срока';
          deadline.className = task.overdue ? 'apw-task-overdue' : '';
          row.append(link, deadline);
          return row;
        }));
      } catch (error) {
        taskStatus.textContent = requestError(error);
      } finally {
        taskBusy = false;
        updateRefresh();
        for (const button of filters) button.disabled = false;
      }
    }

    async function chatRequest(text) {
      if (chatBusy) return;
      chatBusy = true;
      chatSend.disabled = chatInput.disabled = true;
      updateRefresh();
      chatStatus.textContent = text ? 'Секретарь готовит ответ…' : 'Загружаем диалог…';
      try {
        const data = await portalRequest(text ? { action: 'secretaryAsk', text } : { action: 'secretaryHistory' }, text ? 65000 : 10000);
        if (!Array.isArray(data.messages)) throw new Error('Не удалось загрузить диалог.');
        chatLog.replaceChildren(...data.messages.map((message) => {
          const bubble = document.createElement('p');
          bubble.className = message.role === 'user' ? 'apw-from-user' : 'apw-from-secretary';
          bubble.textContent = message.text;
          return bubble;
        }));
        chatLog.scrollTop = chatLog.scrollHeight;
        chatStatus.textContent = data.messages.length ? '' : 'Напишите Секретарю.';
        if (text) {
          chatInput.value = '';
          if (!panel.hidden && activeTab === 'plan') void readPlan();
        }
      } catch (error) {
        chatStatus.textContent = text ? 'Ответ не получен. Обновите диалог, чтобы проверить, сохранилось ли сообщение.' : requestError(error);
      } finally {
        chatBusy = false;
        chatSend.disabled = chatInput.disabled = false;
        updateRefresh();
      }
    }

    function openTab(tab) {
      activeTab = tab;
      body.hidden = tab !== 'plan';
      chat.hidden = tab !== 'chat';
      tasksView.hidden = tab !== 'tasks';
      for (const button of tabs) button.setAttribute('aria-pressed', String(button.dataset.apwTab === tab));
      const views = {
        plan: ['Мой план', snapshot?.label ?? '', '', 'Открыть Планнер →', 'Обновить личный план', readPlan],
        tasks: ['Мои задачи Битрикса', '', '?goto=%2Ftasks', 'Все задачи в Планнере →', 'Обновить задачи', loadTasks],
        chat: ['Секретарь', '', '?goto=%2Fsecretary', 'Открыть Секретаря →', 'Обновить диалог', chatRequest],
      };
      const [heading, subtitle, query, link, refreshLabel, load] = views[tab];
      title.textContent = heading;
      date.textContent = subtitle;
      full.href = `${appPath}${query}`;
      full.textContent = link;
      refresh.setAttribute('aria-label', refreshLabel);
      updateRefresh();
      void load();
    }

    function close({ restoreFocus = true } = {}) {
      if (panel.hidden) return;
      panel.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus) trigger.focus({ preventScroll: true });
    }

    trigger.addEventListener('click', () => {
      if (!panel.hidden) { close(); return; }
      panel.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      closeButton.focus({ preventScroll: true });
      openTab(activeTab);
    });
    closeButton.addEventListener('click', () => close());
    // Закрываем панель до того, как Битрикс откроет ссылку поверх страницы.
    window.addEventListener('click', (event) => {
      if (event.target instanceof Node && full.contains(event.target)) close({ restoreFocus: false });
    }, { capture: true });
    root.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !panel.hidden) { event.stopPropagation(); close(); }
    });
    refresh.addEventListener('click', () => openTab(activeTab));
    for (const button of tabs) button.addEventListener('click', () => openTab(button.dataset.apwTab));
    for (const button of filters) button.addEventListener('click', () => {
      taskFilter = button.dataset.apwFilter;
      for (const option of filters) option.setAttribute('aria-pressed', String(option === button));
      void loadTasks();
    });
    dayInput.addEventListener('change', () => {
      if (!dayInput.value) { dayInput.value = snapshot?.day ?? ''; return; }
      selectedDay = dayInput.value;
      closeEditor();
      void readPlan();
    });
    todayButton.addEventListener('click', () => {
      selectedDay = '';
      closeEditor();
      void readPlan();
    });
    addButton.addEventListener('click', () => openEditor('add'));
    editorClose.addEventListener('click', () => { closeEditor(); addButton.focus(); });
    editor.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy || !editing || !snapshot) return;
      const { mode, item } = editing;
      const fields = { action: mode, day: snapshot.day };
      if (item) fields.id = item.id;
      if (mode === 'add' || mode === 'edit') fields.text = editorInput.value;
      if (mode === 'edit') fields.previousText = item.text;
      if (mode === 'move' || mode === 'cancel') fields.reason = editorInput.value;
      if (mode === 'move') fields.toDay = moveInput.value;
      editorError.textContent = '';
      if (await request(fields)) {
        closeEditor();
        if (!panel.hidden && activeTab === 'plan') addButton.focus({ preventScroll: true });
      }
    });
    chatForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = chatInput.value.trim();
      if (text) void chatRequest(text);
    });
    list.addEventListener('change', (event) => {
      const checkbox = event.target;
      if (!(checkbox instanceof HTMLInputElement) || !snapshot) return;
      const id = checkbox.dataset.item;
      void request({ action: 'mark', day: snapshot.day, id, done: checkbox.checked ? '1' : '0' }, id);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
})();
