import { app, BrowserWindow } from 'electron';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strict as assert } from 'node:assert';

/**
 * Electron 冒烟测试入口：REISA_SMOKE=1 时由主进程启用。
 * 与 tests/electron-smoke.cjs 配合，验证真实主进程装配（窗口、受限桥、运行层 IPC）。
 * 使用一次性 userData，避免历史运行状态影响断言。
 */
export async function runSmoke(): Promise<void> {
  app.setPath('userData', await mkdtemp(join(tmpdir(), 'reisa-smoke-')));
  const errors: string[] = [];
  const window = new BrowserWindow({
    show: false,
    width: 1440,
    height: 900,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.webContents.on('console-message', (_event, level, message) => {
    if (level === 3) errors.push(message);
  });
  window.webContents.on('render-process-gone', (_event, detail) => errors.push(detail.reason));
  try {
    await window.loadFile(join(__dirname, '../dist/index.html'));

    // 等待会话引导完成（自动创建首个会话后渲染出输入区），消除首屏时序竞态
    const waitFor = async (expression: string, timeoutMs = 8000): Promise<true> => {
      const start = Date.now();
      for (;;) {
        const ready = (await window.webContents
          .executeJavaScript(expression)
          .catch(() => false)) as boolean;
        if (ready) return true;
        if (Date.now() - start > timeoutMs) throw new Error(`冒烟等待超时：${expression}`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    };
    await waitFor("!!document.querySelector('.composer textarea')");

    const state = await window.webContents.executeJavaScript(
      '({title:document.title,blankWelcome:document.querySelector(".conversation-scroll")?.childElementCount === 0,bridgeKeys:Object.keys(window.reisa||{}),conversationKeys:Object.keys(window.reisa?.conversation||{}),settingsKeys:Object.keys(window.reisa?.settings||{}),appKeys:Object.keys(window.reisa?.app||{}),petKeys:Object.keys(window.reisa?.desktopPet||{}),nodeAvailable:typeof window.require,overflow:document.documentElement.scrollWidth>innerWidth})',
    );
    assert.match(state.title, /Reisa Studio/);
    assert.equal(state.blankWelcome, true, '新会话输入框上方应保留空白');
    assert.ok(state.bridgeKeys.includes('platform'), '桥应暴露平台信息');
    assert.ok(state.bridgeKeys.includes('conversation'), '桥应暴露受限会话通道');
    assert.ok(state.bridgeKeys.includes('settings'), '桥应暴露受限设置通道');
    assert.ok(state.bridgeKeys.includes('desktopPet'), '桥应暴露桌面浮标通道');
    for (const key of ['restart', 'consumePendingNavigation', 'onNavigate', 'notifyThemeChanged']) {
      assert.ok(state.appKeys.includes(key), `应用通道缺少 ${key}`);
    }
    for (const key of [
      'getState',
      'setEnabled',
      'togglePopover',
      'setPinned',
      'setAlwaysOnTop',
      'setBadge',
      'openMainApp',
      'beginDrag',
      'dragMove',
      'endDrag',
      'showContextMenu',
      'onState',
    ]) {
      assert.ok(state.petKeys.includes(key), `桌面浮标通道缺少 ${key}`);
    }
    for (const key of [
      'listConversations',
      'createConversation',
      'send',
      'cancel',
      'listCapabilities',
      'onEvent',
    ]) {
      assert.ok(state.conversationKeys.includes(key), `会话通道缺少 ${key}`);
    }
    for (const key of [
      'getModelConnection',
      'setModelConnection',
      'testConnection',
      'getPrompt',
      'setPrompt',
      'getAutoLaunch',
      'setAutoLaunch',
    ]) {
      assert.ok(state.settingsKeys.includes(key), `设置通道缺少 ${key}`);
    }
    const autoLaunch = (await window.webContents.executeJavaScript(
      'window.reisa.settings.getAutoLaunch()',
    )) as { supported: boolean; enabled: boolean };
    assert.equal(typeof autoLaunch.supported, 'boolean', '开机自启状态应包含 supported 布尔字段');
    assert.equal(typeof autoLaunch.enabled, 'boolean', '开机自启状态应包含 enabled 布尔字段');
    assert.equal(state.nodeAvailable, 'undefined');
    assert.equal(state.overflow, false);

    // 新建会话弹层：角色列表、默认选中与取消关闭（UI 回归）
    await window.webContents.executeJavaScript(
      "document.querySelector('.new-conversation')?.click()",
    );
    await waitFor("document.querySelectorAll('.role-picker-item').length >= 2");
    const picker = (await window.webContents.executeJavaScript(
      `({radios:[...document.querySelectorAll('.role-picker-item')].map((item)=>({checked:item.getAttribute('aria-checked'),text:item.textContent})),submit:document.querySelector('.role-picker-footer .button.primary')?.textContent?.trim(),padding:getComputedStyle(document.querySelector('.role-picker')).paddingLeft})`,
    )) as {
      radios: { checked: string | null; text: string | null }[];
      submit?: string;
      padding: string;
    };
    assert.equal(
      picker.radios.filter((radio) => radio.checked === 'true').length,
      1,
      '角色选择应恰好有一个选中项',
    );
    assert.match(picker.radios[0]?.text ?? '', /默认助手/);
    assert.match(picker.submit ?? '', /开始会话/);
    assert.ok(parseFloat(picker.padding) > 0, '角色选择内容应有内边距');
    await window.webContents.executeJavaScript(
      "document.querySelector('.role-picker-footer .button.ghost')?.click()",
    );
    await waitFor("!document.querySelector('dialog')?.open");

    // 真实 IPC 往返：触发主进程运行层（node:sqlite、ModuleHost 装配）
    const conversations = await window.webContents.executeJavaScript(
      'window.reisa.conversation.listConversations()',
    );
    assert.ok(Array.isArray(conversations), '会话列表 IPC 应返回数组');
    // 内置知识库模块随运行时激活：能力集合应包含其四个公开能力
    const capabilityIds = (await window.webContents.executeJavaScript(
      'window.reisa.conversation.listCapabilities().then((list) => list.map((c) => c.id))',
    )) as string[];
    assert.ok(
      capabilityIds.includes('knowledge/search') &&
        capabilityIds.includes('knowledge/list_documents') &&
        capabilityIds.includes('knowledge/read_document') &&
        capabilityIds.includes('knowledge/upload_document'),
      `知识库能力应已注册，实际：${JSON.stringify(capabilityIds)}`,
    );
    // 模块页面服务通道：已激活模块可调用，未激活模块被拒
    const pageOk = (await window.webContents.executeJavaScript(
      "window.reisa.modulePage.invoke('knowledge', 'get_sync_status')",
    )) as { ok: boolean };
    assert.equal(pageOk.ok, true, '知识库页面服务应可用');
    const moduleStates = (await window.webContents.executeJavaScript(
      'window.reisa.conversation.listModules()',
    )) as { id: string; state: string }[];
    assert.ok(
      moduleStates.some((module) => module.id === 'knowledge' && module.state === 'active'),
      '知识库模块应处于激活状态',
    );

    // 内置卡片笔记模块（v1 不注册能力，决策 Q10）：激活状态 + 页面服务可用
    assert.ok(
      moduleStates.some((module) => module.id === 'card-note' && module.state === 'active'),
      `卡片笔记模块应处于激活状态，实际：${JSON.stringify(moduleStates)}`,
    );
    const cardNoteStats = (await window.webContents.executeJavaScript(
      "window.reisa.modulePage.invoke('card-note', 'get_stats')",
    )) as { ok: boolean; value?: { books: number; notes: number; tags: number } };
    assert.equal(cardNoteStats.ok, true, '卡片笔记页面服务应可用');
    assert.deepEqual(cardNoteStats.value, { books: 0, notes: 0, tags: 0 });

    // 桌面浮标（?view=pet）与弹出浮窗（?view=popover）实装验证：无报错、待办微件可加载/速记/改状态
    const petWin = new BrowserWindow({
      show: false,
      width: 116,
      height: 116,
      frame: false,
      transparent: true,
      webPreferences: {
        preload: join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    petWin.webContents.on('console-message', (_event, level, message) => {
      if (level === 3) errors.push(`pet: ${message}`);
    });
    await petWin.loadFile(join(__dirname, '../dist/index.html'), { query: { view: 'pet' } });
    const waitIn = async (
      targetWin: BrowserWindow,
      expression: string,
      timeoutMs = 8000,
    ): Promise<true> => {
      const start = Date.now();
      for (;;) {
        const ready = (await targetWin.webContents
          .executeJavaScript(expression)
          .catch(() => false)) as boolean;
        if (ready) return true;
        if (Date.now() - start > timeoutMs) throw new Error(`冒烟等待超时：${expression}`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    };
    await waitIn(petWin, "!!document.querySelector('.pet-avatar')");

    // 验证悬停特效：外层五角星顺时针旋转（> 0），内层五角星逆时针旋转（< 0）
    await petWin.webContents.executeJavaScript(`
      document.querySelector('.pet-avatar')?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    `);
    await waitIn(
      petWin,
      `(() => {
        const outer = document.querySelector('.pet-halo-outer')?.style.transform ?? '';
        const inner = document.querySelector('.pet-halo-inner')?.style.transform ?? '';
        const om = /rotate\\(([\\d.-]+)deg\\)/.exec(outer);
        const im = /rotate\\(([\\d.-]+)deg\\)/.exec(inner);
        return Boolean(om && im && parseFloat(om[1]) > 0 && parseFloat(im[1]) < 0);
      })()`,
    );
    await petWin.webContents.executeJavaScript(`
      document.querySelector('.pet-avatar')?.dispatchEvent(new PointerEvent('pointerout', { bubbles: true }));
    `);

    const popoverWin = new BrowserWindow({
      show: false,
      width: 384,
      height: 484,
      frame: false,
      transparent: true,
      webPreferences: {
        preload: join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    popoverWin.webContents.on('console-message', (_event, level, message) => {
      if (level === 3) errors.push(`popover: ${message}`);
    });
    await popoverWin.loadFile(join(__dirname, '../dist/index.html'), {
      query: { view: 'popover' },
    });
    await waitIn(popoverWin, "!!document.querySelector('.todo-widget-composer input')");

    // 在浮窗中模拟快速记一条待办并验证列表渲染
    await popoverWin.webContents.executeJavaScript(`
      (() => {
        const input = document.querySelector('.todo-widget-composer input');
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, '浮窗冒烟待办');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('.todo-widget-composer')?.requestSubmit();
      })()
    `);
    await waitIn(
      popoverWin,
      "document.querySelector('.todo-widget-title')?.textContent === '浮窗冒烟待办'",
    );
    const popoverOverflow = await popoverWin.webContents.executeJavaScript(
      'document.documentElement.scrollWidth > innerWidth',
    );
    assert.equal(popoverOverflow, false, '浮窗不应有横向溢出');

    petWin.destroy();
    popoverWin.destroy();

    assert.deepEqual(errors, [], `渲染进程不应有 error 级 console 消息：${JSON.stringify(errors)}`);
    console.log(
      'Electron smoke passed:',
      JSON.stringify({ ...state, conversations, capabilityIds }),
    );
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
}
